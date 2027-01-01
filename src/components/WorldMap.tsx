import {energyPercent} from '../simulation/energy';
import './vehicle-sheet.css';
import {diagnostic} from '../frontendDiagnostics';
import {enablePerformanceMonitor,performanceMonitorEnabled,recordPerformance,incrementPerformance,readPerformance,recordActiveFrame,markMonitorSuspended,recordActivity,recordLongTask,type PerformanceSnapshot} from '../performanceMonitor';
import {applyTravelEmpireStyle,mapDayPhase} from './travelEmpireMapStyle';
import {gameHour,GAME_TIME_SCALE} from '../simulation/gameClock';
import type {GameClock} from '../simulation/gameClock';
import './station-markers.css';
import {useEffect,useMemo,useRef,useState} from 'react';
import {loadFerryNetwork,type FerryNetwork} from '../maritime/ferries';
import {syncFerryMapLayer} from './FerryMapLayer';
import {startAutomaticFerryMarkers} from '../maritime/automaticFerryMarkers';
import {PUBLIC_PASSENGER_FERRY_EPOCH_MS} from '../maritime/ferryService';
import type {FerryConnectionResult} from '../maritime/roadConnections';
import maplibregl from 'maplibre-gl';
import {diffVisibleRoads,withRoadFeatureId,intersectRoadIds,addedRoadIds,type RoadFeature} from './purpleRoadDiff';
import {ROAD_DISCOVERY_COLORS,undiscoveredRoads,visibleUndiscoveredRoadLimit} from './roadDiscoveryColors';
import {buildParkedCars,parkedCarSprites,type ParkingRoad} from './parkedCars';
import {syncRoadLevelsDebug,removeRoadLevelsDebug,ROAD_LEVEL_DEBUG_LAYER_IDS,type DebugRoad} from './roadLevelsDebug';
import MobilityMapLayer from './MobilityMapLayer';
import TrafficMapLayer from './TrafficMapLayer';
import {ROAD_TRAFFIC_COLORS,ROAD_TRAFFIC_LABELS,type RoadTrafficBand} from './trafficRoadColors';
import WorldEventsController,{type WorldActivitySnapshot} from './WorldEventsController';
import {setTrafficIncidents,trafficLevel,type TrafficIncident} from '../simulation/trafficConditions';
import ConstructionFreightLayer from './ConstructionFreightLayer';
import ResourceCollectorLayer from './ResourceCollectorLayer';
import GeneratedSupplierLayer from './GeneratedSupplierLayer';
import type {GeneratedSupplier} from '../generatedSuppliers';
import {collectorPosition,type CollectorVehicle} from '../resourceCollectors';
import {freightPosition,freightStage,freightStatusLabel,type ConstructionFreight} from '../constructionLogistics';
import {Map as MapIcon,Satellite} from 'lucide-react';
import type {Headquarters} from '../company';
import {driverSchedule} from '../simulation/driverSchedule';
import {advanceTaxi,type Taxi,type DriverRecord,type RoadGraph} from '../simulation/taxi';
import {vehicleActivity} from '../simulation/vehicleActivity';
import {liveJobMeter} from '../simulation/liveJobMeter';
import {deliveryPosition} from '../dealership';
import {audiA5PaintForVehicle,audiA5SpriteUrl} from '../audiA5Sprites';
import {audiA6PaintForVehicle,audiA6SpriteUrl} from '../audiA6Sprites';
import {skodaOctaviaPaintForVehicle,skodaOctaviaSpriteUrl} from '../skodaOctaviaSprites';
import {toyotaCorollaPaintForVehicle,toyotaCorollaSpriteUrl} from '../toyotaCorollaSprites';
import {estateSuvPaintForVehicle,estateSuvSpriteUrl} from '../estateSuvSprites';
import {loadStationTile,stationTileKey,type Station} from '../data/stations';
import {loadRestStopTile} from '../data/restStops';
import type {RestStop} from '../simulation/driverRest';
import type {PropertyHolding} from '../investments';
import {visibleOperationalPois} from './poiVisibility';

// The delivery SVG faces right (east) at zero rotation. Rotate it to the
// bearing of the current road segment, not the overall delivery route.

// In-memory, bounded startup trace. No vehicle coordinates or save contents are included.
const startupEvents:{ms:number;event:string;detail?:string}[]=[];
function startupTrace(event:string,detail?:string){
 const ms=typeof performance!=='undefined'?Math.round(performance.now()):0;
 startupEvents.push({ms,event,detail});diagnostic('map',event+(detail?' '+detail:''));
 if(startupEvents.length>120)startupEvents.shift();
}


function deliveryHeading(path: [number,number][], started: number, until: number, now: number): number {
 if (path.length < 2 || until <= started) return 0;
 const lengths = path.slice(1).map((p,i) => {
  const a=path[i];
  const lat=(a[1]+p[1])*Math.PI/360;
  return Math.hypot((p[0]-a[0])*111320*Math.cos(lat),(p[1]-a[1])*111320);
 });
 const total=lengths.reduce((sum,n)=>sum+n,0);
 let remaining=total*Math.max(0,Math.min(1,(now-started)/(until-started)));
 let index=lengths.length-1;
 for(let i=0;i<lengths.length;i++){
  if(remaining<=lengths[i]){index=i;break;}
  remaining-=lengths[i];
 }
 // Skip zero-length segments, which have no meaningful direction.
 if(lengths[index]<0.01){const found=lengths.findIndex(n=>n>=0.01);if(found<0)return 0;index=found;}
 const a=path[index],b=path[index+1];
 const east=(b[0]-a[0])*Math.cos((a[1]+b[1])*Math.PI/360);
 const north=b[1]-a[1];
 const bearing=Math.atan2(east,north)*180/Math.PI;
 return bearing-90;
}
// Render on the exact road segment used by the movement/discovery integrator.
function roadAlignedPosition(t:Taxi):[number,number]{
 if(t.path.length<2||t.status==='IDLE'||t.status==='PAUSED'||t.status==='REFUELLING'||t.status==='SERVICING')return t.position;
 const leg=Math.max(0,Math.min(t.path.length-2,t.leg));
 const a=t.path[leg],b=t.path[leg+1];
 if(!a||!b)return t.position;
 const dx=(b[0]-a[0])*111320*Math.cos((a[1]+b[1])*Math.PI/360);
 const dy=(b[1]-a[1])*111320;
 const length=Math.hypot(dx,dy);
 const fraction=length>0?Math.max(0,Math.min(1,t.distanceIntoLeg/length)):1;
 return [a[0]+(b[0]-a[0])*fraction,a[1]+(b[1]-a[1])*fraction];
}
function alignedTaxi(t:Taxi):Taxi{
 const position=roadAlignedPosition(t);
 return position===t.position?t:{...t,position};
}
// Interpolate the distance travelled along the actual OSM route, not the
// straight chord between simulation snapshots (which cuts across corners).
function positionOnTravelledRoute(from:Taxi,to:Taxi,fraction:number):[number,number]{
 const start=from.position,end=to.position;
 if(fraction<=0)return start;
 if(fraction>=1)return end;
 if(from.path.length<2||to.path.length<2||from.path!==to.path && (from.edgeIds.length>to.edgeIds.length||!from.edgeIds.every((id,i)=>id===to.edgeIds[i]))){
  return end;
 }
 const path=to.path;
 // On a mission transition, the old and new routes differ: don't attempt
 // to traverse unrelated geometry.
 if(from.leg>to.leg||from.leg>=path.length-1||to.leg>=path.length)return end;
 const points:[number,number][]=[start];
 for(let leg=from.leg;leg<to.leg&&leg<path.length-1;leg++)points.push(path[leg+1]);
 points.push(end);
 const distances:number[]=[];let total=0;
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i];
  const dx=(b[0]-a[0])*111320*Math.cos((a[1]+b[1])*Math.PI/360);
  const dy=(b[1]-a[1])*111320;
  const length=Math.hypot(dx,dy);distances.push(length);total+=length;
 }
 if(total<0.001)return end;
 let remaining=total*fraction;
 for(let i=0;i<distances.length;i++){
  if(remaining<=distances[i]||i===distances.length-1){
   const t=distances[i]>0?Math.min(1,remaining/distances[i]):1;
   return [points[i][0]+(points[i+1][0]-points[i][0])*t,points[i][1]+(points[i+1][1]-points[i][1])*t];
  }
  remaining-=distances[i];
 }
 return end;
}
// Spatial grid for map rendering only. Routing continues to use the complete graph.
const ROAD_GRID_DEGREES=0.05;
type IndexedRoad=DebugRoad&{highway?:string};
type RoadSpatialIndex={graph:RoadGraph;cursor:number;revision:number;cells:Map<string,IndexedRoad[]>;ids:Set<string>;byId:Map<string,IndexedRoad>;oversized:IndexedRoad[];edgeCounts:Map<string,number>};
const roadSpatialIndexes=new WeakMap<RoadGraph,RoadSpatialIndex>();
function roadCellKey(x:number,y:number){return x+':'+y;}
function indexRoadGraph(graph:RoadGraph,revision:number):RoadSpatialIndex{
 let index=roadSpatialIndexes.get(graph);
 if(!index){index={graph,cursor:0,revision:-1,cells:new Map(),ids:new Set(),byId:new Map(),oversized:[],edgeCounts:new Map()};roadSpatialIndexes.set(graph,index);}
 // Graph updates can append edges to nodes indexed in earlier tiles.
 // Rescan existing groups only on graph revision; viewport moves stay indexed.
 const rescan=index.revision!==revision;
 for(let i=rescan?0:index.cursor;i<graph.nodeKeys.length;i++){
  const from=graph.nodeKeys[i],a=graph.nodes.get(from);
  if(!a)continue;
  const links=graph.edges.get(from)??[];
  if(links.length===(index.edgeCounts.get(from)??0))continue;
  for(const edge of links){
   const found=index.byId.get(edge.id);
   if(found){
    if(found.aNode===from&&found.bNode===edge.to)found.forward=true;
    if(found.bNode===from&&found.aNode===edge.to)found.reverse=true;
    continue;
   }
   const b=graph.nodes.get(edge.to);
   if(!b)continue;
   index.ids.add(edge.id);
   const road:IndexedRoad={id:edge.id,a,b,aNode:from,bNode:edge.to,forward:true,reverse:false,highway:edge.highway,layer:edge.layer,bridge:edge.bridge,tunnel:edge.tunnel,level:edge.level};
   // Keep geometry addressable by ID when viewport indexing misses a cell.
   index.byId.set(edge.id,road);
   const minX=Math.floor(Math.min(a[0],b[0])/ROAD_GRID_DEGREES);
   const maxX=Math.floor(Math.max(a[0],b[0])/ROAD_GRID_DEGREES);
   const minY=Math.floor(Math.min(a[1],b[1])/ROAD_GRID_DEGREES);
   const maxY=Math.floor(Math.max(a[1],b[1])/ROAD_GRID_DEGREES);
   // Avoid unbounded indexing for malformed or exceptionally long segments.
   if((maxX-minX+1)*(maxY-minY+1)>128){index.oversized.push(road);continue;}
   for(let x=minX;x<=maxX;x++)for(let y=minY;y<=maxY;y++){
    const key=roadCellKey(x,y),cell=index.cells.get(key);
    if(cell)cell.push(road);else index.cells.set(key,[road]);
   }
  }
  index.edgeCounts.set(from,links.length);
 }
 index.cursor=graph.nodeKeys.length;
 index.revision=revision;
 return index;
}
// Stream viewport candidates instead of allocating an array containing every
// road in all visible grid cells before the first render slice can begin.
function* viewportRoadCandidates(index:RoadSpatialIndex,west:number,east:number,south:number,north:number):Generator<IndexedRoad>{
 const seen=new Set<string>();
 const minX=Math.floor(west/ROAD_GRID_DEGREES),maxX=Math.floor(east/ROAD_GRID_DEGREES);
 const minY=Math.floor(south/ROAD_GRID_DEGREES),maxY=Math.floor(north/ROAD_GRID_DEGREES);
 for(let x=minX;x<=maxX;x++)for(let y=minY;y<=maxY;y++){
  for(const road of index.cells.get(roadCellKey(x,y))??[]){
   if(seen.has(road.id))continue;
   seen.add(road.id);
   yield road;
  }
 }
 // Exceptional long segments were deliberately not inserted into every grid
 // cell; keep them eligible for the same viewport intersection check.
 for(const road of index.oversized)if(!seen.has(road.id))yield road;
}

