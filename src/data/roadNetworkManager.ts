import {connectedCoverageFrontier,routeCoverageCells,validWorldPoint} from './roadCoverage';
import {roadSegmentLoaded} from '../simulation/taxi';
import {loadStaticTurnRestrictions,loadLocalRoadRegionById,localRegionId,localRegionCenter,localRegionBounds,localRegionIdsForBounds,LOCAL_REGION_SIZE} from './osmRoadSource';
import {mergeRoadTurnRestrictions} from '../simulation/roadTurnRules';
import type {RoadTurnRestriction} from './osmTurnRestrictions';
import {diagnostic} from '../frontendDiagnostics';
import {hardcodedRoadSpeedKph} from './hardcodedSpeedLimits';
import {loadRoadTile,releaseRoadTile,roadTileManifest,tileId,type RoadSegment} from './roadTiles';
import type {Point,RoadGraph} from '../simulation/taxi';
import type {FerryNetwork} from '../maritime/ferries';
import {connectFerryTerminals,type FerryConnectionResult} from '../maritime/roadConnections';
import {isIOSWebKit,roadTileBudgetAvailable,roadTileFitsBudget,IOS_BACKGROUND_TILE_DELAY_MS} from './roadMemoryPolicy';
const IOS_REDUCED_MEMORY=typeof navigator!=='undefined'&&isIOSWebKit(navigator.userAgent);
const PREFETCH_METERS=IOS_REDUCED_MEMORY?1800:6000;
const BACKGROUND_TILE_DELAY_MS=IOS_REDUCED_MEMORY?IOS_BACKGROUND_TILE_DELAY_MS:350;
// Safari needs an actual rendering frame between expensive graph batches.
const MERGE_BUDGET_MS=3;
const yieldToRenderer=()=>new Promise<void>(resolve=>{
 if(typeof document!=='undefined'&&document.visibilityState==='visible')requestAnimationFrame(()=>setTimeout(resolve,0));
 else setTimeout(resolve,0);
});
// One background tile at a time avoids concurrent structured-clone and graph updates on iPhone.
const MAX_CONCURRENT=1;
// Publishing a graph snapshot invalidates expensive map and simulation consumers.
// Keep the first usable graph immediate; coalesce later tile updates on mobile.
const GRAPH_PUBLISH_INTERVAL_MS=15000;
type GraphEdge={to:string;meters:number;id:string;speedKph:number;highway?:string;layer?:number;bridge?:boolean;tunnel?:boolean;level?:number;taxiOnly?:boolean};
type GraphDelta={id:number;nodes:[string,Point][];edges:[string,GraphEdge[]][];count:number;turnRestrictions?:RoadTurnRestriction[]};
const MAX_PENDING_TILES=IOS_REDUCED_MEMORY?3:32; // Bound speculative prefetch work for large fleets.
export class RoadNetworkManager {
 private loaded=new Set<string>();private queued=new Set<string>();private queue:string[]=[];
 private priority=new Map<string,number>();private backgroundTimer:ReturnType<typeof setTimeout>|null=null;
 private failedUntil=new Map<string,number>();private failures=new Map<string,number>();
 private coverageCounts=new Map<string,number>();private oversizedStatic=new Set<string>();
 private essentialCursor=0;
 private graphWorker:Worker|null=null;private workerSequence=0;
 private workerRequests=new Map<number,{resolve:(delta:GraphDelta)=>void;reject:(error:Error)=>void}>();
 private inFlight=0;private disposed=false;private tileSize=0.1;private available=new Set<string>();
 private nativeTurnTiles=new Set<string>();private loadedTurnTiles=new Set<string>();
 private pendingTurnTiles=new Set<string>();private failedTurnUntil=new Map<string,number>();
 private completeAvailable=new Set<string>();private initializing=false;private initialized=false;
 private memoryGuardLogged=false;
 private essentialGuardLogged=false;
 private canLoadAdditionalRoads(essential=false):boolean{
  if(roadTileBudgetAvailable(IOS_REDUCED_MEMORY,this.edgeTotal,this.graph.nodeKeys.length,essential))return true;
  if(essential&&!this.essentialGuardLogged){
   this.essentialGuardLogged=true;
   diagnostic('roads:ios-hard-budget',
    `All graph loading paused until active-region eviction is available: edges=${this.edgeTotal} nodes=${this.graph.nodeKeys.length} tiles=${this.loaded.size}`);
  }else if(!essential&&!this.memoryGuardLogged){
   this.memoryGuardLogged=true;
   diagnostic('roads:ios-memory-guard',
    `Speculative road expansion paused; reserving space for active depot/vehicle tiles. edges=${this.edgeTotal} nodes=${this.graph.nodeKeys.length} tiles=${this.loaded.size}`);
  }
  return false;
 }
 private publishTimer:ReturnType<typeof setTimeout>|null=null;private lastPublishedAt=0;private publishedOnce=false;
 private publishGraph(){if(this.disposed)return;const started=performance.now();diagnostic('roads:publish',`nodes=${this.graph.nodeKeys.length} edges=${this.edgeTotal} tiles=${this.loaded.size}`);// Keep the graph identity stable: nodes, edges and nodeKeys are already updated in place.
 this.onGraph(this.graph,this.loaded.size);const elapsed=performance.now()-started;diagnostic('roads:publish-complete',`callbackMs=${Math.round(elapsed)} nodes=${this.graph.nodeKeys.length}`);this.lastPublishedAt=performance.now();this.publishedOnce=true;}
 private scheduleGraphPublish(){if(this.disposed||this.initializing)return;const elapsed=performance.now()-this.lastPublishedAt;if(!this.publishedOnce||elapsed>=GRAPH_PUBLISH_INTERVAL_MS){if(this.publishTimer!==null){clearTimeout(this.publishTimer);this.publishTimer=null;}this.publishGraph();return;}if(this.publishTimer!==null)return;this.publishTimer=setTimeout(()=>{this.publishTimer=null;this.publishGraph();},Math.max(0,GRAPH_PUBLISH_INTERVAL_MS-elapsed));}
 private edgeTotal=0;
 private graph:RoadGraph={nodes:new Map(),edges:new Map(),nodeKeys:[]};
 private prepareInWorker(roads:RoadSegment[]):Promise<GraphDelta>{
  if(!this.graphWorker){
   const worker=new Worker(new URL('./roadGraph.worker.ts',import.meta.url),{type:'module'});
   worker.onmessage=(event:MessageEvent<GraphDelta>)=>{diagnostic('roads:worker',`delta nodes=${event.data.nodes.length} edges=${event.data.count} pending=${this.workerRequests.size}`);const request=this.workerRequests.get(event.data.id);if(!request)return;this.workerRequests.delete(event.data.id);request.resolve(event.data);};
   worker.onerror=event=>{for(const request of this.workerRequests.values())request.reject(new Error(event.message));this.workerRequests.clear();worker.terminate();if(this.graphWorker===worker)this.graphWorker=null;};
   this.graphWorker=worker;
  }
  const id=++this.workerSequence;
  return new Promise((resolve,reject)=>{this.workerRequests.set(id,{resolve,reject});this.graphWorker!.postMessage({id,roads});});
 }
 constructor(private onGraph:(graph:RoadGraph,count:number)=>void,private onError:(message:string)=>void,private onRoads?:(roads:RoadSegment[])=>void|Promise<void>,
  private onTurnRestrictions?:(rules:RoadTurnRestriction[])=>void|Promise<void>){}
 /** Request road tiles around ferry boarding points without crossing water. */
 considerFerryTerminals(network:FerryNetwork){this.consider(network.ports.map(p=>p.roadAccess??p.position));}
 /** Resolve currently loaded ferry terminals to real road nodes; repeat after tile loads. */
 ferryConnections(network:FerryNetwork,maxDistanceMeters=250):FerryConnectionResult{return connectFerryTerminals(network,this.graph,maxDistanceMeters);}
 get loadedCount(){return this.loaded.size;}
 get queuedCount(){return this.queue.length+this.inFlight;}
 get nodeCount(){return this.graph.nodeKeys.length;}
 get edgeCount(){return this.edgeTotal;}
 async initialize(point:Point):Promise<RoadGraph>{
  this.initializing=true;
  const manifest=await roadTileManifest();this.tileSize=manifest.tileSize;this.available=new Set(Object.keys(manifest.tiles));
  this.nativeTurnTiles=new Set(Object.entries(manifest.tiles).filter(([,info])=>info.file.includes('-turns.')).map(([id])=>id));
  this.completeAvailable=new Set(Object.entries(manifest.tiles).filter(([,info])=>!info.partial&&!info.file.startsWith('starter-')).map(([id])=>id));
  const id=tileId(point[0],point[1],this.tileSize);
  const hasNearbyRoad=(maxDistance:number)=>this.graph.nodeKeys.some(key=>{
   const n=this.graph.nodes.get(key)!;
   return Math.hypot((n[0]-point[0])*Math.cos(point[1]*Math.PI/180),n[1]-point[1])*111320<=maxDistance&&
    this.graph.edges.get(key)?.some(edge=>edge.meters>0&&!edge.taxiOnly);
  });
  const nearby=this.idsNear(point,1500).filter(k=>this.completeAvailable.has(k));
  nearby.sort((a,b)=>a===id?-1:b===id?1:this.tileDistance(a,point)-this.tileDistance(b,point));
  try{
   // Load complete packages first. A partial starter extract does NOT prove
   // coverage, even if an old road happens to be within a kilometre of HQ.
   for(const key of nearby){
    if(this.disposed)break;
    try{await this.load(key);}catch(error){this.failedUntil.set(key,Date.now()+60000);diagnostic('roads:initial-tile',String(error));}
    if(this.loaded.has(id)&&hasNearbyRoad(150))break;
   }
   if(!this.disposed&&(!this.loaded.has(id)||!this.completeAvailable.has(id)||!hasNearbyRoad(500))){
    try{await this.load('local:'+localRegionId(point));}
    catch(error){diagnostic('roads:local-region',String(error));this.onError('Real street data unavailable: '+String(error));}
   }
   const covered=hasNearbyRoad(500);
   if(!this.disposed&&!covered){
    // Offline fallback is allowed only if the starter actually reaches HQ.
    for(const key of this.idsNear(point,500).filter(k=>this.available.has(k)&&!this.completeAvailable.has(k))){
     try{await this.load(key);}catch(error){diagnostic('roads:starter-fallback',String(error));}
    }
   }
   if(!this.disposed&&!covered&&!hasNearbyRoad(150))throw Error(`No real drivable road near headquarters (${id}). Please choose a street or retry online.`);
   if(!this.disposed){this.initialized=true;this.initializing=false;this.publishGraph();this.consider([point]);}
   return this.graph;
  }finally{this.initializing=false;}
 }
 private requestTurnOverlay(id:string):void{
  // Metadata for an older loaded static package is small and independent of
  // the graph memory budget. At most one background request is active.
  if(this.disposed||typeof window==='undefined'||id.startsWith('local:')||!this.loaded.has(id)||
   this.nativeTurnTiles.has(id)||this.loadedTurnTiles.has(id)||this.pendingTurnTiles.size||
   (this.failedTurnUntil.get(id)??0)>Date.now())return;
  this.pendingTurnTiles.add(id);
  void loadStaticTurnRestrictions(id,this.tileSize).then(async rules=>{
   if(this.disposed)return;
   mergeRoadTurnRestrictions(this.graph,rules);
   this.loadedTurnTiles.add(id);
   if(rules.length)await this.onTurnRestrictions?.(rules);
   diagnostic('roads:turn-overlay',`tile=${id} rules=${rules.length}`);
  }).catch(error=>{
   if(!this.disposed){this.failedTurnUntil.set(id,Date.now()+120000);diagnostic('roads:turn-overlay-unavailable',`tile=${id} ${String(error)}`);}
  }).finally(()=>this.pendingTurnTiles.delete(id));
 }
 private canRequest(id:string):boolean{
  return !this.loaded.has(id)&&!this.queued.has(id)&&(this.failedUntil.get(id)??0)<=Date.now();
 }
 private hasCompleteTile(id:string):boolean{
  return this.completeAvailable.has(id)&&!this.oversizedStatic.has(id)&&(this.failedUntil.get(id)??0)<=Date.now();
 }
 private useLiveRegion(id:string):boolean{
  if(!this.initialized)return false;
  const b=localRegionBounds(id),eps=1e-8;
  return ![[b.west+eps,b.south+eps],[b.west+eps,b.north-eps],[b.east-eps,b.south+eps],[b.east-eps,b.north-eps]]
   .every(([x,y])=>this.hasCompleteTile(tileId(x,y,this.tileSize)));
 }
 private requestableStatic(id:string):boolean{
  return this.available.has(id)&&(!this.initialized||this.hasCompleteTile(id));
 }
 private dataIdAt(point:Point):string{
  const id=tileId(point[0],point[1],this.tileSize);
  return this.requestableStatic(id)?id:this.initialized?'local:'+localRegionId(point):'';
 }
 /** One deduplicated priority queue. Already queued optional requests can
  * be promoted in place; essential/route work may displace worse work. */
 private enqueue(id:string,priority:number):boolean{
  if(!id||this.loaded.has(id)||(this.failedUntil.get(id)??0)>Date.now())return false;
  if(this.queued.has(id)){
   if(this.priority.has(id)&&priority<(this.priority.get(id)??Infinity))this.priority.set(id,priority);
   return false;
  }
  if(this.queue.length>=MAX_PENDING_TILES){
   let worst=-1;
   for(let i=0;i<this.queue.length;i++)if((this.priority.get(this.queue[i])??Infinity)>=0&&
    (worst<0||(this.priority.get(this.queue[i])??Infinity)>(this.priority.get(this.queue[worst])??Infinity)))worst=i;
   if(worst<0||(this.priority.get(this.queue[worst])??Infinity)<=priority)return false;
   const removed=this.queue.splice(worst,1)[0];this.queued.delete(removed);this.priority.delete(removed);
  }
  this.queue.push(id);this.queued.add(id);this.priority.set(id,priority);return true;
 }
 private flushQueue(){this.queue.sort((a,b)=>(this.priority.get(a)??Infinity)-(this.priority.get(b)??Infinity));this.pump();}
 private tileDistance(id:string,p:Point):number{const [x,y]=id.split('_').map(Number);return Math.hypot((x+.5)*this.tileSize-p[0],((y+.5)*this.tileSize-p[1])*Math.cos(p[1]*Math.PI/180));}
 private idsNear(p:Point,radius:number):string[]{
  const dy=radius/111320,dx=radius/(111320*Math.max(.15,Math.cos(p[1]*Math.PI/180)));
  const ids:string[]=[];const s=this.tileSize;
  for(let x=Math.floor((p[0]-dx)/s);x<=Math.floor((p[0]+dx)/s);x++)
   for(let y=Math.floor((p[1]-dy)/s);y<=Math.floor((p[1]+dy)/s);y++)ids.push(`${x}_${y}`);
  return ids;
 }
 // Display-only demand: load available map tiles in the visible viewport,
 // even if no vehicle is nearby. Bound each request so a large zoom-out
 // cannot flood Safari with hundreds of road tile downloads.
 considerViewport(west:number,east:number,south:number,north:number){
  if(this.disposed||this.initializing||!this.canLoadAdditionalRoads())return;
  if(typeof document!=='undefined'&&document.visibilityState==='hidden')return;
  if(![west,east,south,north].every(Number.isFinite))return;
  const width=Math.min(360,Math.max(0,east-west));
  if(!width||north<=south||width>.065||north-south>.065)return;
  const minX=Math.floor(west/this.tileSize),maxX=Math.floor(east/this.tileSize);
  const minY=Math.floor(south/this.tileSize),maxY=Math.floor(north/this.tileSize);
  const center:Point=[(west+east)/2,(south+north)/2];
  const choices:{id:string;distance:number}[]=[];
  // Limit very broad views to a bounded central region, instead of
  // iterating millions of cells after a zoom-out.
  const x0=Math.max(minX,Math.floor(center[0]/this.tileSize)-16);
  const x1=Math.min(maxX,Math.floor(center[0]/this.tileSize)+16);
  const y0=Math.max(minY,Math.floor(center[1]/this.tileSize)-16);
  const y1=Math.min(maxY,Math.floor(center[1]/this.tileSize)+16);
  for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){
   const id=x+'_'+y;
   if(this.requestableStatic(id)&&!this.loaded.has(id)&&!this.queued.has(id)&&
    (this.failedUntil.get(id)??0)<=Date.now())choices.push({id,distance:this.tileDistance(id,center)});
  }
  for(const cell of localRegionIdsForBounds(west,east,south,north)){
   const id='local:'+cell;
   if(!this.useLiveRegion(cell)||!this.canRequest(id))continue;
   const p=localRegionCenter(cell);
   choices.push({id,distance:Math.hypot(p[0]-center[0],p[1]-center[1])});
  }
  choices.sort((a,b)=>a.distance-b.distance);
  const capacity=Math.max(0,MAX_PENDING_TILES-this.queue.length);
  const selected=choices.slice(0,Math.min(IOS_REDUCED_MEMORY?2:8,capacity));
  for(const {id,distance} of selected)this.enqueue(id,10+distance);
  if(selected.length){diagnostic('roads:viewport',`requested=${selected.length} candidates=${choices.length}`);
   this.queue.sort((a,b)=>(this.priority.get(a)??Infinity)-(this.priority.get(b)??Infinity));this.pump();}
 }
 /** Load only the exact harbour-access tile, not a large speculative region.
  * This lets POI explorers find nearby ferry terminals without undoing the
  * bounded road-loader backpressure needed by iPhone Safari.
  */
 considerHarbour(p:Point){
  if(this.disposed||this.initializing||!this.canLoadAdditionalRoads()||this.queue.length>=MAX_PENDING_TILES)return;
  if(!validWorldPoint(p))return;
  const id=this.dataIdAt(p);
  if(!id)return;
  this.enqueue(id,5);
  this.queue.sort((a,b)=>(this.priority.get(a)??Infinity)-(this.priority.get(b)??Infinity));
  this.pump();
 }
 /** Expand the loaded road graph beyond stationary explorers.
  * Position-based prefetch alone can never leave the first 0.1-degree tile:
  * a scout cannot move toward roads that have not been loaded. Request just
  * the next neighbouring tiles of the already loaded graph, prioritized by
  * explorer proximity. This loads map DATA, never creates a drivable shortcut.
  *
  * iOS loads at most one extra tile each scan, after normal active-route
  * requests. Only tiles adjacent to already loaded tiles qualify; a distant
  * ferry port or island cannot silently join the HQ road network.
  */
 considerExplorerExpansion(explorers:readonly Point[]):number{
  if(this.disposed||this.initializing||!this.loaded.size||!explorers.length||!this.canLoadAdditionalRoads()||
   typeof document!=='undefined'&&document.visibilityState==='hidden')return 0;
  const capacity=Math.min(IOS_REDUCED_MEMORY?1:2,
   Math.max(0,MAX_PENDING_TILES-this.queue.length-this.inFlight));
  if(!capacity)return 0;
  const now=Date.now(),maxRing=IOS_REDUCED_MEMORY?5:7;
  const choices=new Map<string,{id:string;score:number}>();
  for(const point of explorers){
   if(!validWorldPoint(point))continue;
   const cx=Math.floor(point[0]/this.tileSize),cy=Math.floor(point[1]/this.tileSize);
   // No countrywide scan: check at most 11×11 tile keys per mobile scout.
   for(let dy=-maxRing;dy<=maxRing;dy++)for(let dx=-maxRing;dx<=maxRing;dx++){
    const ring=Math.max(Math.abs(dx),Math.abs(dy));
    if(ring===0)continue;
    const x=cx+dx,y=cy+dy,id=x+'_'+y;
    if(!this.requestableStatic(id)||this.loaded.has(id)||this.queued.has(id)||
       (this.failedUntil.get(id)??0)>now)continue;
    let touchesLoaded=false;
    for(let ny=-1;ny<=1&&!touchesLoaded;ny++)
     for(let nx=-1;nx<=1;nx++)
      if((nx!==0||ny!==0)&&this.loaded.has((x+nx)+'_'+(y+ny))){
       touchesLoaded=true;break;
      }
    if(!touchesLoaded)continue;
    const score=ring+this.tileDistance(id,point)*3;
    const existing=choices.get(id);
    if(!existing||score<existing.score)choices.set(id,{id,score});
   }
  }
  // A stationary explorer can reach the next connected ring as coverage
  // grows. Empty downloaded cells are terminal, not stepping stones.
  if(this.initialized){
   const liveChoices=new Map<string,{id:string;score:number}>();
   for(const point of explorers){
    if(!validWorldPoint(point))continue;
    const origin=localRegionId(point);
    const covered=(cell:string)=>{
     const local='local:'+cell,center=localRegionCenter(cell);
     if(this.loaded.has(local))return (this.coverageCounts.get(local)??1)>0;
     const staticId=tileId(center[0],center[1],this.tileSize);
     return this.loaded.has(staticId)&&this.hasCompleteTile(staticId)&&(this.coverageCounts.get(staticId)??1)>0;
    };
    for(const cell of connectedCoverageFrontier(origin,LOCAL_REGION_SIZE,covered,
     cell=>this.useLiveRegion(cell)&&this.canRequest('local:'+cell),IOS_REDUCED_MEMORY?3:5)){
     const id='local:'+cell,center=localRegionCenter(cell);
     const score=Math.hypot((center[0]-point[0])*Math.cos(point[1]*Math.PI/180),center[1]-point[1])*40;
     if(score<(liveChoices.get(id)?.score??Infinity))liveChoices.set(id,{id,score});
    }
   }
   const next=[...liveChoices.values()].sort((a,b)=>a.score-b.score)[0];
   if(next)choices.set(next.id,next);
  }
  const selected=[...choices.values()].sort((a,b)=>a.score-b.score).slice(0,capacity);
  for(const {id,score} of selected){
   this.enqueue(id,3+score);
  }
  if(selected.length){
   diagnostic('roads:explorer-expansion',
    `requested=${selected.map(v=>v.id).join(',')} loaded=${this.loaded.size} queued=${this.queue.length} candidates=${choices.size}`);
   this.queue.sort((a,b)=>(this.priority.get(a)??Infinity)-(this.priority.get(b)??Infinity));
   this.pump();
  }
  return selected.length;
 }
 /** Always prioritise REAL depot/vehicle tiles over speculative neighbouring
  * roads. A small mobile reserve may be spent only on exact active tiles;
  * these requests never cross the hard Safari memory budget. */
 considerEssentialLocations(points:readonly Point[]):number{
  if(this.disposed||this.initializing||!this.canLoadAdditionalRoads(true))return 0;
  if(typeof document!=='undefined'&&document.visibilityState==='hidden')return 0;
  let added=0;
  // A large fleet cannot monopolize the two urgent slots with the first
  // depot or vehicle in the array forever.
  const start=this.essentialCursor%Math.max(1,points.length);
  for(let i=0;i<points.length;i++){
   const point=points[(start+i)%points.length];
   if(!validWorldPoint(point))continue;
   const id=this.dataIdAt(point);
   if(this.enqueue(id,-100+i/Math.max(1,points.length)))added++;
   if(added>=2){this.essentialCursor=start+i+1;break;}
  }
  // Promote existing queued work even when no new cell was added.
  this.flushQueue();
  if(added){
   diagnostic('roads:essential-request',
    `tiles=${this.queue.filter(key=>(this.priority.get(key)??0)<0).join(',')} edges=${this.edgeTotal} nodes=${this.graph.nodeKeys.length}`);
   this.queue.sort((a,b)=>(this.priority.get(a)??Infinity)-(this.priority.get(b)??Infinity));
   this.pump();
  }
  return added;
 }
 considerPoint(p:Point){this.consider([p]);}
 considerRoute(path:Point[],edgeIds?:readonly string[]):number{
  if(this.disposed||this.initializing||!path.length||typeof document!=='undefined'&&document.visibilityState==='hidden')return 0;
  const essential=this.canLoadAdditionalRoads(true),optional=this.canLoadAdditionalRoads();
  if(!essential&&!optional)return 0;
  let added=0;
  // Load the actual active edge first. A saved OSM edge may not be present
  // in an older complete package; then request its bounded live cells too.
  if(essential&&edgeIds?.[0]&&path[1]&&!roadSegmentLoaded(this.graph,edgeIds[0])){
   for(const cell of routeCoverageCells(path.slice(0,2),LOCAL_REGION_SIZE,6000,8)){
    const center=localRegionCenter(cell),staticId=tileId(center[0],center[1],this.tileSize);
    const staticWanted=this.requestableStatic(staticId)&&!this.loaded.has(staticId);
    if(this.enqueue(staticWanted?staticId:'local:'+cell,-90+added))added++;
    if(added>=2)break;
   }
  }
  if(optional){
   // Walk the exact upcoming corridor, including narrow cells between
   // sparse path vertices. Prefer a complete package over its live cells.
   const seen=new Set<string>();
   for(const cell of routeCoverageCells(path,LOCAL_REGION_SIZE,IOS_REDUCED_MEMORY?3500:8000,IOS_REDUCED_MEMORY?16:40)){
    const id=this.dataIdAt(localRegionCenter(cell));
    if(!id||seen.has(id))continue;seen.add(id);
    if(this.enqueue(id,.1+seen.size*.05))added++;
    if(added>=(IOS_REDUCED_MEMORY?2:4))break;
   }
  }
  this.flushQueue();return added;
 }
 consider(points:Point[]){if(this.disposed||this.initializing)return;
  if(typeof document!=='undefined'&&document.visibilityState==='hidden')return;
  for(const p of points)if(validWorldPoint(p))this.requestTurnOverlay(tileId(p[0],p[1],this.tileSize));
  if(!this.canLoadAdditionalRoads())return;
  for(const p of points){
   if(!validWorldPoint(p))continue;
   const exact=this.dataIdAt(p);
   if(exact)this.enqueue(exact,1);
   // Fetch the real adjacent live cell before a moving vehicle reaches its
   // boundary. Avoid queuing a viewport-sized set for every fleet tick.
   if(this.initialized){
    const liveBounds=localRegionBounds(localRegionId(p));
    const dx=Math.cos(p[1]*Math.PI/180)*111320,dy=111320;
    const probes:Point[]=[[liveBounds.west-.000001,p[1]],[liveBounds.east+.000001,p[1]],
     [p[0],liveBounds.south-.000001],[p[0],liveBounds.north+.000001]];
    const distances=[(p[0]-liveBounds.west)*dx,(liveBounds.east-p[0])*dx,(p[1]-liveBounds.south)*dy,(liveBounds.north-p[1])*dy];
    for(const {point,distance} of probes.map((point,i)=>({point,distance:distances[i]})).sort((a,b)=>a.distance-b.distance).slice(0,2)){
     if(distance>700||!validWorldPoint(point))continue;
     const id=this.dataIdAt(point);if(id)this.enqueue(id,1.5+distance/1000);
    }
   }
   for(const id of this.idsNear(p,PREFETCH_METERS))if(this.requestableStatic(id))
    this.enqueue(id,2+this.tileDistance(id,p));
  }
  this.flushQueue();
 }
 private pump(){
  if(this.backgroundTimer!==null||this.disposed)return;
  if(typeof document!=='undefined'&&document.visibilityState==='hidden')return;
  while(this.inFlight<MAX_CONCURRENT&&this.queue.length){
   const id=this.queue.shift()!;
   const priority=this.priority.get(id)??Infinity;
   this.priority.delete(id);
   // Skip discarded speculative work without blocking the urgent depot
   // locations queued behind it. The hard budget still applies to everyone.
   if(!this.canLoadAdditionalRoads(priority<0)){
    this.queued.delete(id);
    continue;
   }
   this.inFlight++;
   void this.load(id).catch(e=>{
    const attempts=(this.failures.get(id)??0)+1;this.failures.set(id,attempts);
    this.failedUntil.set(id,Date.now()+Math.min(600000,60000*2**Math.min(4,attempts-1)));
    this.onError(`Road tile ${id}: ${String(e)}`);
   }).finally(()=>{
    this.queued.delete(id);this.inFlight--;
    if(this.disposed)return;
    if(this.backgroundTimer===null)
     this.backgroundTimer=setTimeout(()=>{
      this.backgroundTimer=null;this.pump();
     },BACKGROUND_TILE_DELAY_MS);
   });
  }
 }
 /** Safari-safe ingestion: reuse parsed road objects locally instead of
  * structured-cloning 30k+ roads to a graph worker, receiving a second full
  * delta, and retaining that worker's unbounded global road-ID Set.
  * Road tile IDs are globally unique by OSM segment midpoint tile.
  */
 private async fitsMobileTile(roads:RoadSegment[]):Promise<boolean>{
  // Fast conservative upper bound for most tiles. Count actual new
  // nodes/segments only near the hard limit, yielding during dense scans.
  if(roadTileFitsBudget(true,this.edgeTotal,this.graph.nodeKeys.length,roads.length,roads.length*2))return true;
  const newNodes=new Set<string>(),newEdges=new Set<string>();
  let sliceStarted=performance.now();
  for(let i=0;i<roads.length;i++){
   if(this.disposed)return false;
   const r=roads[i],a=String(r.a),b=String(r.b);
   if(r.coordinates?.length!==2||!Number.isFinite(r.length)||r.length<=0||
    this.graph.edges.get(a)?.some(e=>e.id===r.id)||this.graph.edges.get(b)?.some(e=>e.id===r.id))continue;
   newEdges.add(r.id);if(!this.graph.nodes.has(a))newNodes.add(a);if(!this.graph.nodes.has(b))newNodes.add(b);
   if(!roadTileFitsBudget(true,this.edgeTotal,this.graph.nodeKeys.length,newEdges.size,newNodes.size))return false;
   if(i%96===0&&performance.now()-sliceStarted>=MERGE_BUDGET_MS){await yieldToRenderer();sliceStarted=performance.now();}
  }
  return true;
 }
 private async applyMobileRoads(roads:RoadSegment[]):Promise<number>{
  const seenInTile=new Set<string>();
  let applied=0,sliceStarted=performance.now(),yieldCount=0;
  for(let i=0;i<roads.length;i++){
   if(this.disposed)break;
   const road=roads[i];
   mergeRoadTurnRestrictions(this.graph,road.turnRestrictions);
   if(road.coordinates?.length!==2||!Number.isFinite(road.length)||road.length<=0||
      seenInTile.has(road.id))continue;
   seenInTile.add(road.id);
   const a=String(road.a),b=String(road.b);
   if(this.graph.edges.get(a)?.some(edge=>edge.id===road.id)||this.graph.edges.get(b)?.some(edge=>edge.id===road.id))continue;
   if(!this.graph.nodes.has(a)){
    this.graph.nodes.set(a,road.coordinates[0]);
    this.graph.nodeKeys.push(a);
   }
   if(!this.graph.nodes.has(b)){
    this.graph.nodes.set(b,road.coordinates[1]);
    this.graph.nodeKeys.push(b);
   }
   const speed=hardcodedRoadSpeedKph(road.highway);
   const add=(from:string,to:string)=>{
    let links=this.graph.edges.get(from);
    if(!links){links=[];this.graph.edges.set(from,links);}
    links.push({to,meters:road.length,id:road.id,speedKph:speed,
     highway:road.highway,layer:road.layer,bridge:road.bridge,tunnel:road.tunnel,
     level:road.level,taxiOnly:road.taxiOnly});
   };
   if(road.oneway!==-1)add(a,b);
   if(road.oneway!==1)add(b,a);
   applied++;
   if(i%96===0&&performance.now()-sliceStarted>=MERGE_BUDGET_MS){
    yieldCount++;await yieldToRenderer();sliceStarted=performance.now();
   }
  }
  diagnostic('roads:ios-direct-merge',
   `applied=${applied} yields=${yieldCount} nodes=${this.graph.nodeKeys.length}`);
  return applied;
 }
 private async load(id:string,supplied?:RoadSegment[]){if(this.loaded.has(id)||this.disposed)return;
  const fetchStarted=performance.now();const roads=supplied??(id.startsWith('local:')?await loadLocalRoadRegionById(id.slice(6)):await loadRoadTile(id));diagnostic('roads:tile',`loaded segments=${roads.length} parseMs=${Math.round(performance.now()-fetchStarted)} queued=${this.queue.length}`);if(this.disposed)return;
  if(IOS_REDUCED_MEMORY){
   if(!await this.fitsMobileTile(roads)){
    releaseRoadTile(id);
    if(this.disposed)return;
    if(!id.startsWith('local:'))this.oversizedStatic.add(id);
    else this.failedUntil.set(id,Date.now()+600000);
    diagnostic('roads:mobile-tile-deferred',`tile=${id} edges=${roads.length}; preserve the hard graph budget`);
    return;
   }
   // The tile parser already runs in its own worker. Avoid creating another
   // large structured-clone graph delta on Safari; merge in short UI slices.
   const applied=await this.applyMobileRoads(roads);
   if(this.disposed)return;
   this.edgeTotal+=applied;
  }else{
  // Build and deduplicate edges off the main thread. Only the compact graph
  // delta is applied to the live graph; rendering is yielded between batches.
  const workerStarted=performance.now();const delta=await this.prepareInWorker(roads);diagnostic('roads:worker',`processingMs=${Math.round(performance.now()-workerStarted)} nodes=${delta.nodes.length} edges=${delta.count}`);
  if(this.disposed)return;
  mergeRoadTurnRestrictions(this.graph,delta.turnRestrictions);
  const applyStarted=performance.now();let applyCpuMs=0,applyYields=0;let nodeIndex=0,edgeIndex=0;
  while(nodeIndex<delta.nodes.length||edgeIndex<delta.edges.length){
   const sliceStarted=performance.now();const deadline=sliceStarted+MERGE_BUDGET_MS;
   while(nodeIndex<delta.nodes.length&&performance.now()<deadline){
    const [key,point]=delta.nodes[nodeIndex++];
    if(!this.graph.nodes.has(key)){this.graph.nodes.set(key,point);this.graph.nodeKeys.push(key);}
   }
   while(edgeIndex<delta.edges.length&&performance.now()<deadline){
    const [key,links]=delta.edges[edgeIndex++];
    const existing=this.graph.edges.get(key);
    if(existing)existing.push(...links);else this.graph.edges.set(key,links);
   }
   applyCpuMs+=performance.now()-sliceStarted;
   if(nodeIndex<delta.nodes.length||edgeIndex<delta.edges.length){applyYields++;await yieldToRenderer();}
   if(this.disposed)return;
  }
  diagnostic('roads:apply',`elapsedMs=${Math.round(performance.now()-applyStarted)} cpuMs=${Math.round(applyCpuMs)} yields=${applyYields} nodes=${delta.nodes.length} edgeGroups=${delta.edges.length}`);this.edgeTotal+=delta.count;
  }
  this.loaded.add(id);this.failures.delete(id);this.failedUntil.delete(id);
  if(id.startsWith('local:')){
   const b=localRegionBounds(id.slice(6));
   const productive=roads.some(r=>{const [a,c]=r.coordinates;return Math.min(a[0],c[0])<=b.east&&Math.max(a[0],c[0])>=b.west&&Math.min(a[1],c[1])<=b.north&&Math.max(a[1],c[1])>=b.south;});
   this.coverageCounts.set(id,productive?roads.length:0);
  }else this.coverageCounts.set(id,roads.length);
  // The hard limit is checked before merge; stop speculative work when
  // the existing soft budget is reached.
  if(!this.canLoadAdditionalRoads())diagnostic('roads:ios-budget-applied',
   `loadedTile=${id} edges=${this.edgeTotal} nodes=${this.graph.nodeKeys.length}`);
   // Backpressure: do not start another tile while the dispatch worker is
   // processing this tile. Unbounded postMessage cloning exhausted iOS memory.
   const syncStarted=performance.now();
   await this.onRoads?.(roads);
   if(this.disposed)return;
   diagnostic('roads:dispatch-sync',`ackMs=${Math.round(performance.now()-syncStarted)} segments=${roads.length}`);
  // The routing graph and dispatch worker now own the data; discard the duplicate parsed array.
  releaseRoadTile(id);
  this.scheduleGraphPublish();
  this.requestTurnOverlay(id);
 }
 dispose(){this.disposed=true;if(this.backgroundTimer!==null){clearTimeout(this.backgroundTimer);this.backgroundTimer=null;}this.priority.clear();this.graphWorker?.terminate();this.graphWorker=null;for(const request of this.workerRequests.values())request.reject(new Error('Road network disposed'));this.workerRequests.clear();if(this.publishTimer!==null){clearTimeout(this.publishTimer);this.publishTimer=null;}this.queue.length=0;this.queued.clear();this.failedUntil.clear();}
}

