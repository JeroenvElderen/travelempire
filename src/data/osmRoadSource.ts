/** Small cached real-world road extracts for headquarters, explorers and street-level views.
 * OSM node and edge IDs match the original geographic import convention. */
import type {RoadSegment} from './roadTiles';
import {diagnostic} from '../frontendDiagnostics';
import {LIVE_ROAD_CACHE,encodeRoadJSON,decodeRoadJSON} from './roadPackageCache';
import {hardcodedRoadSpeedKph,parsePostedSpeedKph} from './hardcodedSpeedLimits';
import {parseTurnRestrictions,type OSMRestrictionRelation,type RoadTurnRestriction} from './osmTurnRestrictions';
type OSMNode={type:'node';id:number;lat:number;lon:number};
type OSMWay={type:'way';id:number;nodes:number[];tags?:Record<string,string>};
type OSMElement=OSMNode|OSMWay|OSMRestrictionRelation;
const HIGHWAYS=new Set(['motorway','motorway_link','trunk','trunk_link','primary','primary_link','secondary','secondary_link','tertiary','tertiary_link','unclassified','residential','living_street','service','road','track']);
const parents=['access','vehicle','motor_vehicle','motorcar'];
const granted=new Set(['yes','designated','permissive']);
const forbidden=new Set(['no','private']);
const asTag=(value:unknown)=>String(value??'').trim().toLowerCase();
export function parseRoadElements(elements:readonly OSMElement[]):RoadSegment[]{
 const nodes=new Map<number,OSMNode>();
 for(const e of elements)if(e.type==='node'&&Number.isFinite(e.lat)&&Number.isFinite(e.lon))nodes.set(e.id,e);
 const restrictions=parseTurnRestrictions(elements.filter((e):e is OSMRestrictionRelation=>e.type==='relation'));
 const result:RoadSegment[]=[];const seen=new Set<string>();
 for(const e of elements){
  if(e.type!=='way'||!Array.isArray(e.nodes))continue;
  const t=e.tags??{};const highway=t.highway;
  if(!HIGHWAYS.has(highway)||t.area==='yes')continue;
  const restricted=parents.some(k=>forbidden.has(asTag(t[k])));
  const conditional=['taxi','psv',...parents].some(k=>k+':conditional' in t);
  const taxiOnly=restricted&&!conditional&&granted.has(asTag(t.taxi??t.psv));
  if(restricted&&!taxiOnly)continue;
  const direction=asTag(taxiOnly?(t['oneway:taxi']??t['oneway:psv']??t.oneway):t.oneway);
  const oneway=['-1','reverse'].includes(direction)?-1:['yes','true','1'].includes(direction)?1:['no','false','0'].includes(direction)?0:t.junction==='roundabout'||highway==='motorway'?1:0;
  const speed=parsePostedSpeedKph(t.maxspeed)??hardcodedRoadSpeedKph(highway);
  const speedForward=parsePostedSpeedKph(t['maxspeed:forward']);
  const speedBackward=parsePostedSpeedKph(t['maxspeed:backward']);
  for(let i=1;i<e.nodes.length;i++){
   const a=nodes.get(e.nodes[i-1]),b=nodes.get(e.nodes[i]);if(!a||!b||a.id===b.id)continue;
   const id=e.id+':'+a.id+':'+b.id;if(seen.has(id))continue;
   const dx=(b.lon-a.lon)*Math.PI/180*Math.cos((a.lat+b.lat)*Math.PI/360);
   const dy=(b.lat-a.lat)*Math.PI/180;
   const length=Math.round(Math.hypot(dx,dy)*6371000*100)/100;
   if(length<=0)continue;seen.add(id);
   const road:RoadSegment={id,a:a.id,b:b.id,coordinates:[[a.lon,a.lat],[b.lon,b.lat]],length,highway,speed:Math.round(speed),oneway};
   if(speedForward!==undefined)road.speedForward=speedForward;
   if(speedBackward!==undefined)road.speedBackward=speedBackward;
   const turns=restrictions.get(e.id)?.filter(rule=>rule.via===a.id||rule.via===b.id);
   if(turns?.length)road.turnRestrictions=turns;
   if(taxiOnly)road.taxiOnly=true;
   const layer=Number(t.layer),level=Number(t.level);
   if(t.layer!==undefined&&Number.isFinite(layer))road.layer=layer;
   if(t.level!==undefined&&Number.isFinite(level))road.level=level;
   if(t.bridge&&!['no','false','0'].includes(asTag(t.bridge)))road.bridge=true;
   if(t.tunnel&&!['no','false','0'].includes(asTag(t.tunnel)))road.tunnel=true;
   result.push(road);
  }
 }
 return result;
}