type Basemap='standard'|'satellite';
type Props={depots?:Array<{id:string;name:string;lng:number;lat:number;capacity:number}>;companyId?:string;purchasedFerryRouteIds?:string[];ferryServiceStartedAt?:Record<string,number>;unlockedHarbourIds?:string[];selecting:boolean;onLocationSelected:(location:Headquarters)=>void;headquarters:Headquarters|null;taxis?:Taxi[];drivers?:DriverRecord[];ownedProperties?:PropertyHolding[];constructionSites?:Array<{id:string;name:string;longitude:number;latitude:number}>;constructionFreight?:Array<{id:string;siteName:string;freight:ConstructionFreight}>;collectorFleet?:CollectorVehicle[];collectorSuppliers?:Record<string,GeneratedSupplier>;constructionFreightFocus?:{id:string;token:number}|null;vehicleFocus?:{id:string;token:number}|null;exploredEdgeIds?:string[];graph?:RoadGraph|null;roadGraphVersion?:number;onTrafficIncidentsChange?:(incidents:TrafficIncident[])=>void;onViewportChange?:(bounds:{west:number;east:number;south:number;north:number})=>void;onExplorerCommand?:(id:string,action:'home'|'resume'|'teleport')=>void;onRequestRecovery?:(id:string,purpose:'fuel'|'depot')=>void;recoveryTargetIds?:string[];recoveryRequestedIds?:string[];gameClock?:GameClock|null;layersToggleToken?:number;shiftHours?:8|10;onShiftHoursChange?:(hours:8|10)=>void};
const key=import.meta.env.VITE_MAPTILER_KEY?.trim();const customStyle=import.meta.env.VITE_MAP_STYLE_URL?.trim();
function styleFor(mode:Basemap):string|null{if(!key)return mode==='standard'?customStyle||null:null;return `https://api.maptiler.com/maps/${mode==='standard'?'streets-v4':'hybrid'}/style.json?key=${encodeURIComponent(key)}`;}
export default function WorldMap({depots=[],companyId,purchasedFerryRouteIds=[],ferryServiceStartedAt={},unlockedHarbourIds=[],selecting,onLocationSelected,headquarters,taxis=[],drivers=[],ownedProperties=[],constructionSites=[],constructionFreight=[],collectorFleet=[],collectorSuppliers,constructionFreightFocus=null,vehicleFocus=null,exploredEdgeIds=[],graph,roadGraphVersion=0,onTrafficIncidentsChange,onViewportChange,onExplorerCommand,onRequestRecovery,recoveryTargetIds=[],recoveryRequestedIds=[],gameClock,layersToggleToken=0}:Props){
 const viewportCallbackRef=useRef(onViewportChange);viewportCallbackRef.current=onViewportChange;
 const driversRef=useRef(drivers);driversRef.current=drivers;
 const [perfOpen,setPerfOpen]=useState(false);
 const [perfSnapshot,setPerfSnapshot]=useState<PerformanceSnapshot|null>(null);
 useEffect(()=>{
  enablePerformanceMonitor(perfOpen);
  if(!perfOpen){setPerfSnapshot(null);return;}
  recordPerformance({visibleExplored:visibleExploredFeatures.current.size,exploredRoads:currentExploredRoads.current.size});
  setPerfSnapshot(readPerformance());
  const timer=window.setInterval(()=>setPerfSnapshot(readPerformance()),1000);
  return()=>{window.clearInterval(timer);enablePerformanceMonitor(false);};
 },[perfOpen]);
 const [ferryNetwork,setFerryNetwork]=useState<FerryNetwork|null>(null);
 useEffect(()=>{if(!perfOpen)return;const onVisibility=()=>markMonitorSuspended();document.addEventListener('visibilitychange',onVisibility);window.addEventListener('pageshow',onVisibility);window.addEventListener('pagehide',onVisibility);return()=>{document.removeEventListener('visibilitychange',onVisibility);window.removeEventListener('pageshow',onVisibility);window.removeEventListener('pagehide',onVisibility);};},[perfOpen]);
 useEffect(()=>{
  if(!perfOpen||typeof PerformanceObserver==='undefined')return;
  let observer:PerformanceObserver|undefined;
  try{
   observer=new PerformanceObserver(list=>{for(const entry of list.getEntries())recordLongTask(entry.duration);});
   observer.observe({entryTypes:['longtask']});
  }catch{observer?.disconnect();}
  return()=>observer?.disconnect();
 },[perfOpen]);
 useEffect(()=>{
  if(!perfOpen)return;
  const instance=map.current;if(!instance)return;
  let lastRender=0;
  const onRender=()=>{
   const now=performance.now();
   // Only report gaps between frames in an active rendering burst.
   // A long idle period followed by a render is not a blocked frame.
   if(lastRender&&now-lastRender>50&&now-lastRender<250&&instance.isMoving())recordActivity('map:render',now-lastRender);
   lastRender=now;
  };
  instance.on('render',onRender);
  return()=>{instance.off('render',onRender);};
 },[perfOpen]);
 useEffect(()=>{let active=true;loadFerryNetwork().then(data=>{if(active)setFerryNetwork(data)}).catch(err=>console.warn('Ferry overlay unavailable',err));return()=>{active=false}},[]);
 const [ferryConnections,setFerryConnections]=useState<FerryConnectionResult|undefined>(undefined);
 // Build a small spatial lookup in bounded batches, never inside a map event handler.
 useEffect(()=>{
  setFerryConnections(undefined);
  if(!graph||!ferryNetwork)return;
  let cancelled=false;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const cells=new Map<string,string[]>();
  const cellSize=0.002;
  const keyFor=(lng:number,lat:number)=>`${Math.floor(lng/cellSize)}:${Math.floor(lat/cellSize)}`;
  let offset=0;
  const build=()=>{
   if(cancelled)return;
   const until=Math.min(offset+2000,graph.nodeKeys.length);
   for(;offset<until;offset++){
    const id=graph.nodeKeys[offset];
    const p=graph.nodes.get(id);
    if(!p||!graph.edges.get(id)?.length)continue;
    const key=keyFor(p[0],p[1]);
    const list=cells.get(key);
    if(list)list.push(id);else cells.set(key,[id]);
   }
   if(offset<graph.nodeKeys.length){timer=setTimeout(build,0);return;}
   const connected:FerryConnectionResult['connected']=[];
   const unconnected:FerryConnectionResult['unconnected']=[];
   for(const port of ferryNetwork.ports){
    const access=port.roadAccess??port.position;
    const x=Math.floor(access[0]/cellSize),y=Math.floor(access[1]/cellSize);
    let bestId:string|undefined,bestDistance=Infinity;
    for(let dx=-2;dx<=2;dx++)for(let dy=-2;dy<=2;dy++){
     for(const id of cells.get(`${x+dx}:${y+dy}`)??[]){
      const p=graph.nodes.get(id)!;
      const lngMeters=(p[0]-access[0])*111320*Math.cos(access[1]*Math.PI/180);
      const latMeters=(p[1]-access[1])*111320;
      const distance=Math.hypot(lngMeters,latMeters);
      if(distance<bestDistance){bestDistance=distance;bestId=id;}
     }
    }
    if(bestId&&bestDistance<=250)connected.push({portId:port.id,roadNodeId:bestId,roadPoint:graph.nodes.get(bestId)!,distanceMeters:bestDistance});
    else unconnected.push({portId:port.id,reason:'No loaded drivable road node within 250 m'});
   }
   if(!cancelled)setFerryConnections({connected,unconnected});
  };
  timer=setTimeout(build,0);
  return()=>{cancelled=true;if(timer!==undefined)clearTimeout(timer)};
 },[graph,ferryNetwork]);
 useEffect(()=>{
  const instance=map.current;
  if(!instance||!ferryNetwork)return;
  const owned=new Set(purchasedFerryRouteIds);
  const update=()=>{if(instance.isStyleLoaded())syncFerryMapLayer(instance,ferryNetwork,owned,ferryConnections,new Set(unlockedHarbourIds))};
  instance.on('style.load',update);
  update();
  return()=>{instance.off('style.load',update);};
 },[ferryNetwork,purchasedFerryRouteIds,ferryConnections,unlockedHarbourIds]);
 const taxiPaintCache=useRef<Map<string,string>>(new Map());
 const taxiPaintRequests=useRef<Set<string>>(new Set());
 const taxiMarkers=useRef(new Map<string,maplibregl.Marker>());
 // Only visible tunnel road IDs are retained; no nationwide per-edge clone.
 const visibleTunnelIds=useRef(new Set<string>());
 const activityMarkers=useRef(new Map<string,maplibregl.Marker>());
 const explorerCommandRef=useRef(onExplorerCommand);explorerCommandRef.current=onExplorerCommand;
 const recoveryCommandRef=useRef(onRequestRecovery);recoveryCommandRef.current=onRequestRecovery;
 const recoveryStateRef=useRef({active:new Set<string>(),requested:new Set<string>()});recoveryStateRef.current={active:new Set(recoveryTargetIds),requested:new Set(recoveryRequestedIds)};
 const taxiStateRef=useRef(taxis);taxiStateRef.current=taxis;
 const stationMarkers=useRef(new Map<string,maplibregl.Marker>());
 const restMarkers=useRef(new Map<string,maplibregl.Marker>());
 const ferryPositionsRef=useRef<Array<{id:string;point:[number,number]}>>([]);
 const gameClockNowRef=useRef(gameClock);gameClockNowRef.current=gameClock;
 const ferryServiceStartsRef=useRef(ferryServiceStartedAt);ferryServiceStartsRef.current=ferryServiceStartedAt;
 const offscreenLayer=useRef<HTMLDivElement>(null);
 const depotMarkers=useRef(new Map<string,maplibregl.Marker>());
 const [restStops,setRestStops]=useState<RestStop[]>([]);
 const [restStatus,setRestStatus]=useState('Rest POI lookup waiting');
 const [stations,setStations]=useState<Station[]>([]);
 const [stationStatus,setStationStatus]=useState('Station lookup waiting');
 // Map POI visibility follows investments and active vehicle destinations.
 // Neither marker visibility nor local tile loading governs routing eligibility.
 const destinationKey=taxis.map(t=>{
  if(t.status!=='RETURNING'&&t.status!=='REFUELLING'&&t.status!=='SERVICING')return '';
  return [t.id,t.status,t.refillDestination?.join(','),t.serviceDestination?.join(','),
   t.restStopPosition?.join(','),t.restStopId].join(':');
 }).filter(Boolean).join('|');
 const facilityTargets=useMemo(()=>{
  const stations:Array<[number,number]>=[];
  const rests:Array<[number,number]>=[];
  for(const t of taxis){
   if(t.status!=='RETURNING'&&t.status!=='REFUELLING'&&t.status!=='SERVICING')continue;
   if(t.refillDestination)stations.push(t.refillDestination);
   if(t.serviceDestination)stations.push(t.serviceDestination);
   if(t.restStopPosition)rests.push(t.restStopPosition);
  }
  return {stations,rests};
 // destinationKey deliberately captures changes to only relevant vehicle fields.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[destinationKey]);
 const visiblePoi=useMemo(()=>visibleOperationalPois(stations,restStops,
  ownedProperties,taxis),[stations,restStops,ownedProperties,destinationKey]);
 const deliveryMarkers=useRef(new Map<string,maplibregl.Marker>());
 const constructionMarkers=useRef(new Map<string,maplibregl.Marker>());
 const initialHeadquarters=useRef(headquarters);
 const firstHeadquartersPositioned=useRef(false);
 const container=useRef<HTMLDivElement>(null);const map=useRef<maplibregl.Map|null>(null);const marker=useRef<maplibregl.Marker|null>(null);const onLocationRef=useRef(onLocationSelected);onLocationRef.current=onLocationSelected;

 const selectingRef=useRef(selecting);selectingRef.current=selecting;
 useEffect(()=>{startupTrace('WorldMap mounted');},[]);
 useEffect(()=>{startupTrace('Road graph changed',graph?('nodes='+graph.nodeKeys.length):'not ready');},[graph]);
 useEffect(()=>{startupTrace('Exploration changed','roads='+exploredEdgeIds.length);},[exploredEdgeIds.length]);
 const [showMobilityExploration,setShowMobilityExploration]=useState(false);
 const [showSuppliers,setShowSuppliers]=useState(()=>{try{return localStorage.getItem('travelempire.map.suppliers')!=='off'}catch{return true}});
 useEffect(()=>{try{localStorage.setItem('travelempire.map.suppliers',showSuppliers?'on':'off')}catch{}},[showSuppliers]);
 const [showUndiscoveredRoads,setShowUndiscoveredRoads]=useState(()=>{
  try{return localStorage.getItem('travelempire.map.undiscovered-roads')!=='off';}catch{return true;}
 });
 useEffect(()=>{try{localStorage.setItem('travelempire.map.undiscovered-roads',showUndiscoveredRoads?'on':'off');}catch{/* optional preference */}},[showUndiscoveredRoads]);
 const [showTrafficOverlay,setShowTrafficOverlay]=useState(()=>{
  try{return localStorage.getItem('travelempire.map.traffic-layer')==='on';}catch{return false;}
 });
 useEffect(()=>{try{localStorage.setItem('travelempire.map.traffic-layer',showTrafficOverlay?'on':'off');}catch{/* optional preference */}},[showTrafficOverlay]);
 const showTrafficOverlayRef=useRef(showTrafficOverlay);showTrafficOverlayRef.current=showTrafficOverlay;
 const [trafficRoadRevision,setTrafficRoadRevision]=useState(0);
 const [trafficIncidentRevision,setTrafficIncidentRevision]=useState(0);

 const [worldStatus,setWorldStatus]=useState<WorldActivitySnapshot|null>(null);
 const [showRoadLevelsDebug,setShowRoadLevelsDebug]=useState(false);
 const [roadLevelsStats,setRoadLevelsStats]=useState('Zoom in to inspect road connectivity');
 const [showUndergroundVehicles,setShowUndergroundVehicles]=useState(false);
 const showUndergroundVehiclesRef=useRef(false);showUndergroundVehiclesRef.current=showUndergroundVehicles;const [roadStatus,setRoadStatus]=useState('Waiting for geographic road tiles');const [basemap,setBasemap]=useState<Basemap>('standard');const [error,setError]=useState<string|null>(null);const [ready,setReady]=useState(false);const [selectorOpen,setSelectorOpen]=useState(false);const lastLayersToggle=useRef(layersToggleToken);useEffect(()=>{if(layersToggleToken===lastLayersToggle.current)return;lastLayersToggle.current=layersToggleToken;setSelectorOpen(v=>!v);},[layersToggleToken]);const [lookingUp,setLookingUp]=useState(false);const busy=useRef(false);
 const freightRef=useRef(constructionFreight);freightRef.current=constructionFreight;
 const [trackedCargo,setTrackedCargo]=useState<{id:string;token:number}|null>(null);
 const [trackedCargoLabel,setTrackedCargoLabel]=useState('');
 useEffect(()=>{
  if(constructionFreightFocus)setTrackedCargo(constructionFreightFocus);
 },[constructionFreightFocus?.id,constructionFreightFocus?.token]);
 useEffect(()=>{
  if(!ready||!trackedCargo||!map.current)return;
  const instance=map.current;
  let started=false,lastLabel='',disposed=false;
  const follow=()=>{
   if(disposed||document.hidden)return;
   const clock=gameClockNowRef.current;
   const entry=freightRef.current.find(item=>item.id===trackedCargo.id);
   if(!clock||!entry){setTrackedCargo(null);return;}
   const now=(clock.epochMs+Math.max(0,Date.now()-clock.lastRealMs)*GAME_TIME_SCALE)/3600000;
   const vehicle=freightPosition(entry.freight,now);
   if(!vehicle){setTrackedCargo(null);return;}
   const label=freightStatusLabel[freightStage(entry.freight,now)]+' · '+entry.siteName;
   if(label!==lastLabel){lastLabel=label;setTrackedCargoLabel(label);}
   if(!started){
    started=true;
    // Show the ship's surrounding sea corridor; zoom closer when it becomes a truck.
    instance.easeTo({center:vehicle.point,zoom:vehicle.kind==='ship'?10.5:13.5,duration:750,essential:true});
    return;
   }
   // Follow only when the vehicle starts drifting away from the centre.
   // Avoid resetting camera/tiles every frame on mobile Safari.
   const screen=instance.project(vehicle.point);
   const centre=instance.project(instance.getCenter());
   if(Math.hypot(screen.x-centre.x,screen.y-centre.y)>24)
    instance.easeTo({center:vehicle.point,duration:600,essential:true});
  };
  const stopOnDrag=()=>setTrackedCargo(null);
  instance.on('dragstart',stopOnDrag);
  follow();
  const timer=window.setInterval(follow,1100);
  return()=>{
   disposed=true;window.clearInterval(timer);
   instance.off('dragstart',stopOnDrag);
  };
 },[ready,trackedCargo?.id,trackedCargo?.token]);
 // Tap a diagnostic road or endpoint to inspect actual OSM identifiers.
 useEffect(()=>{
  const instance=map.current;
  if(!ready||!instance||!showRoadLevelsDebug)return;
  const inspect=(event:maplibregl.MapMouseEvent)=>{
   if(selectingRef.current)return;
   const layers=ROAD_LEVEL_DEBUG_LAYER_IDS.filter(id=>instance.getLayer(id));
   if(!layers.length)return;
   const feature=instance.queryRenderedFeatures(event.point,{layers})[0];
   if(!feature)return;
   const p=feature.properties??{};
   const endpoint=feature.layer.id==='te-road-level-terminals';
   const message=endpoint
    ?p.kind==='level-transition'
     ?`Real level transition · shared OSM node ${String(p.node??'?')} · outbound ${String(p.outgoing??'?')}. These road segments actually meet in the routing graph.`
     :`No loaded outbound connection · OSM node ${String(p.node??'?')} · inbound ${String(p.incoming??'?')}. Other tiles may still be loading.`
    :`OSM road ${String(p.roadId??'?')} · ${String(p.kind??'?')} · ${String(p.direction??'?')} · layer ${String(p.layer??0)}${p.level!==null&&p.level!==undefined?' · level '+String(p.level):''} · OSM nodes ${String(p.aNode??'?')} → ${String(p.bNode??'?')}`;
   new maplibregl.Popup({offset:14,maxWidth:'320px'}).setLngLat(event.lngLat)
    .setText(message).addTo(instance);
  };
  instance.on('click',inspect);
  return()=>{instance.off('click',inspect);};
 },[ready,showRoadLevelsDebug]);
 useEffect(()=>{const style=styleFor('standard');if(!container.current||!style)return;startupTrace('MapLibre constructor started');const instance=new maplibregl.Map({container:container.current,style,center:initialHeadquarters.current?[initialHeadquarters.current.lng,initialHeadquarters.current.lat]:[-6.1,53.2],zoom:initialHeadquarters.current?11:9,minZoom:1,maxZoom:19,attributionControl:false});map.current=instance;instance.addControl(new maplibregl.NavigationControl({showCompass:true}),'bottom-right');instance.addControl(new maplibregl.AttributionControl({compact:true}),'bottom-left');instance.on('styleimagemissing',event=>{
  if(!event.id||instance.hasImage(event.id))return;
  instance.addImage(event.id,{width:1,height:1,data:new Uint8Array(4)});
 });instance.on('load',()=>{startupTrace('MapLibre load event');setReady(true);});instance.on('error',e=>{diagnostic('map:error',String(e.error).slice(0,200));console.error('MapLibre:',e.error);setError('Some map resources failed to load. Check your API key and network.');});
 instance.on('click',async e=>{if(!selectingRef.current)return;if(busy.current)return;busy.current=true;setLookingUp(true);setError(null);const {lng,lat}=e.lngLat;try{if(!key)throw Error('MapTiler API key required for location lookup.');const response=await fetch(`https://api.maptiler.com/geocoding/${lng},${lat}.json?key=${encodeURIComponent(key)}&language=en`);if(!response.ok)throw Error(`Location lookup failed (${response.status})`);const data=await response.json() as {features?:Array<{text?:string;place_name?:string;place_type?:string[];properties?:Record<string,unknown>;context?:Array<{id?:string;text?:string;short_code?:string}>}>};const features=data.features??[];const place=features[0];const context=[...(place?.context??[])];for(const f of features){if(f.place_type?.includes('country'))context.push({id:'country',text:f.text,short_code:String(f.properties?.short_code??'')});if(f.place_type?.includes('region'))context.push({id:'region',text:f.text});}const country=context.find(c=>c.id?.startsWith('country'));const region=context.find(c=>c.id?.startsWith('region'));if(!country?.text)throw Error('Select a location on land within a recognized country.');onLocationRef.current({lng,lat,label:place?.text||place?.place_name||`${lat.toFixed(4)}, ${lng.toFixed(4)}`,country:country.text,countryCode:country.short_code??'',region:region?.text??''});}catch(err){setError(err instanceof Error?err.message:'Unable to identify this location.');}finally{busy.current=false;setLookingUp(false);}});
 return()=>{taxiMarkers.current.forEach(m=>m.remove());taxiMarkers.current.clear();activityMarkers.current.forEach(m=>m.remove());activityMarkers.current.clear();stationMarkers.current.forEach(m=>m.remove());stationMarkers.current.clear();restMarkers.current.forEach(m=>m.remove());restMarkers.current.clear();depotMarkers.current.forEach(m=>m.remove());depotMarkers.current.clear();deliveryMarkers.current.forEach(m=>m.remove());deliveryMarkers.current.clear();marker.current?.remove();marker.current=null;map.current=null;instance.remove();};},[]);
 useEffect(()=>{if(!map.current)return;map.current.getCanvas().style.cursor=selecting?'crosshair':'';},[selecting]);
 useEffect(()=>{if(!map.current)return;marker.current?.remove();marker.current=null;if(headquarters){marker.current=new maplibregl.Marker({color:'#4bd9ac'}).setLngLat([headquarters.lng,headquarters.lat]).setPopup(new maplibregl.Popup({offset:20}).setText(`${headquarters.label} — ${headquarters.country}`)).addTo(map.current);marker.current.getElement().style.zIndex='3';if(!firstHeadquartersPositioned.current){firstHeadquartersPositioned.current=true;map.current.jumpTo({center:[headquarters.lng,headquarters.lat],zoom:Math.max(map.current.getZoom(),11)});}else{map.current.flyTo({center:[headquarters.lng,headquarters.lat],zoom:Math.max(map.current.getZoom(),11)});}}},[headquarters]);
 useEffect(()=>{if(!map.current)return;const ids=new Set(depots.map(d=>d.id));for(const [id,m] of depotMarkers.current)if(!ids.has(id)){m.remove();depotMarkers.current.delete(id);}for(const d of depots){const existing=depotMarkers.current.get(d.id);if(existing){existing.setLngLat([d.lng,d.lat]);continue;}const marker=new maplibregl.Marker({color:'#f7ae43'}).setLngLat([d.lng,d.lat]).setPopup(new maplibregl.Popup({offset:18}).setText(`${d.name} · ${d.capacity} spaces`)).addTo(map.current);depotMarkers.current.set(d.id,marker);}},[depots]);
 // Owned internal building sites, separate from explored-road and taxi markers.
 useEffect(()=>{
  const instance=map.current;
  if(!instance||!ready)return;
  const ids=new Set(constructionSites.map(site=>site.id));
  for(const [id,marker] of constructionMarkers.current){
   if(!ids.has(id)){marker.remove();constructionMarkers.current.delete(id);}
  }
  for(const site of constructionSites){
   const existing=constructionMarkers.current.get(site.id);
   if(existing){existing.setLngLat([site.longitude,site.latitude]);continue;}
   const marker=new maplibregl.Marker({color:'#c5a0f2'})
    .setLngLat([site.longitude,site.latitude])
    .setPopup(new maplibregl.Popup({offset:16}).setText(site.name+' · Internal construction site'))
    .addTo(instance);
   marker.getElement().style.zIndex='6';
   constructionMarkers.current.set(site.id,marker);
  }
 },[ready,constructionSites]);
 useEffect(()=>()=>{for(const marker of constructionMarkers.current.values())marker.remove();constructionMarkers.current.clear();},[]);
 // Load POI tiles only where a vehicle has an actual operational
 // destination. Fleet routing loads its own data independently of the map.
 useEffect(()=>{
  if(!ready||!facilityTargets.stations.length){
   setStations([]);setStationStatus('Stations hidden unless a vehicle is travelling to one');
   return;
  }
  let cancelled=false;
  const unique=new Map<string,[number,number]>();
  for(const point of facilityTargets.stations){
   const key=stationTileKey(point[0],point[1]);
   if(!unique.has(key))unique.set(key,point);
  }
  void Promise.allSettled([...unique.values()].map(point=>
   loadStationTile(point[0],point[1]))).then(results=>{
   if(cancelled)return;
   const found=new Map<string,Station>();
   for(const result of results)if(result.status==='fulfilled')
    for(const station of result.value)found.set(station.id,station);
   setStations([...found.values()]);
   setStationStatus(found.size+' facilities indexed near active vehicle destinations');
  });
  return()=>{cancelled=true;};
 },[ready,facilityTargets.stations]);
 useEffect(()=>{
  if(!ready||!facilityTargets.rests.length){
   setRestStops([]);setRestStatus('Rest facilities hidden unless invested in or targeted');
   return;
  }
  let cancelled=false;
  const unique=new Map<string,[number,number]>();
  for(const point of facilityTargets.rests){
   const key=stationTileKey(point[0],point[1]);
   if(!unique.has(key))unique.set(key,point);
  }
  void Promise.allSettled([...unique.values()].map(point=>
   loadRestStopTile(point[0],point[1]))).then(results=>{
   if(cancelled)return;
   const found=new Map<string,RestStop>();
   for(const result of results)if(result.status==='fulfilled')
    for(const stop of result.value)found.set(stop.id,stop);
   setRestStops([...found.values()]);
   setRestStatus(found.size+' rest facilities indexed near active vehicle destinations');
  });
  return()=>{cancelled=true;};
 },[ready,facilityTargets.rests]);
 useEffect(()=>{
  const instance=map.current;if(!instance)return;
  const visible=visiblePoi.stations;
  const ids=new Set(visible.map(s=>s.id));
  for(const [id,marker] of stationMarkers.current)if(!ids.has(id)){
   marker.remove();stationMarkers.current.delete(id);
  }
  for(const station of visible){
   if(stationMarkers.current.has(station.id))continue;
   const element=document.createElement('div');
   element.className=`te-station-marker te-station-${station.kind}`;
   element.textContent=station.kind==='fuel'?'⛽':station.kind==='charging'?'⚡':'🔧';
   element.title=station.name;
   const popup=new maplibregl.Popup({offset:15}).setText(
    `${station.name} · ${station.kind==='fuel'?'Fuel':station.kind==='charging'?'EV charging':'Vehicle workshop'}`);
   stationMarkers.current.set(station.id,new maplibregl.Marker({element,anchor:'bottom'})
    .setLngLat([station.lng,station.lat]).setPopup(popup).addTo(instance));
  }
  diagnostic('map:poI-markers',`stations=${visible.length} activeDestinations=${facilityTargets.stations.length}`);
 },[visiblePoi.stations,ready]);
 useEffect(()=>{
  const instance=map.current;if(!instance)return;
  const visible=visiblePoi.restStops;
  const ids=new Set(visible.map(p=>p.id));
  for(const [id,marker] of restMarkers.current)if(!ids.has(id)){
   marker.remove();restMarkers.current.delete(id);
  }
  for(const stop of visible){
   if(restMarkers.current.has(stop.id))continue;
   const element=document.createElement('div');
   element.className='te-station-marker te-rest-'+stop.kind;
   element.textContent=stop.kind==='hotel'?'🛏️':stop.kind==='parking'?'🅿️':'☕';
   element.title=stop.name;
   const label=stop.kind==='hotel'?'Hotel / accommodation':
    stop.kind==='parking'?'Parking':stop.kind==='services'?'Motorway services':'Rest area';
   restMarkers.current.set(stop.id,new maplibregl.Marker({element,anchor:'bottom'})
    .setLngLat(stop.position).setPopup(new maplibregl.Popup({offset:15})
    .setText(stop.name+' · '+label)).addTo(instance));
  }
  diagnostic('map:poI-markers',`rest=${visible.length} invested=${ownedProperties.length}`);
 },[visiblePoi.restStops,ready]);
 const taxisRef=useRef(taxis);taxisRef.current=taxis;
 // One-shot camera focus from Operations. Unlike cargo tracking, this never
 // keeps following the vehicle or resets the camera on subsequent ticks.
 useEffect(()=>{
  if(!ready||!map.current||!vehicleFocus)return;
  const target=taxisRef.current.find(t=>t.id===vehicleFocus.id);
  const collector=collectorFleet.find(v=>v.id===vehicleFocus.id);
  const depot=collector&&depots.find(d=>d.id===collector.warehouseId);
  const point=target?.position??(collector?(collector.trip?collectorPosition(collector.trip,gameClock?.epochMs??collector.trip.startedAt):depot?[depot.lng,depot.lat] as [number,number]:headquarters?[headquarters.lng,headquarters.lat] as [number,number]:null):null);
  if(!point)return;
  map.current.flyTo({center:point,
   zoom:Math.max(map.current.getZoom(),13.3),speed:1.3,essential:true});
 },[ready,vehicleFocus?.id,vehicleFocus?.token]);

 // Render one simulation tick behind the authoritative state. This avoids running
 // the road integrator on every animation frame and prevents one-second jumps.
 const graphRef=useRef(graph);graphRef.current=graph;
 const taxiSnapshots=useRef(new Map<string,{from:Taxi;to:Taxi;forecast:Taxi;at:number}>());
 const taxiHeadingState=useRef(new Map<string,{angle:number;position:[number,number];at:number}>());
 // Render-only state. Simulation position, job status and saved coordinates are untouched.
 const renderedPosition=useRef(new Map<string,[number,number]>());
 useEffect(()=>{
 const started=performance.now();
 const now=started;
 const wallNow=Date.now();
 let changed=0,unchanged=0,created=0,removed=0;
 const ids=new Set<string>();
 for(const taxi of taxis)if((!taxi.deliveryUntil||taxi.deliveryUntil<=wallNow)&&taxi.ferryTrip?.stage!=='sailing')ids.add(taxi.id);
 for(const [id,m] of taxiMarkers.current){
  if(!ids.has(id)){m.remove();taxiMarkers.current.delete(id);activityMarkers.current.get(id)?.remove();activityMarkers.current.delete(id);taxiSnapshots.current.delete(id);taxiHeadingState.current.delete(id);renderedPosition.current.delete(id);removed++;}
 }
 for(const taxi of taxis){
  if((taxi.deliveryUntil&&taxi.deliveryUntil>wallNow)||taxi.ferryTrip?.stage==='sailing')continue;
  const renderTaxi=alignedTaxi(taxi);
  const previous=taxiSnapshots.current.get(taxi.id);
  // React may supply new Taxi objects with unchanged render-relevant state.
  // Preserve the animation clock and forecast in that case.
  const sameMotion=!!previous&&previous.to.position[0]===renderTaxi.position[0]&&previous.to.position[1]===renderTaxi.position[1]&&previous.to.status===taxi.status&&previous.to.path===renderTaxi.path&&previous.to.edgeIds===taxi.edgeIds&&previous.to.leg===taxi.leg&&previous.to.distanceIntoLeg===taxi.distanceIntoLeg&&previous.to.speedKph===taxi.speedKph;
  if(sameMotion){unchanged++;}else{changed++;}
  const existingElement=taxiMarkers.current.get(taxi.id)?.getElement();
  const title=`${taxi.name} · ${taxi.status} · ${Math.round(taxi.speedKph??0)} km/h`;
  if(existingElement&&existingElement.title!==title)existingElement.title=title;
  const activity=vehicleActivity(taxi);
  const activityElement=activityMarkers.current.get(taxi.id)?.getElement();
  if(activityElement&&activityElement.dataset.activity!==activity.label){
   activityElement.textContent=activity.icon;activityElement.dataset.activity=activity.label;activityElement.title=activity.label;
  }
  if(!sameMotion){
   const predicted=graphRef.current&&taxi.status!=='IDLE'?alignedTaxi(advanceTaxi(renderTaxi,graphRef.current,0.65,gameClock?.epochMs??Date.now()).taxi):renderTaxi;
   // Do not extrapolate across a route transition to a disconnected location.
   const forecast=predicted.path===renderTaxi.path&&predicted.edgeIds===renderTaxi.edgeIds&&predicted.leg>=renderTaxi.leg?predicted:renderTaxi;
   // Preserve the last rendered position across simulation ticks to avoid
   // one-frame jumps when the simulation and animation clocks differ.
   // Only do this on the same route; a new job must not interpolate from
   // the old job's unrelated path.
   const sameRoute=!!previous&&previous.to.path===taxi.path&&
    previous.to.edgeIds===renderTaxi.edgeIds&&previous.to.leg<=renderTaxi.leg;
   const displayed=renderedPosition.current.get(taxi.id);
   const from=sameRoute&&displayed?{...previous!.to,position:displayed}:sameRoute?previous!.to:renderTaxi;
   taxiSnapshots.current.set(taxi.id,{from,to:renderTaxi,forecast,at:now});
  }if(!taxiMarkers.current.has(taxi.id)&&map.current){const el=document.createElement('div');el.className='taxi-map-marker';const img=document.createElement('img');if(taxi.kind==='explorer'){const filters:Record<string,string>={motorway:'hue-rotate(0deg)',trunk:'hue-rotate(25deg)',primary:'hue-rotate(70deg)',secondary:'hue-rotate(130deg)',tertiary:'hue-rotate(185deg)',residential:'hue-rotate(235deg)',rural:'hue-rotate(275deg)',service:'hue-rotate(310deg)',poi:'hue-rotate(160deg)',completion:'hue-rotate(90deg)'};img.style.filter=filters[taxi.explorerRole??'']??'';}img.src=`${import.meta.env.BASE_URL??'/'}assets/${taxi.kind==='recovery'?'heavy_recovery_truck.svg':taxi.kind==='explorer'?(taxi.explorerRole==='completion'?'SimpleBlueCarTopView.svg':taxi.explorerRole==='highway'?'SimpleBlueCarTopView.svg':taxi.explorerRole==='urban'?'SimpleOrangeCarTopView.svg':taxi.explorerRole==='poi'?'SimpleBlueCarTopView.svg':'SimpleBlueCarTopView.svg'):'car_topview.svg'}`;img.alt='';img.draggable=false;
   // Model-specific PNGs for Audi, Skoda and Toyota estate cars; no per-frame recolouring.
   const a6Paint=(taxi.kind??'taxi')==='taxi'?
    audiA6PaintForVehicle(taxi.vehicleModel,taxi.vehicleOptionIds,taxi.vehiclePaintHex):null;
   const skodaPaint=(taxi.kind??'taxi')==='taxi'?
    skodaOctaviaPaintForVehicle(taxi.vehicleModel,taxi.vehicleOptionIds,taxi.vehiclePaintHex):null;
   const audiPaint=(taxi.kind??'taxi')==='taxi'?
    a6Paint??audiA5PaintForVehicle(taxi.vehicleModel,taxi.vehicleOptionIds,taxi.vehiclePaintHex):null;
   const toyotaPaint=(taxi.kind??'taxi')==='taxi'?
    toyotaCorollaPaintForVehicle(taxi.vehicleModel,taxi.vehicleOptionIds,taxi.vehiclePaintHex):null;
   const estatePaint=(taxi.kind??'taxi')==='taxi'?
    estateSuvPaintForVehicle(taxi.vehicleModel,taxi.vehicleOptionIds,taxi.vehiclePaintHex):null;
   const vehiclePaint=estatePaint??toyotaPaint??skodaPaint??audiPaint;
   if(vehiclePaint){
    img.dataset.vehiclePaint=vehiclePaint.id;
    const defaultCarIcon=img.src;
    img.addEventListener('error',()=>{
     if(img.src!==defaultCarIcon)img.src=defaultCarIcon;
    },{once:true});
    const source=estatePaint?estateSuvSpriteUrl(estatePaint.id):
     toyotaPaint?toyotaCorollaSpriteUrl(toyotaPaint.id):
     skodaPaint?skodaOctaviaSpriteUrl(skodaPaint.id):
     a6Paint?audiA6SpriteUrl(a6Paint.id):audiA5SpriteUrl(audiPaint!.id);
    void source.then(url=>{
     if(url&&img.isConnected)img.src=url;
    });
   }
   // Other taxis retain the existing SVG tinting.
   else if((taxi.kind??'taxi')==='taxi'&&taxi.vehiclePaintHex&&/^#[0-9a-fA-F]{6}$/.test(taxi.vehiclePaintHex)){
    const hex=taxi.vehiclePaintHex.toUpperCase();
    const cache=taxiPaintCache.current;
    const cached=cache.get(hex);
    if(cached)img.src=cached;
    else {
     if(!taxiPaintRequests.current.has(hex)){
      taxiPaintRequests.current.add(hex);
      fetch(`${import.meta.env.BASE_URL??'/'}assets/car_topview.svg`).then(r=>{if(!r.ok)throw Error('Taxi SVG unavailable');return r.text()}).then(svg=>{
       const rgb=(h:string)=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
       const shade=(h:string,f:number)=>'#'+rgb(h).map(v=>Math.max(0,Math.min(255,Math.round(v*f))).toString(16).padStart(2,'0')).join('');
       // The source body paint uses two gradient stops; keep all non-body SVG artwork unchanged.
       const painted=svg.replace(/stop-color="#f8ce00"/gi,`stop-color="${hex}"`).replace(/stop-color="#b79700"/gi,`stop-color="${shade(hex,0.72)}"`);
       const blobUrl=URL.createObjectURL(new Blob([painted],{type:'image/svg+xml'}));
       cache.set(hex,blobUrl);
       for(const [id,marker] of taxiMarkers.current){const vehicle=taxiStateRef.current.find(t=>t.id===id);if(vehicle?.vehiclePaintHex?.toUpperCase()===hex){const image=marker.getElement().querySelector('img');if(image)image.src=blobUrl;}}
      }).catch(err=>console.warn('Taxi paint SVG could not be loaded',err)).finally(()=>taxiPaintRequests.current.delete(hex));
     }
    }
   }
   el.appendChild(img);
    const activity=vehicleActivity(taxi);
    el.title=taxi.name+' · '+activity.label;
   if(taxi.kind!=='recovery'){
    el.style.cursor='pointer';el.setAttribute('role','button');el.setAttribute('tabindex','0');
    const openControls=(event:Event)=>{event.stopPropagation();const current=taxiStateRef.current.find(t=>t.id===taxi.id);if(!current||!map.current)return;
     const pending=current.recoveryPending||recoveryStateRef.current.active.has(current.id)||recoveryStateRef.current.requested.has(current.id);
     // One shared, map-independent bottom sheet avoids map popup repositioning and marker occlusion.
     document.querySelector('.te-vehicle-sheet')?.remove();
     const sheet=document.createElement('section');sheet.className='te-vehicle-sheet';sheet.setAttribute('role','dialog');sheet.setAttribute('aria-label',current.name+' vehicle details');
     const grab=document.createElement('button');grab.type='button';grab.className='te-sheet-grab';grab.setAttribute('aria-label','Expand or collapse vehicle details');
     const header=document.createElement('div');header.className='te-sheet-header';
     const icon=document.createElement('div');icon.className='te-sheet-icon';icon.textContent=current.kind==='explorer'?'◆':'🚕';
     const title=document.createElement('div');title.className='te-sheet-title';
     const name=document.createElement('strong');name.textContent=current.vehicleModel||current.name;
     const subtitle=document.createElement('small');subtitle.textContent=current.name+' · '+(current.kind==='explorer'?'Explorer':'Taxi')+' · '+current.status.replaceAll('_',' ');
     title.append(name,subtitle);
     const close=document.createElement('button');close.type='button';close.className='te-sheet-close';close.textContent='×';close.setAttribute('aria-label','Close vehicle details');close.addEventListener('click',()=>sheet.remove());
     header.append(icon,title,close);
     const stats=document.createElement('div');stats.className='te-sheet-stats';
     const metric=(label:string,value:string)=>{const box=document.createElement('div');const number=document.createElement('strong');number.textContent=value;const caption=document.createElement('small');caption.textContent=label;box.append(number,caption);stats.appendChild(box);return number;};
     const speedValue=metric('Speed',Math.round(current.speedKph??0)+' km/h');
     const conditionValue=metric('Condition',Math.round(current.vehicleCondition??100)+'%');
     const energyValue=metric('Energy',Math.round(energyPercent(current))+'%');
     // Passenger-only running fare meter: read the latest simulated vehicle
     // each refresh, not the snapshot from when the bottom sheet opened.
     // No extra React or MapLibre updates are needed on iPhone.
     const jobPanel=document.createElement('div');
     jobPanel.className='te-sheet-job-meter';
     const jobHeading=document.createElement('div');
     jobHeading.className='te-sheet-job-heading';
     const jobLabel=document.createElement('strong');
     const jobPhase=document.createElement('small');
     jobHeading.append(jobLabel,jobPhase);
     const jobStats=document.createElement('div');
     jobStats.className='te-sheet-job-stats';
     const jobMoney=document.createElement('strong');
     const jobDistance=document.createElement('strong');
     const jobFareCell=document.createElement('div');
     const jobDistanceCell=document.createElement('div');
     const jobFareText=document.createElement('small');
     jobFareText.textContent='Live fare';
     const jobDistanceText=document.createElement('small');
     jobDistanceText.textContent='Distance driven';
     jobFareCell.append(jobMoney,jobFareText);
     jobDistanceCell.append(jobDistance,jobDistanceText);
     jobStats.append(jobFareCell,jobDistanceCell);
     const track=document.createElement('div');
     track.className='te-sheet-job-track';
     const fill=document.createElement('div');
     fill.className='te-sheet-job-fill';
     track.appendChild(fill);
     const jobFoot=document.createElement('small');
     jobFoot.className='te-sheet-job-foot';
     jobPanel.append(jobHeading,jobStats,track,jobFoot);
     const euro=(amount:number)=>'€'+amount.toFixed(2);
     const refreshJobMeter=()=>{
      if(!sheet.isConnected)return;
      const vehicle=taxiStateRef.current.find(t=>t.id===current.id);
      if(!vehicle){sheet.remove();return;}
      speedValue.textContent=Math.round(vehicle.speedKph??0)+' km/h';
      conditionValue.textContent=Math.round(vehicle.vehicleCondition??100)+'%';
      energyValue.textContent=Math.round(energyPercent(vehicle))+'%';
      const job=liveJobMeter(vehicle);
      jobPanel.hidden=!job;
      if(!job)return;
      const pickup=job.phase==='pickup';
      const distanceClass=vehicle.jobTripType==='intercity'?'Intercity':
       vehicle.jobTripType==='regional'?'Regional':'Local';
      const passenger=vehicle.jobPassengerType?
       vehicle.jobPassengerType.charAt(0).toUpperCase()+vehicle.jobPassengerType.slice(1):'Passenger';
      const group=vehicle.jobPassengerCount&&vehicle.jobPassengerCount>1?
       vehicle.jobPassengerCount+' pax':'1 pax';
      jobLabel.textContent=passenger+' · '+group+' · '+distanceClass;
      jobPhase.textContent=pickup?'Pickup':'On board';
      jobMoney.textContent=euro(job.earnedSoFar);
      jobDistance.textContent=job.drivenKm.toFixed(2)+' / '+job.totalKm.toFixed(2)+' km';
      jobFareText.textContent=pickup?'Fare starts at pickup':'Fare accumulated';
      jobDistanceText.textContent=pickup?'To pickup':'Job distance';
      fill.style.width=(job.progress*100).toFixed(1)+'%';
      const originLabel=vehicle.jobPickupPlaceName?
       'From '+vehicle.jobPickupPlaceName+' · ':'';
      const service=pickup?
       (Number.isFinite(vehicle.jobExpectedSatisfaction)?
        ' · Pickup outlook '+Math.round(vehicle.jobExpectedSatisfaction!)+'/100':'')+
       (Number.isFinite(vehicle.jobEstimatedPickupSeconds)?
        ' · ETA '+Math.ceil(vehicle.jobEstimatedPickupSeconds!/60)+' min':''):
       Number.isFinite(vehicle.jobCustomerSatisfaction)?
        ' · Pickup satisfaction '+Math.round(vehicle.jobCustomerSatisfaction!)+'/100':'';
      jobFoot.textContent=originLabel+(pickup?
       'Quoted fare '+euro(job.expectedFare)+' · pickup travel not charged'+service:
       'Expected fare '+euro(job.expectedFare)+' · credited only at drop-off'+service);
     };
     const restPanel=document.createElement('div');restPanel.className='te-sheet-rest';
     const restHeader=document.createElement('div');restHeader.className='te-sheet-rest-header';
     const restTitle=document.createElement('strong'),restRemaining=document.createElement('small');
     restHeader.append(restTitle,restRemaining);
     const restTrack=document.createElement('div');restTrack.className='te-sheet-rest-track';
     const restFill=document.createElement('div');restFill.className='te-sheet-rest-fill';restTrack.append(restFill);
     const restInfo=document.createElement('small');restInfo.className='te-sheet-rest-info';
     restPanel.append(restHeader,restTrack,restInfo);
     const refreshRest=()=>{
      const vehicle=taxiStateRef.current.find(t=>t.id===current.id);
      const resting=vehicle?.status==='PAUSED'&&!!vehicle.shiftParked&&!vehicle.ferryTrip&&!vehicle.recoveryPending;
      restPanel.hidden=!resting;if(!vehicle||!resting)return;
      const clock=gameClockNowRef.current;
      const gameNow=clock?clock.epochMs+Math.max(0,Date.now()-clock.lastRealMs)*GAME_TIME_SCALE:Date.now();
      const overnight=vehicle.restStopId?.startsWith('hotel:')||vehicle.restStopId?.startsWith('overnight:');
      const duration=(overnight?540:30)*60000;
      let until=vehicle.restUntilGameMs;
      let scheduledDuration=duration;
      let scheduleLabel=overnight?'Overnight rest':'Rest / break';
      if(vehicle.kind!=='explorer'&&typeof until!=='number'){
       const schedule=driverSchedule(vehicle,driversRef.current,gameNow);
       if(!schedule.onDuty){
        const remainingHours=(24-schedule.elapsed)%24;
        until=gameNow+remainingHours*3600000;
        scheduledDuration=12*3600000;
        scheduleLabel='Off-duty rest';
       }else if(schedule.onBreak){
        until=schedule.breakEndsAt;
        scheduledDuration=30*60000;
        scheduleLabel='Scheduled break';
       }
      }
      restTitle.textContent=scheduleLabel;
      if(typeof until==='number'&&Number.isFinite(until)){
       const remaining=Math.max(0,until-gameNow),progress=Math.max(0,Math.min(100,(1-remaining/scheduledDuration)*100));
       restFill.style.width=progress.toFixed(1)+'%';restTrack.classList.remove('indeterminate');
       const minutes=Math.ceil(remaining/60000);
       restRemaining.textContent=minutes>=60?Math.floor(minutes/60)+'h '+String(minutes%60).padStart(2,'0')+'m left':minutes+'m left';
       restInfo.textContent=Math.round(progress)+'% complete · game time';
      }else{
       restTrack.classList.add('indeterminate');restFill.style.width='35%';
       restRemaining.textContent='Waiting for schedule';
       restInfo.textContent='No confirmed end time';
      }
     };
     const toggle=document.createElement('button');toggle.type='button';toggle.className='te-sheet-toggle';toggle.textContent='More details ↑';
     const details=document.createElement('div');details.className='te-sheet-details';details.hidden=true;
     const addRow=(label:string,value:string)=>{const row=document.createElement('div');row.className='te-sheet-row';const a=document.createElement('span');a.textContent=label;const b=document.createElement('strong');b.textContent=value;row.append(a,b);details.appendChild(row);};
     addRow('Driver',current.driver||'Autonomous');
     addRow('Current operation',vehicleActivity(current).label);
      if(current.restStopName)addRow('Rest destination',current.restStopName);
     addRow('Mileage',Math.round(current.operatingKm??0).toLocaleString()+' km');
     addRow('Completed trips',String(current.completed??0));
     if(current.kind==='explorer')addRow('Roads discovered',(current.uniqueDiscoveredKm??0).toFixed(1)+' km');
     const actions=document.createElement('div');actions.className='te-sheet-actions';
     const heading=document.createElement('strong');heading.className='te-sheet-section';heading.textContent='ROADSIDE ASSISTANCE';details.appendChild(heading);
     const addAction=(text:string,purpose:'fuel'|'depot')=>{const button=document.createElement('button');button.type='button';button.textContent=text;button.disabled=pending||Boolean(current.deliveryUntil&&current.deliveryUntil>Date.now());button.addEventListener('click',()=>{if(window.confirm('Request recovery for '+current.name+'?')){recoveryCommandRef.current?.(current.id,purpose);sheet.remove();}});actions.appendChild(button);};
     addAction('⛽ Fuel / charging station','fuel');addAction('⌂ Nearest depot','depot');
     if(current.kind==='explorer'){
      const button=document.createElement('button');button.type='button';
      const paused=current.status==='PAUSED';
      button.textContent=paused?'Resume exploration':'Send home & pause';
      button.disabled=pending||(!paused&&current.status==='RETURNING'&&Boolean(current.pauseAtHome));
      button.addEventListener('click',()=>{explorerCommandRef.current?.(current.id,paused?'resume':'home');sheet.remove();});
      actions.appendChild(button);
     }
     if(current.kind==='explorer'||current.kind==='taxi'||!current.kind){
      const teleport=document.createElement('button');teleport.type='button';
      teleport.textContent='↪ Reset to depot';
      teleport.disabled=pending||Boolean(current.ferryTrip)||Boolean(current.recoveryPending)||
       Boolean(current.deliveryUntil&&current.deliveryUntil>Date.now());
      teleport.title='Instantly reset this vehicle to its assigned depot road, cancelling its current route';
      teleport.addEventListener('click',()=>{
       if(!window.confirm('Teleport '+current.name+' to its assigned depot? This cancels its current trip.'))return;
       explorerCommandRef.current?.(current.id,'teleport');sheet.remove();
      });
      actions.appendChild(teleport);
     }
     if(pending){const notice=document.createElement('small');notice.textContent='Recovery already requested or in progress';details.appendChild(notice);}
     details.appendChild(actions);
     const setExpanded=(value:boolean)=>{sheet.classList.toggle('expanded',value);details.hidden=!value;toggle.textContent=value?'Less details ↓':'More details ↑';};
     toggle.addEventListener('click',()=>setExpanded(details.hidden));grab.addEventListener('click',()=>setExpanded(details.hidden));
     let touchStartY=0;sheet.addEventListener('touchstart',e=>{touchStartY=e.touches[0]?.clientY??0},{passive:true});sheet.addEventListener('touchend',e=>{const delta=(e.changedTouches[0]?.clientY??touchStartY)-touchStartY;if(delta < -45)setExpanded(true);else if(delta>45&&(!sheet.classList.contains('expanded')||details.scrollTop===0))setExpanded(false);},{passive:true});
     sheet.append(grab,header,stats,jobPanel,restPanel,toggle,details);document.body.appendChild(sheet);
     refreshJobMeter();refreshRest();
     const jobRefresh=window.setInterval(()=>{
      if(!sheet.isConnected){window.clearInterval(jobRefresh);return;}
      refreshJobMeter();refreshRest();
     },500);
    };
    el.addEventListener('click',openControls);
    el.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();openControls(event);}});
   }
   const m=new maplibregl.Marker({element:el,anchor:'center',rotationAlignment:'map',pitchAlignment:'map'}).setLngLat(roadAlignedPosition(taxi)).addTo(map.current);m.getElement().style.zIndex='3';taxiMarkers.current.set(taxi.id,m);m.getElement().title=title;
   const badge=document.createElement('span');badge.className='te-vehicle-status-marker';badge.textContent=activity.icon;badge.dataset.activity=activity.label;badge.title=activity.label;badge.setAttribute('aria-hidden','true');
   const activityMarker=new maplibregl.Marker({element:badge,anchor:'center',offset:[0,-27],rotationAlignment:'viewport',pitchAlignment:'viewport'}).setLngLat(roadAlignedPosition(taxi)).addTo(map.current);
   activityMarker.getElement().style.zIndex='4';activityMarkers.current.set(taxi.id,activityMarker);created++;}}
 const duration=performance.now()-started;
 if(duration>12)console.warn('[TravelEmpire] Slow vehicle snapshot update',{durationMs:Math.round(duration),fleet:taxis.length,changed,unchanged,created,removed});
},[taxis]);
 useEffect(()=>{
  let frame=0;
  let lastDeliveryRefresh=0;
  let lastFrameAt=0,frameSamples=0,slowFrames=0,maxFrameGap=0;
  let lastPerfReport=performance.now();
  // iPhone Safari has 50+ DOM vehicle markers plus a WebGL map. Updating
  // their positions at 60 Hz duplicates work without improving simulation.
  // Aim for ~30 Hz while preserving the existing smooth road interpolation.
  const mobileMarkerFrameMs=typeof navigator!=='undefined'&&/iPhone|iPad|iPod/i.test(navigator.userAgent)?32:0;
  let lastMobileMarkerFrame=0;
  const animate=()=>{
   const frameNow=performance.now();
   if(document.hidden||mobileMarkerFrameMs&&frameNow-lastMobileMarkerFrame<mobileMarkerFrameMs){
    if(document.hidden)lastFrameAt=0;
    frame=requestAnimationFrame(animate);
    return;
   }
   lastMobileMarkerFrame=frameNow;
   if(performanceMonitorEnabled())recordActiveFrame(frameNow);

   if(lastFrameAt){const gap=frameNow-lastFrameAt;frameSamples++;if(gap>50)slowFrames++;maxFrameGap=Math.max(maxFrameGap,gap);}
   lastFrameAt=frameNow;
   if(frameNow-lastPerfReport>=30000){if(slowFrames>5)console.warn('[TravelEmpire] Map frame delays',{slowFrames,frameSamples,maxGapMs:Math.round(maxFrameGap),markers:taxiMarkers.current.size});frameSamples=0;slowFrames=0;maxFrameGap=0;lastPerfReport=frameNow;}
   // Delivery animations are less frequent than vehicle position interpolation.
   if(frameNow-lastDeliveryRefresh>=100){
    lastDeliveryRefresh=frameNow;
    const wallNow=Date.now();
   const deliveries=taxisRef.current.filter(t=>t.deliveryUntil&&t.deliveryUntil>wallNow);
   const activeIds=new Set(deliveries.map(t=>t.id));
   for(const [id,m] of deliveryMarkers.current)if(!activeIds.has(id)){m.remove();deliveryMarkers.current.delete(id)}
   for(const taxi of deliveries){
    const point=deliveryPosition(taxi,wallNow);if(!point||!map.current)continue;
    let m=deliveryMarkers.current.get(taxi.id);
    if(!m){const el=document.createElement('div');el.className='delivery-map-marker';const img=document.createElement('img');img.src=`${import.meta.env.BASE_URL}assets/delivery_truck.svg`;img.alt='Vehicle delivery';el.appendChild(img);m=new maplibregl.Marker({element:el,anchor:'center',rotationAlignment:'map',pitchAlignment:'map'}).setLngLat(point).addTo(map.current);m.getElement().style.zIndex='3';deliveryMarkers.current.set(taxi.id,m)}
    m.setLngLat(point);
    if(taxi.deliveryPath&&taxi.deliveryStartedAt&&taxi.deliveryUntil){
     m.setRotation(deliveryHeading(taxi.deliveryPath,taxi.deliveryStartedAt,taxi.deliveryUntil,wallNow));
    }
    m.getElement().title=`Delivering ${taxi.vehicleModel??taxi.name}`;
   }
   }
   const now=frameNow;
   for(const [id,snapshot] of taxiSnapshots.current){
    const marker=taxiMarkers.current.get(id);if(!marker)continue;
    const taxi=snapshot.to;
    const tunnelLeg=taxi.edgeIds[Math.max(0,Math.min(taxi.leg,taxi.edgeIds.length-1))];
    // A road-level tunnel obscures the vehicle visually; simulation continues.
    const underground=!!tunnelLeg&&visibleTunnelIds.current.has(tunnelLeg);
    const opacity=underground?(showUndergroundVehiclesRef.current?'0.4':'0'):'1';
    const element=marker.getElement();
    if(element.style.opacity!==opacity)element.style.opacity=opacity;
    const activity=activityMarkers.current.get(id);
    const activityElement=activity?.getElement();
    if(activityElement&&activityElement.style.opacity!==opacity)activityElement.style.opacity=opacity;
    if(snapshot.from.position[0]===snapshot.to.position[0]&&snapshot.from.position[1]===snapshot.to.position[1]&&snapshot.to.position[0]===snapshot.forecast.position[0]&&snapshot.to.position[1]===snapshot.forecast.position[1]&&renderedPosition.current.has(id))continue;
    const elapsed=Math.max(0,(now-snapshot.at)/1000);
    // Continue a short distance along the actual road after a late simulation tick.
    // Forecast is computed only when authoritative state changes, never per frame.
    const position=elapsed<=1
      ?positionOnTravelledRoute(snapshot.from,snapshot.to,Math.min(1,elapsed))
      :positionOnTravelledRoute(snapshot.to,snapshot.forecast,Math.min(1,(elapsed-1)/0.65));
    const lastRendered=renderedPosition.current.get(id);
    if(!lastRendered||Math.abs(lastRendered[0]-position[0])+Math.abs(lastRendered[1]-position[1])>1e-9){
     marker.setLngLat(position);
     activity?.setLngLat(position);
     renderedPosition.current.set(id,position);
    }
    // Derive heading from the interpolated *displayed* motion, not the next
    // simulation leg: otherwise rotation leads the marker at intersections.
    const previousHeading=taxiHeadingState.current.get(id);
    if(previousHeading){
     const dx=(position[0]-previousHeading.position[0])*Math.cos(position[1]*Math.PI/180);
     const dy=position[1]-previousHeading.position[1];
     const distanceSquared=dx*dx+dy*dy;
     // Ignore tiny coordinate oscillations while an explorer waits at a junction.
     // Such movements are rendering noise, not a new road direction.
     if(distanceSquared>2.5e-13){
      const target=Math.atan2(dx,dy)*180/Math.PI;
      const delta=((target-previousHeading.angle+540)%360)-180;
      const dt=Math.min(0.1,Math.max(0,(now-previousHeading.at)/1000));
      // Smooth short-arc turning, including wraparound at 0/360 degrees.
      // A speed-aware turn response avoids snapping at intersections while
      // keeping fast-moving taxis aligned with the road direction.
      const blend=1-Math.exp(-dt/((taxi.speedKph ?? 0)>45?0.12:0.20));
      previousHeading.angle+=delta*blend;
      if(Math.abs(delta*blend)>0.05){marker.setRotation(previousHeading.angle);}
     }
     previousHeading.position=position;
     previousHeading.at=now;
    }else{
     let initial=0;
     if(taxi.path.length>1){
      const index=Math.min(taxi.leg,taxi.path.length-2);
      const a=taxi.path[index],b=taxi.path[index+1];
      initial=Math.atan2((b[0]-a[0])*Math.cos((a[1]+b[1])*Math.PI/360),b[1]-a[1])*180/Math.PI;
     }
     taxiHeadingState.current.set(id,{angle:initial,position,at:now});
     marker.setRotation(initial);
      
    }

   }
   frame=requestAnimationFrame(animate);
  };
  frame=requestAnimationFrame(animate);
  return()=>cancelAnimationFrame(frame);
 },[]);
 // Keep visible road geometry separate from the fast-changing purple overlay.
 // Discovery updates must not depend on the map moving or on a full graph scan.
 const refreshRoadLines=useRef<(()=>void)|null>(null);
 const lastExplorerTelemetry=useRef<Map<string,{leg:number;edge:string;status:string}>>(new Map());
 useEffect(()=>{
  for(const taxi of taxis){
   if(taxi.kind!=='explorer')continue;
   const edge=taxi.edgeIds[taxi.leg]??'(none)';
   const previous=lastExplorerTelemetry.current.get(taxi.id);
   if(!previous||previous.leg!==taxi.leg||previous.edge!==edge||previous.status!==taxi.status){
    if(previous&&previous.leg!==taxi.leg){
     const completed=taxi.edgeIds[Math.max(0,taxi.leg-1)]??previous.edge;
     addDebug(`NODE reached: ${taxi.name}, leg ${previous.leg}→${taxi.leg}, edge ${completed.slice(0,24)}, state=${exploredEdgeIds.includes(completed)?'explored':'PENDING'}`);
    }else if(!previous||previous.status!==taxi.status){
     addDebug(`Explorer ${taxi.name}: ${taxi.status}, leg ${taxi.leg}, route edges ${taxi.edgeIds.length}`);
    }
    lastExplorerTelemetry.current.set(taxi.id,{leg:taxi.leg,edge,status:taxi.status});
   }
  }
 },[taxis,exploredEdgeIds]);

 const addDebug=(_message:string)=>{};


 const currentExploredRoads=useRef<Set<string>>(new Set());
 const visibleExploredFeatures=useRef<Map<string,RoadFeature>>(new Map());
 // Tracks only the features last enqueued to MapLibre, not the entire road graph.
 const purpleSentFeatures=useRef<Map<string,RoadFeature>>(new Map());
 const purpleSentSource=useRef<maplibregl.GeoJSONSource|null>(null);
 const visibleRoadIndex=useRef<Map<string,RoadFeature>>(new Map());
 // Capped viewport-only preview geometry; discoveries stay independent of this cap.
 const visibleBaseRoads=useRef<Map<string,RoadFeature>>(new Map());
 const redSentFeatures=useRef<Map<string,RoadFeature>>(new Map());
 const redSentSource=useRef<maplibregl.GeoJSONSource|null>(null);
 // Retain the spatial index reference and viewport for live discoveries.
 const currentRoadSpatialRef=useRef<RoadSpatialIndex|null>(null);
 const currentRoadBoundsRef=useRef<{west:number;east:number;south:number;north:number}|null>(null);
 const lastPurpleSourceUpdate=useRef(0);
 const purpleRenderStats=useRef({updates:0,slow:0,maxMs:0,lastReport:0});
 const purpleRefreshTimer=useRef<number|null>(null);
 const purpleRevision=useRef(0);
 const flushedPurpleRevision=useRef(-1);
 const viewportSourceSignature=useRef('');
 const viewportGraphRef=useRef<typeof graph>(null);
 const purpleSourceId='explored-road-network-source';
 const redSourceId='active-road-network';
 const syncUndiscoveredSource=()=>{
  const instance=map.current;
  if(!instance)return;
  const source=instance.getSource(redSourceId) as maplibregl.GeoJSONSource|undefined;
  if(!source)return;
  if(redSentSource.current!==source){redSentSource.current=source;redSentFeatures.current=new Map();}
  // Read the latest discovery IDs every time; an explorer can finish a road while a viewport scan is running.
  const current=undiscoveredRoads(visibleBaseRoads.current,currentExploredRoads.current);
  const previous=redSentFeatures.current;
  const diff=diffVisibleRoads(previous,current);
  if(!diff.add.length&&!diff.remove.length)return;
  try{
   if(typeof source.updateData!=='function'||diff.add.length+diff.remove.length>Math.max(3000,previous.size*.85))
    source.setData({type:'FeatureCollection',features:[...current.values()]});
   else source.updateData(diff);
   redSentFeatures.current=current;
  }catch(error){
   diagnostic('map:undiscovered-source-error',String(error));
   try{source.setData({type:'FeatureCollection',features:[...current.values()]});redSentFeatures.current=current;}
   catch(recoveryError){diagnostic('map:undiscovered-recovery-error',String(recoveryError));redSentSource.current=null;redSentFeatures.current.clear();}
  }
 };
 const syncPurpleSource=()=>{
  const instance=map.current;
  if(!instance)return;
  // An existing GeoJSON source can accept discoveries while its tiles are processing.
  const source=instance.getSource(purpleSourceId) as maplibregl.GeoJSONSource|undefined;
  if(!source)return;
  // A style reload replaces its GeoJSON source even when its name is unchanged.
  if(purpleSentSource.current!==source){
   purpleSentSource.current=source;
   purpleSentFeatures.current=new Map();
  }
  const current=visibleExploredFeatures.current;
  const previous=purpleSentFeatures.current;
  const diff=diffVisibleRoads(previous,current);
  const additions=diff.add.length,removals=diff.remove.length;
  if(!additions&&!removals){
   flushedPurpleRevision.current=purpleRevision.current;
   return;
  }
  const started=performance.now();
  const fullReplace=(additions+removals)>Math.max(6000,previous.size*0.85);
  // updateData is asynchronous and coalesces pending edits in MapLibre.
  // Both initial and fallback setData calls carry stable GeoJSON feature IDs.
  try{
   if(fullReplace||typeof source.updateData!=='function'){
    source.setData({type:'FeatureCollection',features:[...current.values()]});
   }else{
    source.updateData(diff);
   }
   purpleSentFeatures.current=new Map(current);
   flushedPurpleRevision.current=purpleRevision.current;
  }catch(error){
   diagnostic('map:purple-diff-error',String(error));
   // MapLibre GeoJSONSource methods return the source itself (not a Promise).
   // A failed incremental update needs an explicit full-source recovery.
   try{
    source.setData({type:'FeatureCollection',
     features:[...visibleExploredFeatures.current.values()]});
    purpleSentFeatures.current=new Map(visibleExploredFeatures.current);
    flushedPurpleRevision.current=purpleRevision.current;
   }catch(recoveryError){
    diagnostic('map:purple-recovery-error',String(recoveryError));
    // Keep the revision pending so the next update can try again.
    purpleSentFeatures.current=new Map();
    flushedPurpleRevision.current=-1;
    return;
   }
  }
  if(performanceMonitorEnabled())recordActivity('map:purple-source',performance.now()-started);
  lastPurpleSourceUpdate.current=started;
  const stats=purpleRenderStats.current,duration=performance.now()-started;
  if(performanceMonitorEnabled()){
   incrementPerformance('sourceUpdates');
   recordPerformance({sourceMs:duration,visibleExplored:current.size});
  }
  stats.updates++;if(duration>12)stats.slow++;
  stats.maxMs=Math.max(stats.maxMs,duration);
  diagnostic('map:purple-diff',`add=${additions} remove=${removals} visible=${current.size} mode=${fullReplace?'full':'incremental'}`);
  if(started-stats.lastReport>30000){
   if(stats.slow)console.warn('[TravelEmpire] Purple-road source updates',{
    updates:stats.updates,slow:stats.slow,maxMs:Math.round(stats.maxMs),visible:current.size});
   stats.updates=0;stats.slow=0;stats.maxMs=0;stats.lastReport=started;
  }
  setRoadStatus(`${current.size.toLocaleString()} visible discovered roads`);
 };
 const refreshPurpleRoads=()=>{
  if(flushedPurpleRevision.current!==purpleRevision.current||
   purpleSentSource.current!==map.current?.getSource(purpleSourceId))syncPurpleSource();
  // Keep the red layer in step with blue additions and removals, without rescanning the graph.
  syncUndiscoveredSource();
 };
 useEffect(()=>{
  const previous=currentExploredRoads.current;
  const next=new Set(exploredEdgeIds);
  currentExploredRoads.current=next;
  const additions=addedRoadIds(previous,next);
  let addedCount=0;
  // Incremental discovery: index visible geometry once per viewport update,
  // then add only changed IDs instead of rebuilding the whole road graph.
  const visible=visibleRoadIndex.current;
  let changed=false;
  // New graph geometry is handled by the viewport scan. Avoid probing
  // the spatial index for millions of already-known off-screen roads.
  for(const id of additions){
   addedCount++;
   if(visibleExploredFeatures.current.has(id))continue;
   let feature=visible.get(id);
   if(!feature){
    const road=currentRoadSpatialRef.current?.byId.get(id);
    const bounds=currentRoadBoundsRef.current;
    if(road&&bounds&&
     Math.max(road.a[0],road.b[0])>=bounds.west&&
     Math.min(road.a[0],road.b[0])<=bounds.east&&
     Math.max(road.a[1],road.b[1])>=bounds.south&&
     Math.min(road.a[1],road.b[1])<=bounds.north){
     feature=withRoadFeatureId({type:'Feature',properties:{roadId:id,fromNode:road.aNode,toNode:road.bNode,forward:road.forward,reverse:road.reverse,tunnel:road.tunnel===true,
      bridge:road.bridge===true,layer:road.layer??0,level:road.level??null},
      geometry:{type:'LineString',coordinates:[road.a,road.b]}});
     visible.set(id,feature);
    }
   }
   if(feature){visibleExploredFeatures.current.set(id,feature);changed=true;}
  }
  if(addedCount&&performanceMonitorEnabled())incrementPerformance('explorationDelta',addedCount);
  for(const id of visibleExploredFeatures.current.keys()){
   if(next.has(id))continue;
   if(visibleExploredFeatures.current.delete(id))changed=true;
  }
  if(!changed)return;
  purpleRevision.current++;
  if(showTrafficOverlayRef.current)setTrafficRoadRevision(v=>v+1);
  // Coalesce continuous discoveries without indefinitely postponing source updates.
  if(purpleRefreshTimer.current===null){
   const delay=Math.max(0,150-(performance.now()-lastPurpleSourceUpdate.current));
   purpleRefreshTimer.current=window.setTimeout(()=>{purpleRefreshTimer.current=null;refreshPurpleRoads();},delay);
  }
 },[exploredEdgeIds,ready,graph]);
 // Rebuild visible geometry only when the viewport, graph or map style changes.
 useEffect(()=>{
  const instance=map.current;
  if(!instance)return;
  let cancelled=false;
  let scanRevision=0;
  let scanComplete=true;
  let scanTimer:ReturnType<typeof setTimeout>|undefined;
  const sourceId='active-road-network';
  const purpleSourceId='explored-road-network-source';
  const exploredLayerId='explored-road-network';
  const tunnelLayerId='underground-road-network';
  const exploredTunnelLayerId='explored-underground-road-network';
  const elevatedLayerId='elevated-road-network';
  const parkedSourceId='static-parked-cars';
  const parkedLayerId='static-parked-cars-layer';
  const remove=()=>{
   removeRoadLevelsDebug(instance);
   if(instance.getLayer(parkedLayerId))instance.removeLayer(parkedLayerId);
   if(instance.getSource(parkedSourceId))instance.removeSource(parkedSourceId);
   if(instance.getLayer(exploredTunnelLayerId))instance.removeLayer(exploredTunnelLayerId);
   if(instance.getLayer(elevatedLayerId))instance.removeLayer(elevatedLayerId);
   if(instance.getLayer(tunnelLayerId))instance.removeLayer(tunnelLayerId);
   if(instance.getLayer(exploredLayerId))instance.removeLayer(exploredLayerId);
   if(instance.getLayer(sourceId))instance.removeLayer(sourceId);
   if(instance.getSource(purpleSourceId))instance.removeSource(purpleSourceId);
   purpleSentSource.current=null;purpleSentFeatures.current.clear();flushedPurpleRevision.current=-1;
   if(instance.getSource(sourceId))instance.removeSource(sourceId);
   redSentSource.current=null;redSentFeatures.current.clear();visibleBaseRoads.current.clear();visibleExploredFeatures.current.clear();
   visibleRoadIndex.current.clear();currentRoadSpatialRef.current=null;currentRoadBoundsRef.current=null;visibleTunnelIds.current.clear();viewportSourceSignature.current='';
  };
  const update=()=>{
   if(cancelled||!instance.isStyleLoaded())return;
   if(!graph){remove();setRoadStatus('Waiting for geographic road tiles');return;}
   const bounds=instance.getBounds();
   const west=bounds.getWest(),east=bounds.getEast(),south=bounds.getSouth(),north=bounds.getNorth();
   // Only loaded real roads are coloured. Street-level moves request missing bounded regions.
   // Ignore duplicate moveend notifications when neither bounds nor sources changed.
   // Source existence is checked to support map-style reloads.
   const signature=[west,east,south,north].map(v=>v.toFixed(5)).join(':')+'|zoom='+instance.getZoom().toFixed(2)+'|'+roadGraphVersion+'|levels='+showRoadLevelsDebug+'|red='+showUndiscoveredRoads;
   if(signature===viewportSourceSignature.current&&viewportGraphRef.current===graph&&instance.getSource(purpleSourceId)&&instance.getSource(sourceId)){
    if(scanComplete)refreshPurpleRoads();
    return;
   }
   if(instance.getZoom()>=13)viewportCallbackRef.current?.({west,east,south,north});
   // Duplicate moveend/zoomend events must not cancel the active scan.
   if(scanTimer!==undefined)clearTimeout(scanTimer);
   ++scanRevision;
   const graphChanged=viewportGraphRef.current!==graph;
   viewportSourceSignature.current=signature;
   viewportGraphRef.current=graph;
   const geometryStarted=performance.now();
   diagnostic('map:scan-start',`nodes=${graph.nodeKeys.length} graphChanged=${graphChanged} zoom=${instance.getZoom().toFixed(1)} explored=${currentExploredRoads.current.size}`);
   const exploredFeatures:RoadFeature[]=[];
   const baseRoads=new Map<string,RoadFeature>();
   const baseLimit=visibleUndiscoveredRoadLimit(instance.getZoom(),/iPhone|iPad|iPod/i.test(navigator.userAgent),showUndiscoveredRoads);
   scanComplete=false;
   const parkingRoads:ParkingRoad[]=[];
   const scannedTunnels=new Set<string>();
   const debugRoads:IndexedRoad[]=[];
   const showParkedCars=instance.getZoom()>=16.8;
   const seen=new Set<string>();
   // Cap ordinary geometry while always scanning all visible discoveries.
   const scanId=++scanRevision;
   const spatial=indexRoadGraph(graph,roadGraphVersion);
   currentRoadSpatialRef.current=spatial;
   currentRoadBoundsRef.current={west,east,south,north};
   const candidates=viewportRoadCandidates(spatial,west,east,south,north);
   const iterator=candidates[Symbol.iterator]();
   let examined=0;
   const scan=()=>{
    if(cancelled||scanId!==scanRevision)return;
    const sliceStart=performance.now();
    let done=false;
    while(performance.now()-sliceStart<1.5){
     const next=iterator.next();
     if(next.done){done=true;break;}
     const road=next.value;
     examined++;
     const {a,b,id}=road;
     const explored=currentExploredRoads.current.has(id);
     if(seen.has(id))continue;
     if(Math.max(a[0],b[0])<west||Math.min(a[0],b[0])>east||Math.min(a[1],b[1])>north||Math.max(a[1],b[1])<south)continue;
     seen.add(id);
     if(road.tunnel===true)scannedTunnels.add(id);
     if(showRoadLevelsDebug&&debugRoads.length<6000)debugRoads.push(road);
     if(showParkedCars&&road.highway==='service'&&parkingRoads.length<2500)
      parkingRoads.push(road);
     const addBase=baseRoads.size<baseLimit;
     if(!explored&&!addBase)continue;
     const feature:RoadFeature=withRoadFeatureId({type:'Feature',properties:{roadId:id,fromNode:road.aNode,toNode:road.bNode,forward:road.forward,reverse:road.reverse,tunnel:road.tunnel===true,bridge:road.bridge===true,layer:road.layer??0,level:road.level??null},geometry:{type:'LineString',coordinates:[a,b]}});
     if(addBase)baseRoads.set(id,feature);
     if(explored)exploredFeatures.push(feature);
    }
    if(!done){scanTimer=window.setTimeout(scan,0);return;}
    startupTrace('Visible road scan complete','nodes='+examined+' purple='+exploredFeatures.length+' elapsed='+Math.round(performance.now()-geometryStarted)+'ms');
    finishScan();
   };
   const finishScan=()=>{
    if(cancelled||scanId!==scanRevision)return;
   // Reconcile discovery against the latest state, not the snapshot captured at scan start.
   // Otherwise newly explored roads can vanish when an older asynchronous scan finishes.
   const index=new Map(baseRoads);
   for(const feature of exploredFeatures)index.set(String(feature.properties?.roadId??''),feature);
   const latestExplored=currentExploredRoads.current;
   const purpleById=new Map<string,RoadFeature>();
   // The saved discovery IDs, not the ordinary viewport scan, determine
   // which segments belong in the purple overlay.
   let recoveredPurple=0;
   for(const id of intersectRoadIds(seen,latestExplored)){
    let feature=index.get(id);
    if(!feature){
     const road=spatial.byId.get(id);
     if(road&&!(Math.max(road.a[0],road.b[0])<west||Math.min(road.a[0],road.b[0])>east||
      Math.min(road.a[1],road.b[1])>north||Math.max(road.a[1],road.b[1])<south)){
      feature=withRoadFeatureId({type:'Feature',properties:{roadId:id,fromNode:road.aNode,toNode:road.bNode,forward:road.forward,reverse:road.reverse,tunnel:road.tunnel===true,bridge:road.bridge===true,layer:road.layer??0,level:road.level??null},geometry:{type:'LineString',coordinates:[road.a,road.b]}});
      index.set(id,feature);
      recoveredPurple++;
     }
    }
    if(feature)purpleById.set(id,feature);
   }
   if(recoveredPurple)diagnostic('map:purple-recovered',`segments=${recoveredPurple} visible=${purpleById.size}`);
   // Preserve known on-screen geometry while graph tiles are being republished.
   // Do not preserve geometry outside the current viewport or roads no longer explored.
   for(const [id,feature] of visibleExploredFeatures.current){
    if(purpleById.has(id)||!latestExplored.has(id))continue;
    const coordinates=(feature.geometry as GeoJSON.LineString).coordinates;
    if(coordinates.some(p=>p[0]>=west&&p[0]<=east&&p[1]>=south&&p[1]<=north)){
     purpleById.set(id,feature);
     index.set(id,feature);
    }
   }
   visibleTunnelIds.current=scannedTunnels;
   if(showRoadLevelsDebug){
    const stats=syncRoadLevelsDebug(instance,debugRoads,graph);
    setRoadLevelsStats(`${stats.roads.toLocaleString()} loaded roads · ${stats.tunnels} tunnels · ${stats.bridges} bridges · ${stats.oneWays} one-way · ${stats.transitions} level transitions · ${stats.noExit} no-exit nodes`);
    diagnostic('map:road-levels',`roads=${stats.roads} tunnels=${stats.tunnels} bridges=${stats.bridges} oneWays=${stats.oneWays} transitions=${stats.transitions} noExit=${stats.noExit}`);
   }else removeRoadLevelsDebug(instance);
   visibleRoadIndex.current=index;
   visibleBaseRoads.current=baseRoads;
   visibleExploredFeatures.current=purpleById;
   // Build a new empty updateable source only on first use or style reload.
   // Existing sources receive only added/removed/changed visible features.
   if(!instance.getSource(sourceId))instance.addSource(sourceId,{
    type:'geojson',data:{type:'FeatureCollection',features:[]}});
   if(!instance.getSource(purpleSourceId))instance.addSource(purpleSourceId,{
    type:'geojson',data:{type:'FeatureCollection',features:[]}});
   syncPurpleSource();
   syncUndiscoveredSource();
   // Original muted red roads and royal blue discoveries are separate sources.
   if(!instance.getLayer(sourceId))instance.addLayer({id:sourceId,type:'line',source:sourceId,minzoom:9,
    filter:['!=',['get','tunnel'],true],layout:{'line-cap':'round','line-join':'round'},
    paint:{'line-color':ROAD_DISCOVERY_COLORS.undiscovered,'line-width':['interpolate',['linear'],['zoom'],9,0.65,13,1.3,17,2.1],'line-opacity':0.72}});
   if(!instance.getLayer(tunnelLayerId))instance.addLayer({id:tunnelLayerId,type:'line',source:sourceId,minzoom:9,
    filter:['==',['get','tunnel'],true],layout:{'line-cap':'round','line-join':'round'},
    paint:{'line-color':ROAD_DISCOVERY_COLORS.undiscovered,'line-dasharray':[2,3],
     'line-width':['interpolate',['linear'],['zoom'],10,0.9,17,2.2],'line-opacity':0.62}});
   startupTrace('Visible road sources ready','purple='+purpleById.size+' elapsed='+Math.round(performance.now()-geometryStarted)+'ms');
   if(!instance.getLayer(exploredLayerId))instance.addLayer({id:exploredLayerId,type:'line',source:purpleSourceId,layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':ROAD_DISCOVERY_COLORS.discovered,'line-width':['interpolate',['linear'],['zoom'],8,0.95,13,1.75,17,2.75],'line-opacity':1}});
   // Ground and elevated roads remain solid; tunnels are drawn dashed.
   // OSM 'layer' is relative stacking, not an underground flag on its own.
   if(instance.getLayer(exploredLayerId))instance.setFilter(exploredLayerId,['!=',['get','tunnel'],true]);
   if(!instance.getLayer(exploredTunnelLayerId))instance.addLayer({
    id:exploredTunnelLayerId,type:'line',source:purpleSourceId,
    filter:['==',['get','tunnel'],true],
    layout:{'line-cap':'round','line-join':'round'},
    paint:{'line-color':ROAD_DISCOVERY_COLORS.discovered,'line-dasharray':[2,2],
     'line-width':['interpolate',['linear'],['zoom'],10,1.4,17,3.2],
     'line-opacity':0.95}
   });
   if(!instance.getLayer(elevatedLayerId))instance.addLayer({
    id:elevatedLayerId,type:'line',source:purpleSourceId,
    filter:['all',['!=',['get','tunnel'],true],['==',['get','bridge'],true]],
    layout:{'line-cap':'round','line-join':'round'},
    paint:{'line-color':ROAD_DISCOVERY_COLORS.discovered,
     'line-width':['interpolate',['linear'],['zoom'],10,1.5,17,4.2],
     'line-opacity':0.85}
   });
   // Draw bridges and tunnel traces above the flat roads, but preserve
   // vehicle markers as independent overlays.
   if(instance.getLayer(sourceId))instance.moveLayer(sourceId);
   if(instance.getLayer(tunnelLayerId))instance.moveLayer(tunnelLayerId);
   if(instance.getLayer(elevatedLayerId))instance.moveLayer(elevatedLayerId);
   if(instance.getLayer(exploredTunnelLayerId))instance.moveLayer(exploredTunnelLayerId);
   // Style changes and other overlays can insert layers above discovered roads.
   // Always keep the purple network above the red road network and basemap.
   // This changes rendering only; vehicle simulation and discovery stay intact.
   if(instance.getLayer(exploredLayerId))instance.moveLayer(exploredLayerId);
   if(showTrafficOverlayRef.current)setTrafficRoadRevision(v=>v+1);
   // Diagnostics belong above the normal blue exploration network so their
   // colour-coded geometry can be inspected without changing discovery.
   if(showRoadLevelsDebug)for(const id of ROAD_LEVEL_DEBUG_LAYER_IDS)
    if(instance.getLayer(id))instance.moveLayer(id);
   // Decorative cars appear only in dense parallel service aisles at close zoom.
   // Reuse GPU symbols: no DOM markers, simulation ticks, timers or saved state.
   const parked=showParkedCars?buildParkedCars(parkingRoads,
    /iPhone|iPad|iPod/i.test(navigator.userAgent)?260:520):[];
   const carsData:GeoJSON.FeatureCollection={type:'FeatureCollection',
    features:parked.map(car=>({type:'Feature' as const,
     properties:{sprite:car.sprite,bearing:car.bearing},
     geometry:{type:'Point' as const,coordinates:car.position}}))};
   const carSource=instance.getSource(parkedSourceId) as maplibregl.GeoJSONSource|undefined;
   if(carSource)carSource.setData(carsData);
   else instance.addSource(parkedSourceId,{type:'geojson',data:carsData});
   for(const sprite of parkedCarSprites()){
    if(!instance.hasImage(sprite.name))
     instance.addImage(sprite.name,{width:sprite.width,height:sprite.height,data:sprite.data});
   }
   if(!instance.getLayer(parkedLayerId))instance.addLayer({
    id:parkedLayerId,type:'symbol',source:parkedSourceId,minzoom:16.8,
    layout:{'icon-image':['get','sprite'],'icon-rotate':['get','bearing'],
     'icon-rotation-alignment':'map','icon-pitch-alignment':'map',
     'icon-allow-overlap':true,'icon-ignore-placement':true,
     'icon-size':['interpolate',['linear'],['zoom'],16.8,0.34,17.5,0.56,18,0.72,19,0.95]},
    paint:{'icon-opacity':0.93}
   });
   diagnostic('map:parked-cars',`cars=${parked.length} candidateAisles=${parkingRoads.length} zoom=${instance.getZoom().toFixed(1)}`);
   setRoadStatus(`${purpleById.size.toLocaleString()} visible discovered roads · ${graph.nodeKeys.length.toLocaleString()} loaded road nodes`);
   scanComplete=true;
   instance.triggerRepaint();
   };
   scanTimer=window.setTimeout(scan,0);
  };
  refreshRoadLines.current=update;
  instance.on('moveend',update);
  instance.on('zoomend',update);
  instance.on('style.load',update);
  // A style/road update deferred while MapLibre was busy is reconciled on idle.
  instance.on('idle',update);
  if(instance.isStyleLoaded())update();
  return()=>{cancelled=true;++scanRevision;if(!scanComplete)viewportSourceSignature.current='';if(scanTimer!==undefined)clearTimeout(scanTimer);if(refreshRoadLines.current===update)refreshRoadLines.current=null;instance.off('moveend',update);instance.off('zoomend',update);instance.off('style.load',update);instance.off('idle',update);};
 },[graph,roadGraphVersion,ready,basemap,showRoadLevelsDebug,showUndiscoveredRoads]);

 // Ferries are vessels, not roads. Show an actual boat for every ticketed
 // crossing, even when the player has not bought that route (public ferry).
 // Hide the passenger's individual car marker while aboard.
 const passengerFerryRoutes=[...new Set(taxis
  .map(t=>t.ferryTrip?.routeId).filter((id):id is string=>!!id))].sort().join('|');
 useEffect(()=>{
  if(!ready||!ferryNetwork||!map.current)return;
  const active=new Set<string>([...purchasedFerryRouteIds,
   ...passengerFerryRoutes.split('|').filter(Boolean)]);
  return startAutomaticFerryMarkers(map.current,ferryNetwork,active,
   headquarters?[headquarters.lng,headquarters.lat]:undefined,()=>{},companyId,
   positions=>{ferryPositionsRef.current=positions;},
   ()=>{const clock=gameClockNowRef.current;return clock?clock.epochMs+Math.max(0,Date.now()-clock.lastRealMs)*GAME_TIME_SCALE:Date.now();},
   ()=>{
    const starts={...ferryServiceStartsRef.current};
    for(const vehicle of taxiStateRef.current){
     const trip=vehicle.ferryTrip;
     if(trip&&!Number.isFinite(starts[trip.routeId]))
      starts[trip.routeId]=trip.serviceStartGameMs??PUBLIC_PASSENGER_FERRY_EPOCH_MS;
    }
    return starts;
   });
 },[ready,ferryNetwork,companyId,purchasedFerryRouteIds.join('|'),passengerFerryRoutes,headquarters?.lng,headquarters?.lat]);

 // Off-screen pointers: bounded, clustered and refreshed at most once per second.
 // This never participates in vehicle animation or road graph updates.
 useEffect(()=>{
  const instance=map.current,layer=offscreenLayer.current;
  if(!ready||!instance||!layer)return;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const render=()=>{
   if(document.hidden||!instance.getCanvas().isConnected)return;
   const width=instance.getContainer().clientWidth,height=instance.getContainer().clientHeight;
   if(width<100||height<100)return;
   const center={x:width/2,y:height/2};
   const candidates:Array<{id:string;lng:number;lat:number;type:string;label:string;limit:number}>=[];
   for(const t of taxiStateRef.current)if(t.ferryTrip?.stage!=='sailing')candidates.push({id:'v:'+t.id,lng:t.position[0],lat:t.position[1],type:t.kind==='explorer'?(t.explorerRole==='motorway'?'motorway-explorer':t.explorerRole==='trunk'?'trunk-explorer':t.explorerRole==='primary'?'primary-explorer':t.explorerRole==='secondary'?'secondary-explorer':t.explorerRole==='tertiary'?'tertiary-explorer':t.explorerRole==='residential'?'residential-explorer':t.explorerRole==='rural'?'rural-explorer':t.explorerRole==='service'?'service-explorer':t.explorerRole==='completion'?'completion-explorer':t.explorerRole==='highway'?'highway-explorer':t.explorerRole==='urban'?'urban-explorer':t.explorerRole==='poi'?'poi-explorer':'explorer'):t.kind==='recovery'?'recovery':'taxi',label:t.name,limit:150000});
   if(headquarters)candidates.push({id:'hq',lng:headquarters.lng,lat:headquarters.lat,type:'depot',label:'Headquarters',limit:150000});
   for(const d of depots)candidates.push({id:'d:'+d.id,lng:d.lng,lat:d.lat,type:'depot',label:d.name,limit:150000});
   for(const f of ferryPositionsRef.current)candidates.push({id:'f:'+f.id,lng:f.point[0],lat:f.point[1],type:'ferry',label:'Ferry '+f.id,limit:250000});
   const grouped=new Map<string,{x:number;y:number;angle:number;type:string;count:number;lng:number;lat:number;label:string;distance:number}>();
   const mapCenter=instance.getCenter();
   for(const item of candidates){
    const point=instance.project([item.lng,item.lat]);
    if(!Number.isFinite(point.x)||!Number.isFinite(point.y))continue;
    if(point.x>=16&&point.x<=width-16&&point.y>=16&&point.y<=height-16)continue;
    const latKm=(item.lat-mapCenter.lat)*111320;
    const lngKm=(item.lng-mapCenter.lng)*111320*Math.cos(mapCenter.lat*Math.PI/180);
    const distance=Math.hypot(latKm,lngKm);
    if(distance>item.limit)continue;
    const dx=point.x-center.x,dy=point.y-center.y;
    const ratio=Math.min((width/2-28)/Math.max(1,Math.abs(dx)),(height/2-32)/Math.max(1,Math.abs(dy)));
    const x=center.x+dx*ratio,y=center.y+dy*ratio;
    const key=item.type+':'+Math.round(x/52)+':'+Math.round(y/52);
    const prior=grouped.get(key);
    if(prior){prior.count++;if(distance<prior.distance){prior.lng=item.lng;prior.lat=item.lat;prior.label=item.label;prior.distance=distance;}continue;}
    grouped.set(key,{x,y,angle:Math.atan2(dy,dx)*180/Math.PI,type:item.type,count:1,lng:item.lng,lat:item.lat,label:item.label,distance});
   }
   const selected=[...grouped.values()].sort((a,b)=>a.distance-b.distance).slice(0,10);
   const fragment=document.createDocumentFragment();
   for(const item of selected){
    const button=document.createElement('button');button.type='button';button.className='te-offscreen-pointer te-offscreen-'+item.type;
    button.style.left=item.x+'px';button.style.top=item.y+'px';
    button.title=item.label+(item.count>1?' +'+(item.count-1)+' nearby':'');
    button.setAttribute('aria-label','Locate '+button.title);
    const arrow=document.createElement('span');arrow.className='te-offscreen-arrow';arrow.textContent='➤';arrow.style.transform='rotate('+item.angle+'deg)';
    button.append(arrow);
    button.addEventListener('click',()=>instance.flyTo({center:[item.lng,item.lat],zoom:Math.max(instance.getZoom(),13),essential:true}));
    fragment.append(button);
   }
   layer.replaceChildren(fragment);
  };
  const schedule=()=>{if(timer!==undefined)clearTimeout(timer);timer=setTimeout(render,90);};
  instance.on('moveend',schedule);instance.on('zoomend',schedule);instance.on('resize',schedule);
  const interval=window.setInterval(render,1000);
  render();
  return()=>{instance.off('moveend',schedule);instance.off('zoomend',schedule);instance.off('resize',schedule);clearInterval(interval);if(timer!==undefined)clearTimeout(timer);layer.replaceChildren();};
 },[ready,headquarters?.lng,headquarters?.lat,JSON.stringify(depots)]);

 // Repaint only when the game enters a different lighting phase. Never call
 // setStyle for the clock: that would discard exploration/ferry layers and stutter taxis.
 const phase=gameClock?mapDayPhase(gameHour(gameClock)):'day';
 useEffect(()=>{
   const instance=map.current;
   if(!instance||!ready||basemap!=='standard')return;
   const apply=()=>{if(instance.isStyleLoaded())applyTravelEmpireStyle(instance,phase,true);};
   instance.on('style.load',apply);
   apply();
   return()=>{instance.off('style.load',apply);};
 },[ready,basemap,phase]);
 const visibleCenter=map.current?.getCenter();
 const trafficCentre:[number,number]=visibleCenter?[visibleCenter.lng,visibleCenter.lat]:
  headquarters?[headquarters.lng,headquarters.lat]:[23.7275,37.9838];
 const trafficGameAt=gameClock?.epochMs??Date.now();
 const trafficGameBucket=Math.floor(trafficGameAt/900000);
 const trafficLegendBands:RoadTrafficBand[]=['clear','moderate','heavy','severe'];
 const selectBasemap=(mode:Basemap)=>{if(mode===basemap){setSelectorOpen(false);return;}const style=styleFor(mode);if(!style||!map.current)return;setError(null);map.current.setStyle(style);setBasemap(mode);setSelectorOpen(false);};
 return <div className="map-container">
 <div className="map-debug-performance" style={{position:'absolute',bottom:16,left:12,zIndex:25,maxWidth:'min(85vw,280px)',fontSize:12}}>
  <button type="button" onClick={()=>setPerfOpen(v=>!v)} aria-expanded={perfOpen} style={{background:'#152b34',color:'#fff',border:'1px solid #4a6570',borderRadius:10,padding:'7px 11px',cursor:'pointer'}}>{perfOpen?'Hide performance':'Performance'}</button>
  {perfOpen&&perfSnapshot&&<div role="status" style={{background:'#10232deF',color:'#f5f9fb',padding:12,borderRadius:12,marginTop:6,boxShadow:'0 3px 15px #0008',lineHeight:1.8}}>
   <strong>Mobile performance</strong>
   <div>Rolling 60s FPS: {perfSnapshot.fps} · Spikes: {perfSnapshot.frameSpikes}</div>
   <div>Active frames: {perfSnapshot.activeFrames} · Resumes: {perfSnapshot.resumeCount}</div>
   <div>Max frame gap: {perfSnapshot.maxFrameMs.toFixed(1)} ms</div>
   <div>Simulation: {perfSnapshot.simulationMs.toFixed(1)} ms · Vehicles: {perfSnapshot.vehicles}</div>
   <div>Tick avg/max: {perfSnapshot.simulationAvgMs.toFixed(1)} / {perfSnapshot.simulationMaxMs.toFixed(1)} ms</div>
   <div>Movement/accounting: {perfSnapshot.simulationMovementMs.toFixed(1)} / {perfSnapshot.simulationAccountingMs.toFixed(1)} ms</div>
   <div>Slowest: {perfSnapshot.slowestVehicle} · {perfSnapshot.slowestVehicleMs.toFixed(1)} ms</div>
   <div>Routing preparation: {perfSnapshot.routingMs.toFixed(1)} ms</div>
   <div>Integrator: {perfSnapshot.integratorMs.toFixed(1)} ms · Discovery: {perfSnapshot.discoveryMs.toFixed(1)} ms</div>
   <div>Other vehicle work: {perfSnapshot.otherVehicleMs.toFixed(1)} ms</div>
   <div>Last spike near: {perfSnapshot.lastSpikeCause}</div>
   <div>Long tasks: {perfSnapshot.longTasks} · Max: {perfSnapshot.longestTaskMs.toFixed(0)} ms</div>
   <div>Map render gaps: {perfSnapshot.mapRenderCount} · Latest: {perfSnapshot.mapRenderMs.toFixed(0)} ms</div>
   <div>Last save: {perfSnapshot.saveKind} · {perfSnapshot.saveMs.toFixed(1)} ms</div>
   <div>Save prep / async: {perfSnapshot.savePrepareMs.toFixed(1)} / {perfSnapshot.saveAwaitMs.toFixed(1)} ms</div>
   <div>IDB merge prep: {perfSnapshot.saveSerializationMs.toFixed(1)} ms</div>
   <div>Explored roads: {perfSnapshot.exploredRoads.toLocaleString()} · New: {perfSnapshot.explorationDelta}</div>
   <div>Purple source: {perfSnapshot.sourceMs.toFixed(1)} ms · Updates: {perfSnapshot.sourceUpdates}</div>
   <div>Visible purple roads: {perfSnapshot.visibleExplored}</div>
  </div>}
 </div><div className="map-canvas" ref={container} role="application" aria-label="Interactive world street map"/><WorldEventsController companyId={companyId} gameClock={gameClock} graph={graph} roads={()=>visibleExploredFeatures.current} discovered={()=>currentExploredRoads.current} center={()=>{const c=map.current?.getCenter();return c?[c.lng,c.lat]:headquarters?[headquarters.lng,headquarters.lat]:[23.7275,37.9838]}} onStatus={setWorldStatus} onTrafficChange={incidents=>{setTrafficIncidents(incidents);setTrafficIncidentRevision(v=>v+1);onTrafficIncidentsChange?.(incidents);}}/><TrafficMapLayer map={ready?map.current:null} enabled={showTrafficOverlay} graph={graph} visibleRoads={()=>visibleExploredFeatures.current} roadRevision={trafficRoadRevision} gameBucket={trafficGameBucket} gameTime={trafficGameAt} incidentRevision={trafficIncidentRevision} showRoadLevelsDebug={showRoadLevelsDebug}/><ConstructionFreightLayer map={ready?map.current:null} shipments={constructionFreight} gameClock={gameClock}/><GeneratedSupplierLayer map={ready?map.current:null} suppliers={collectorSuppliers} enabled={showSuppliers} now={gameClock?.epochMs??0}/><ResourceCollectorLayer map={ready?map.current:null} vehicles={collectorFleet} gameClock={gameClock}/>{trackedCargo&&ready&&<div className="te-cargo-follow" role="status" style={{position:'absolute',right:12,top:'calc(76px + env(safe-area-inset-top))',zIndex:41,maxWidth:'min(320px,calc(100vw - 24px))',display:'flex',alignItems:'center',gap:9,padding:'11px 12px',background:'rgba(14,29,47,.94)',border:'1px solid rgba(101,203,211,.5)',borderRadius:12,color:'#f3f9ff',boxShadow:'0 5px 18px #0006'}}><div style={{minWidth:0,flex:1}}><strong style={{display:'block',fontSize:12}}>Tracking construction cargo</strong><span style={{fontSize:11,color:'#bfdaea'}}>{trackedCargoLabel}</span></div><button type="button" onClick={()=>setTrackedCargo(null)} style={{background:'#304258',border:'1px solid #658197',borderRadius:7,color:'#fff',padding:'8px 10px',fontSize:11}}>Stop</button></div>}<MobilityMapLayer map={ready?map.current:null} enabled={showMobilityExploration}
  companyId={companyId} ferryNetwork={ferryNetwork} unlockedHarbourIds={unlockedHarbourIds}/><div className="te-offscreen-layer" ref={offscreenLayer} aria-label="Off-screen map locations"/>{showTrafficOverlay&&!selectorOpen&&<div className="te-traffic-map-key" role="status" aria-label="Traffic colour legend"><strong>Traffic</strong><div className="te-traffic-map-key-row">{trafficLegendBands.map(band=><span key={band} title={ROAD_TRAFFIC_LABELS[band]}><i style={{background:ROAD_TRAFFIC_COLORS[band]}}/><span>{band==='clear'?'Free':band==='moderate'?'Slow':band==='heavy'?'Heavy':'Severe'}</span></span>)}</div></div>}<div className="map-layer-control">{selectorOpen&&<div id="map-layer-options" className="map-layer-options" role="group" aria-label="Map appearance"><button type="button" className={basemap==='standard'?'active':''} aria-pressed={basemap==='standard'} onClick={()=>selectBasemap('standard')}><MapIcon size={17}/> Daylight Atlas · Light Streets</button><button type="button" className={basemap==='satellite'?'active':''} aria-pressed={basemap==='satellite'} onClick={()=>selectBasemap('satellite')} disabled={!key}><Satellite size={17}/> Satellite</button><div className="map-layer-note"><div>{exploredEdgeIds.length.toLocaleString()} roads discovered</div><div>{stationStatus}</div><div>{restStatus}</div><div>Only invested properties and destinations in use are shown; all facilities remain available for routing.</div><div className="te-world-event-summary" aria-label="Living world activity" style={{borderTop:'1px solid #ffffff22',paddingTop:9,marginTop:7,display:'grid',gap:5}}><strong>World activity</strong><div>Weather: {worldStatus?({clear:'Clear',rain:'Rain',storm:'Thunderstorm',wind:'Windy',snow:'Snow / ice'}[worldStatus.weather]):'Loading'}</div><div>Active incidents: {worldStatus?.incidents.length??0}</div><div>Traffic near map centre: <strong>{trafficLevel(40,gameClock?.epochMs??Date.now(),trafficCentre)}</strong></div><div>Regional congestion and incident delays; no civilian vehicles</div>{worldStatus?.incidents.map(incident=><div key={incident.id} style={{padding:'6px 8px',border:'1px solid #ffffff20',borderRadius:8}}><strong>{incident.kind==='medical'?'Medical emergency':incident.kind==='roadworks'?'Roadworks / road closure':'Road collision'}</strong><div>{incident.status==='responding'?'Emergency response en route':incident.status==='on-scene'?'On scene':'Clearing'}{incident.responders.length?' · '+incident.responders.map(r=>r==='police'?'Police':'Ambulance').join(' + '):''}</div></div>)}<small>Events and responders run in the simulation only, without map markers or overlays.</small></div><label className="territory-toggle"><input type="checkbox" checked={showSuppliers} onChange={e=>setShowSuppliers(e.target.checked)}/> Show resource suppliers (zoom in)</label><label className="territory-toggle"><input type="checkbox" checked={showTrafficOverlay} onChange={e=>setShowTrafficOverlay(e.target.checked)}/> <strong>Show live traffic</strong> (simulated)</label>{showTrafficOverlay&&<div className="te-traffic-layer-legend" aria-label="Traffic layer colours">{trafficLegendBands.map(band=><span key={band}><i style={{background:ROAD_TRAFFIC_COLORS[band]}}/>{ROAD_TRAFFIC_LABELS[band]}</span>)}<small>Colours only the visible, discovered roads; updates with game time and incidents. No civilian cars are shown. Zoom in to street level.</small></div>}<label className="territory-toggle"><input type="checkbox" checked={showMobilityExploration} onChange={e=>setShowMobilityExploration(e.target.checked)}/> 🚶 🚴 Show walking &amp; cycling explorers (automatic)</label><label className="territory-toggle"><input type="checkbox" checked={showRoadLevelsDebug} onChange={e=>setShowRoadLevelsDebug(e.target.checked)}/> Road levels &amp; connectivity (diagnostic)</label>{showRoadLevelsDebug&&<div className="te-road-level-legend"><div><span style={{color:'#b660ff'}}>━━</span> Purple dashed: tunnel</div><div><span style={{color:'#ffb249'}}>━━</span> Amber: bridge</div><div><span style={{color:'#e85ad6'}}>┄┄</span> Pink dashed: lower layer</div><div><span style={{color:'#91a1ad'}}>━━</span> Grey: surface</div><div><span style={{color:'#00e0ff'}}>➜</span> Cyan arrows: one-way travel</div><div><span style={{color:'#4dffad'}}>●</span> Green dot: real shared-node level transition</div><div><span style={{color:'#ff465f'}}>●</span> Red dot: no loaded outgoing road</div><div>{roadLevelsStats}</div><div>Shows only loaded OSM graph roads. A crossing is connected only if the same real node ID is shared; a red dot may disappear when adjacent tiles load. Tap a coloured road to inspect its OSM IDs.</div></div>}<label className="territory-toggle"><input type="checkbox" checked={showUndergroundVehicles} onChange={e=>setShowUndergroundVehicles(e.target.checked)}/> Show vehicles inside tunnels (ghosted)</label><div>{roadStatus}</div><label className="territory-toggle"><input type="checkbox" checked={showUndiscoveredRoads} onChange={e=>setShowUndiscoveredRoads(e.target.checked)}/> Show undiscovered roads</label><div><span style={{color:ROAD_DISCOVERY_COLORS.undiscovered}}>━━</span> Red: undiscovered loaded roads <span style={{color:ROAD_DISCOVERY_COLORS.discovered}}>━━</span> Blue: discovered roads.</div><div>{showTrafficOverlay?'Traffic colours indicate congestion on discovered roads. Blue returns when traffic is hidden. ':''}Zoom in to see undiscovered roads. Tunnels are dashed; discovered roads unlock passenger jobs.</div></div></div>}</div>{!styleFor('standard')&&<div className="map-error" role="alert">Set VITE_MAPTILER_KEY in .env.local and restart the server.</div>}{error&&<div className="map-error" role="alert">{error}</div>}{lookingUp&&<div className="map-loading" role="status">Identifying selected location…</div>}{!ready&&styleFor('standard')&&<div className="map-loading" role="status">Loading world map…</div>}</div>;
}
