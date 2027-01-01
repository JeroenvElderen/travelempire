/** Small cached real-world road extracts for explicitly selected headquarters.
 * OSM node and edge IDs match the original geographic import convention. */
import type {RoadSegment} from './roadTiles';
type OSMNode={type:'node';id:number;lat:number;lon:number};
type OSMWay={type:'way';id:number;nodes:number[];tags?:Record<string,string>};
type OSMElement=OSMNode|OSMWay;
const HIGHWAYS=new Set(['motorway','motorway_link','trunk','trunk_link','primary','primary_link','secondary','secondary_link','tertiary','tertiary_link','unclassified','residential','living_street','service','road','track']);
const parents=['access','vehicle','motor_vehicle','motorcar'];
const granted=new Set(['yes','designated','permissive']);
const forbidden=new Set(['no','private']);
const asTag=(value:unknown)=>String(value??'').trim().toLowerCase();
export function parseRoadElements(elements:readonly OSMElement[]):RoadSegment[]{
 const nodes=new Map<number,OSMNode>();
 for(const e of elements)if(e.type==='node'&&Number.isFinite(e.lat)&&Number.isFinite(e.lon))nodes.set(e.id,e);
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
  let speed=parseFloat(t.maxspeed??'');if((t.maxspeed??'').includes('mph'))speed*=1.609344;
  if(!Number.isFinite(speed)||speed<5||speed>160)speed=50;
  for(let i=1;i<e.nodes.length;i++){
   const a=nodes.get(e.nodes[i-1]),b=nodes.get(e.nodes[i]);if(!a||!b||a.id===b.id)continue;
   const id=e.id+':'+a.id+':'+b.id;if(seen.has(id))continue;
   const dx=(b.lon-a.lon)*Math.PI/180*Math.cos((a.lat+b.lat)*Math.PI/360);
   const dy=(b.lat-a.lat)*Math.PI/180;
   const length=Math.round(Math.hypot(dx,dy)*6371000*100)/100;
   if(length<=0)continue;seen.add(id);
   const road:RoadSegment={id,a:a.id,b:b.id,coordinates:[[a.lon,a.lat],[b.lon,b.lat]],length,highway,speed:Math.round(speed),oneway};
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
function xmlElements(content:string):OSMElement[]{
 const doc=new DOMParser().parseFromString(content,'application/xml');
 if(doc.querySelector('parsererror'))throw Error('Invalid OSM road extract');
 const elements:OSMElement[]=[];
 for(const n of Array.from(doc.querySelectorAll('osm > node')))elements.push({type:'node',id:Number(n.getAttribute('id')),lon:Number(n.getAttribute('lon')),lat:Number(n.getAttribute('lat'))});
 for(const w of Array.from(doc.querySelectorAll('osm > way'))){
  const tags=Object.fromEntries(Array.from(w.querySelectorAll('tag')).map(t=>[t.getAttribute('k')??'',t.getAttribute('v')??'']));
  elements.push({type:'way',id:Number(w.getAttribute('id')),nodes:Array.from(w.querySelectorAll('nd')).map(n=>Number(n.getAttribute('ref'))),tags});
 }
 return elements;
}
const localRequests=new Map<string,Promise<RoadSegment[]>>();
async function cachedRegion(key:string):Promise<RoadSegment[]|undefined>{
 try{const c=await caches.open('travelempire-real-regions-v1');const r=await c.match(key);if(!r)return;const value=await r.json();return Array.isArray(value)?value:undefined;}catch{return;}
}
async function rememberRegion(key:string,roads:RoadSegment[]):Promise<void>{
 try{const c=await caches.open('travelempire-real-regions-v1');await c.put(key,new Response(JSON.stringify(roads),{headers:{'Content-Type':'application/json'}}));}catch{/* cache unavailable; use live roads for this session */}
}
async function request(url:string,timeout:number):Promise<Response>{
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeout);
 try{const r=await fetch(url,{signal:controller.signal});if(!r.ok)throw Error('Road service HTTP '+r.status);return r;}
 finally{clearTimeout(timer);}
}
export function localRegionId(point:[number,number]):string{
 const size=.008;return Math.floor(point[0]/size)+'_'+Math.floor(point[1]/size);
}
export function loadLocalRoadRegion(point:[number,number]):Promise<RoadSegment[]>{
 const id=localRegionId(point),existing=localRequests.get(id);if(existing)return existing;
 const task=(async()=>{
  const key=new URL('data/local-road-region/'+id+'.json',window.location.href).href;
  const saved=await cachedRegion(key);if(saved?.length)return saved;
  const [lon,lat]=point;const dlat=.006,dlon=Math.min(.012,.006/Math.max(.4,Math.cos(lat*Math.PI/180)));
  const west=lon-dlon,east=lon+dlon,south=lat-dlat,north=lat+dlat;
  const box=[south,west,north,east].map(n=>n.toFixed(5)).join(',');
  const q='[out:json][timeout:18];way["highway"]('+box+');(._;>;);out body;';
  let roads:RoadSegment[]=[];
  try{const r=await request('https://overpass-api.de/api/interpreter?data='+encodeURIComponent(q),20000);
   const data=await r.json() as {elements?:OSMElement[]};
   if(Array.isArray(data.elements))roads=parseRoadElements(data.elements);
  }catch{/* try only one small standard OSM map request */}
  if(!roads.length){
   const bbox=[west,south,east,north].map(n=>n.toFixed(5)).join(',');
   const r=await request('https://api.openstreetmap.org/api/0.6/map?bbox='+bbox,15000);
   roads=parseRoadElements(xmlElements(await r.text()));
  }
  if(!roads.length)throw Error('No drivable OpenStreetMap roads were found near this headquarters.');
  await rememberRegion(key,roads);return roads;
 })().finally(()=>localRequests.delete(id));localRequests.set(id,task);return task;
}