export const LOCAL_REGION_SIZE=.02;
const CACHE_NAME=LIVE_ROAD_CACHE;
const localRequests=new Map<string,Promise<RoadSegment[]>>();
type Bounds={west:number;east:number;south:number;north:number};
export function localRegionId(point:[number,number]):string{
 return Math.floor(point[0]/LOCAL_REGION_SIZE)+'_'+Math.floor(point[1]/LOCAL_REGION_SIZE);
}
export function localRegionBounds(id:string,padding=0):Bounds{
 const [x,y]=id.split('_').map(Number);
 if(!Number.isInteger(x)||!Number.isInteger(y))throw Error('Invalid road region');
 return {west:Math.max(-180,x*LOCAL_REGION_SIZE-padding),east:Math.min(180,(x+1)*LOCAL_REGION_SIZE+padding),
  south:Math.max(-90,y*LOCAL_REGION_SIZE-padding),north:Math.min(90,(y+1)*LOCAL_REGION_SIZE+padding)};
}
export function localRegionCenter(id:string):[number,number]{
 const b=localRegionBounds(id);return [(b.west+b.east)/2,(b.south+b.north)/2];
}
export function localRegionIdsForBounds(west:number,east:number,south:number,north:number):string[]{
 // Only bounded street-level views; never enumerate an entire country.
 if(![west,east,south,north].every(Number.isFinite)||east<=west||north<=south||east-west>.065||north-south>.065)return [];
 const result:string[]=[];
 for(let x=Math.floor(west/LOCAL_REGION_SIZE);x<=Math.floor(east/LOCAL_REGION_SIZE);x++)
  for(let y=Math.floor(south/LOCAL_REGION_SIZE);y<=Math.floor(north/LOCAL_REGION_SIZE);y++)
   if(x>=-9000&&x<9000&&y>=-4500&&y<4500)result.push(x+'_'+y);
 return result;
}
export function roadsInBounds(roads:readonly RoadSegment[],b:Bounds):RoadSegment[]{
 // Retain original full OSM segments and node IDs at borders.
 return roads.filter(r=>{
  const [a,c]=r.coordinates;
  return Math.min(a[0],c[0])<=b.east&&Math.max(a[0],c[0])>=b.west&&
   Math.min(a[1],c[1])<=b.north&&Math.max(a[1],c[1])>=b.south;
 });
}
async function cachedRegion(key:string):Promise<RoadSegment[]|undefined>{
 try{const c=await caches.open(CACHE_NAME);const r=await c.match(key);if(!r)return;const value=await decodeRoadJSON(r);return Array.isArray(value)?value:undefined;}catch{return;}
}
async function rememberRegion(key:string,roads:RoadSegment[]):Promise<boolean>{
 try{const c=await caches.open(CACHE_NAME);try{await c.put(key,await encodeRoadJSON(roads));}catch(error){if(error instanceof DOMException&&error.name==='QuotaExceededError')return false;await c.put(key,await encodeRoadJSON(roads,false));}return true;}catch{return false;}
}
// Keep uncached requests serialized and bounded. Static packages are preferred
// for larger datasets. Respect public Overpass fair-use and rate limits.
let requestTail:Promise<unknown>=Promise.resolve(),nextRequestAt=0,cooldownUntil=0;
const requestTimes:number[]=[];
async function downloadElements(q:string,timeoutMs:number):Promise<OSMElement[]>{
 if(Date.now()<cooldownUntil)throw Error('Road service is temporarily rate-limited; retry later.');
 if(typeof navigator!=='undefined'&&!navigator.onLine)throw Error('Internet is unavailable; cached roads only.');
 const now=Date.now();while(requestTimes.length&&requestTimes[0]<now-3600000)requestTimes.shift();
 if(requestTimes.length>=40)throw Error('Live road request budget reached; use static data or wait before continuing.');
 await new Promise(resolve=>setTimeout(resolve,Math.max(0,nextRequestAt-Date.now())));
 requestTimes.push(Date.now());nextRequestAt=Date.now()+5000;
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{
  const endpoint=(import.meta.env.VITE_OSM_OVERPASS_URL??'https://overpass-api.de/api/interpreter').trim();
  const url=new URL(endpoint);url.searchParams.set('data',q);
  const r=await fetch(url.href,{signal:controller.signal});
  if(!r.ok){
   if(r.status===429||r.status===503)cooldownUntil=Date.now()+120000;
   throw Error('Road service HTTP '+r.status);
  }
  const data=await r.json() as {elements?:OSMElement[];remark?:string};
  if(data.remark||!Array.isArray(data.elements))throw Error('Incomplete OpenStreetMap region; will retry.');
  return data.elements;
 }finally{clearTimeout(timer);}
}
async function downloadRegion(id:string):Promise<RoadSegment[]>{
 // An overlap covers border junctions without inventing connections.
 const b=localRegionBounds(id,.003);
 const box=[b.south,b.west,b.north,b.east].map(n=>n.toFixed(5)).join(',');
 const q='[out:json][timeout:25];way["highway"~"^('+[...HIGHWAYS].join('|')+')$"]('+box+')->.roads;rel(bw.roads)["type"~"^restriction(:.*)?$"]->.turns;node(w.roads)->.nodes;(.roads;.nodes;.turns;);out body;';
 return roadsInBounds(parseRoadElements(await downloadElements(q,35000)),b);
}
/** Relation-only request for static archives predating turn metadata. No
 * additional road geometry is downloaded or added to the graph. */
export function staticTurnRestrictionQuery(id:string,size=.1):string{
 const [x,y]=id.split('_').map(Number);
 if(!Number.isInteger(x)||!Number.isInteger(y)||size!==.1||
  x< -1800||x>=1800||y< -900||y>=900)throw Error('Invalid static turn region');
 const box=[Math.max(-90,y*size-.002),Math.max(-180,x*size-.002),
  Math.min(90,(y+1)*size+.002),Math.min(180,(x+1)*size+.002)].map(n=>n.toFixed(5)).join(',');
 return '[out:json][timeout:15];rel["type"~"^restriction(:.*)?$"]('+box+');out body;';
}
const turnRequests=new Map<string,Promise<RoadTurnRestriction[]>>();
export function loadStaticTurnRestrictions(id:string,size=.1):Promise<RoadTurnRestriction[]>{
 const existing=turnRequests.get(id);if(existing)return existing;
 const task=(async()=>{
  const query=staticTurnRestrictionQuery(id,size);
  const key=new URL('data/local-turns/v1/'+id+'.json',window.location.href).href;
  try{
   const response=await (await caches.open(CACHE_NAME)).match(key);
   if(response){const saved=await response.json();if(Array.isArray(saved))return saved as RoadTurnRestriction[];}
  }catch{/* cache unavailable */}
  const request=requestTail.then(()=>downloadElements(query,22000));
  requestTail=request.catch(()=>{});
  const rules=[...parseTurnRestrictions((await request).filter((e):e is OSMRestrictionRelation=>e.type==='relation')).values()].flat();
  try{
   await (await caches.open(CACHE_NAME)).put(key,new Response(JSON.stringify(rules),{headers:{'Content-Type':'application/json'}}));
  }catch{/* cache unavailable */}
  return rules;
 })().finally(()=>turnRequests.delete(id));turnRequests.set(id,task);return task;
}
export function loadLocalRoadRegionById(id:string):Promise<RoadSegment[]>{
 const existing=localRequests.get(id);if(existing)return existing;
 const task=(async()=>{
  const key=new URL('data/local-road-region/v4/'+id+'.json',window.location.href).href;
  const saved=await cachedRegion(key);if(saved!==undefined){diagnostic('roads:cache',`source=region-cache tile=${id} segments=${saved.length}`);return saved;}
  // Previously cached road geometry and discoveries still work offline.
  const legacy=await cachedRegion(new URL('data/local-road-region/v3/'+id+'.json',window.location.href).href);
  if(legacy!==undefined&&typeof navigator!=='undefined'&&!navigator.onLine){diagnostic('roads:cache',`source=legacy-region-cache tile=${id}`);return legacy;}
  const request=requestTail.then(()=>downloadRegion(id));
  requestTail=request.catch(()=>{});
  try{const roads=await request;const stored=await rememberRegion(key,roads);diagnostic('roads:cache',`source=network-region tile=${id} stored=${stored} segments=${roads.length}`);return roads;}
  catch(error){if(legacy!==undefined){diagnostic('roads:cache',`source=legacy-region-cache tile=${id}`);return legacy;}throw error;}
 })().finally(()=>localRequests.delete(id));localRequests.set(id,task);return task;
}
export function loadLocalRoadRegion(point:[number,number]):Promise<RoadSegment[]>{
 return loadLocalRoadRegionById(localRegionId(point));
}
