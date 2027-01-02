/** Geographic road tiles. No administrative regions are used at runtime. */
import type {RoadTurnRestriction} from './osmTurnRestrictions';
import {localDataRoot,remoteDataRoot} from './worldData';
import {isIOSWebKit} from './roadMemoryPolicy';
import {diagnostic} from '../frontendDiagnostics';
import {ROAD_PACKAGE_CACHE,ROAD_MANIFEST_CACHE,LIVE_ROAD_CACHE,openRoadCache,roadFileName,packageRevisionMatches,taggedPackage,storageStatus} from './roadPackageCache';
export {ROAD_PACKAGE_CACHE} from './roadPackageCache';
const IOS_REDUCED_MEMORY=typeof navigator!=='undefined'&&isIOSWebKit(navigator.userAgent);
export interface RoadSegment {id:string;a:number;b:number;coordinates:[[number,number],[number,number]];length:number;highway:string;speed:number;oneway:number;
 /** Direction-specific posted limits, in OSM way order. */
 speedForward?:number;speedBackward?:number;
 /** Optional OSM vertical metadata; absent on existing v1 tiles. */
 layer?:number;bridge?:boolean;tunnel?:boolean;level?:number;taxiOnly?:boolean;turnRestrictions?:RoadTurnRestriction[];
}
type Manifest={format:string;tileSize:number;tiles:Record<string,{file:string;edges:number;partial?:boolean}>};
let manifestPromise:Promise<Manifest>|undefined;
const cache=new Map<string,RoadSegment[]>();
const pending=new Map<string,Promise<RoadSegment[]>>();
const root=localDataRoot('roads');
const storage=remoteDataRoot('roads');
const localFiles=new Set<string>();
const cachedPackageUrls=new Map<string,string>();
const urlFor=(file:string)=>((localFiles.has(file)?root:storage??root)+'tiles/'+encodeURIComponent(file));
export function tileId(lng:number,lat:number,size=0.1):string{return `${Math.floor(lng/size)}_${Math.floor(lat/size)}`;}
const cacheKey=(manifest:Manifest,id:string,info:{file:string;edges:number})=>`v2:${manifest.format}:${manifest.tileSize}:${id}:${info.file}:${info.edges}`;
function validManifest(value:unknown):value is Manifest{
 if(!value||typeof value!=='object')return false;
 const m=value as Manifest;
 return !!m.tiles&&typeof m.tiles==='object'&&!Array.isArray(m.tiles)&&m.format==='travelempire-road-tiles-v2-levels'&&m.tileSize===.1&&Object.entries(m.tiles).every(([id,entry])=>/^-?\d+_-?\d+$/.test(id)&&!!entry&&typeof entry.file==='string'&&entry.file.length>0&&Number.isFinite(entry.edges)&&entry.edges>=0);
}
export async function readRoadManifest(url:string):Promise<Manifest|undefined>{
 const cache=await openRoadCache(ROAD_MANIFEST_CACHE);
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),8000);
 try{
  // Metadata is small; refresh it so new published tiles are discoverable.
  // Never need to redownload the geometry just to refresh this index.
  if(typeof navigator==='undefined'||navigator.onLine!==false){
   const response=await fetch(url,{signal:controller.signal});
   if(response.ok){
    const value:unknown=await response.json();
    if(validManifest(value)){
     try{await cache?.put(url,new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}}));}catch{/* quota */}
     return value;
    }
   }
  }
 }catch{/* offline or optional static archive */}finally{clearTimeout(timeout);}
 try{const saved=await cache?.match(url);if(saved){const value:unknown=await saved.json();if(validManifest(value))return value;}}catch{/* unavailable */}
}
export async function roadTileManifest():Promise<Manifest>{
 manifestPromise??=(async()=>{
  const empty:Manifest={format:'travelempire-road-tiles-v2-levels',tileSize:0.1,tiles:{}};
  const local=await readRoadManifest(root+'local-tiles-manifest.json')??empty;
  for(const info of Object.values(local.tiles))localFiles.add(info.file);
  const legacy=await readRoadManifest(root+'tiles-manifest.json')??empty;
  try{
   const store=await caches.open(ROAD_PACKAGE_CACHE);
   for(const request of await store.keys()){
    const file=roadFileName(request.url);
    if(file)cachedPackageUrls.set(file,request.url);
   }
  }catch{/* no cached compressed data */}
  let keys=new Set<IDBValidKey>();
  if(!IOS_REDUCED_MEMORY)try{
   const db=await tileDB();
   keys=await new Promise<Set<IDBValidKey>>((resolve,reject)=>{
    const request=db.transaction(STORE,'readonly').objectStore(STORE).getAllKeys();
    request.onsuccess=()=>resolve(new Set(request.result));request.onerror=()=>reject(request.error);
   });
  }catch{/* no parsed cache */}
  const retained:Manifest['tiles']={};
  for(const [id,info] of Object.entries(legacy.tiles)){
   const parsed=keys.has(cacheKey(legacy,id,info));
   if(parsed||cachedPackageUrls.has(info.file))retained[id]=info;
  }
  const remote=storage?await readRoadManifest(storage+'tiles-manifest.json'):undefined;
  // A complete bundled extract cannot be replaced by an older cached starter.
  const tiles={...retained,...remote?.tiles,...local.tiles};
  for(const [id,info] of Object.entries(local.tiles))if(info.partial||info.file.startsWith('starter-')){
   tiles[id]=remote?.tiles[id]??retained[id]??info;
  }
  return {...empty,tiles};
 })().catch(e=>{manifestPromise=undefined;throw e});
 return manifestPromise;
}

// Parsed road tiles persist independently of the browser's raw-response cache.
// IndexedDB failures (private mode, quota, eviction) are non-fatal.
const DB_NAME='travelempire-parsed-roads', STORE='tiles', DB_VERSION=1;
let dbPromise:Promise<IDBDatabase>|undefined;
function tileDB():Promise<IDBDatabase>{
 return dbPromise??=new Promise<IDBDatabase>((resolve,reject)=>{
  if(!('indexedDB' in globalThis)){reject(Error('IndexedDB unavailable'));return;}
  const request=indexedDB.open(DB_NAME,DB_VERSION);
  request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE)};
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
 }).catch(error=>{dbPromise=undefined;throw error});
}
async function cachedTile(key:string):Promise<RoadSegment[]|undefined>{
 const db=await tileDB();return new Promise((resolve,reject)=>{
  const request=db.transaction(STORE,'readonly').objectStore(STORE).get(key);
  request.onsuccess=()=>resolve(Array.isArray(request.result)?request.result:undefined);
  request.onerror=()=>reject(request.error);
 });
}
async function saveTile(key:string,roads:RoadSegment[]):Promise<void>{
 const db=await tileDB();return new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,'readwrite');
  tx.objectStore(STORE).put(roads,key);
  tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);
 });
}

let worker:Worker|undefined;let serial=0;
const callbacks=new Map<number,{resolve:(v:RoadSegment[])=>void;reject:(e:Error)=>void}>();
function parser(){if(worker)return worker;worker=new Worker(new URL('./roadPackage.worker.ts',import.meta.url),{type:'module'});
 worker.onmessage=(e:MessageEvent<{id:number;roads?:RoadSegment[];error?:string;source?:string;stored?:boolean;regionId?:string}>)=>{const c=callbacks.get(e.data.id);if(!c)return;callbacks.delete(e.data.id);if(e.data.error)c.reject(Error(e.data.error));else{diagnostic('roads:cache',`source=${e.data.source??'unknown'} tile=${e.data.regionId??'unknown'} stored=${e.data.stored===true} segments=${e.data.roads?.length??0}`);c.resolve(e.data.roads??[])}};
 worker.onerror=e=>{for(const c of callbacks.values())c.reject(Error(e.message));callbacks.clear();worker?.terminate();worker=undefined};return worker;}
export function loadRoadTile(id:string):Promise<RoadSegment[]>{
 const saved=cache.get(id);if(saved)return Promise.resolve(saved);
 const inflight=pending.get(id);if(inflight)return inflight;
 const task=(async()=>{const manifest=await roadTileManifest();const info=manifest.tiles[id];if(!info)return [];
  const url=urlFor(info.file);
  const key=cacheKey(manifest,id,info);
  // Structured-cloning a decoded 30k-edge tile in and out of IndexedDB
  // briefly doubles the entire JSON object graph on mobile Safari.
  // On iOS, parse the compressed response in the worker instead.
  const persisted=IOS_REDUCED_MEMORY?undefined:await cachedTile(key).catch(()=>undefined);
  if(persisted){diagnostic('roads:cache',`source=parsed-db tile=${id} segments=${persisted.length}`);cache.set(id,persisted);return persisted;}
  const request=++serial;const result=new Promise<RoadSegment[]>((resolve,reject)=>callbacks.set(request,{resolve,reject}));
  parser().postMessage({id:request,regionId:id,url,cachedUrl:cachedPackageUrls.get(info.file),expectedEdges:info.edges});const roads=await result;cache.set(id,roads);
  // Persist asynchronously; gameplay never waits for a storage transaction.
  if(!IOS_REDUCED_MEMORY)void saveTile(key,roads).catch(()=>{});
  return roads;
 })().finally(()=>pending.delete(id));pending.set(id,task);return task;
}

/** Free the parsed tile array after its roads have been ingested into the graph. */
export function releaseRoadTile(id:string):void{cache.delete(id)}

/** Download the available compressed geographic dataset before gameplay.
 * Cached packages are decoded only when a region is actually needed. */
export type RoadDownloadProgress={completed:number;total:number;failed:number;active:boolean;current?:string};
const pause=(ms:number,signal:AbortSignal)=>new Promise<void>((resolve,reject)=>{
 if(signal.aborted){reject(Error('Download cancelled'));return;}
 const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve()},ms);
 const cancel=()=>{clearTimeout(timer);reject(Error('Download cancelled'))};
 signal.addEventListener('abort',cancel,{once:true});
});
export async function cacheAllRoadPackages(
 signal:AbortSignal,onProgress:(progress:RoadDownloadProgress)=>void,selectedIds?:readonly string[],
):Promise<void>{
 const manifest=await roadTileManifest();
 const selected=selectedIds?new Set(selectedIds):undefined;
 const entries=[...new Map(Object.entries(manifest.tiles).filter(([id])=>!selected||selected.has(id)).map(([,info])=>[info.file,info])).values()];
 const total=entries.length;
 if(!('caches' in globalThis))throw Error('Browser Cache Storage is unavailable.');
 const store=await caches.open(ROAD_PACKAGE_CACHE);
 let completed=0,next=0,concurrency=2,successStreak=0,cooldownUntil=0;
 let fatal:Error|null=null;
 const report=(current?:string)=>onProgress({completed,total,failed:0,active:completed<total,current});
 // Cache lookups happen first: no network calls for packages retained by Safari.
 const missing:typeof entries=[];
 for(const info of entries){
  if(signal.aborted)throw Error('Download cancelled');
  const url=urlFor(info.file);
  const saved=(await store.match(url))??(cachedPackageUrls.has(info.file)?await store.match(cachedPackageUrls.get(info.file)!):undefined);
  if(saved&&packageRevisionMatches(saved,info.edges))completed++;
  else missing.push(info);
  if(completed%50===0)report();
 }
 report();
 const waitForCooldown=async()=>{
  const remaining=cooldownUntil-Date.now();
  if(remaining>0)await pause(remaining,signal);
 };
 const fetchPackage=async(info:typeof entries[number])=>{
  const file=info.file,url=urlFor(file);
  for(let attempt=0;attempt<12;attempt++){
   if(signal.aborted)throw Error('Download cancelled');
   await waitForCooldown();
   try{
    const existing=await store.match(url);
    if(existing&&packageRevisionMatches(existing,info.edges)){completed++;report(file);return;}
    const response=await fetch(url,{signal});
    if(response.status===429||response.status===503){
     concurrency=1;successStreak=0;
     const header=response.headers.get('Retry-After');
     const seconds=header?Number(header):NaN;
     const dateMs=header&&!Number.isFinite(seconds)?Date.parse(header)-Date.now():NaN;
     const retryMs=Number.isFinite(seconds)?seconds*1000:Number.isFinite(dateMs)?dateMs:Math.min(120000,4000*2**Math.min(attempt,5));
     cooldownUntil=Math.max(cooldownUntil,Date.now()+Math.max(4000,Math.min(180000,retryMs)));
     console.warn('[TravelEmpire] Road server throttled; pausing downloads',file,'attempt',attempt+1);
     continue;
    }
    if(!response.ok)throw Error(`HTTP ${response.status}`);
    // Reject HTML/error pages even if their HTTP status was 200. Only the
    // compressed bytes are examined here; no routing graph is constructed.
    const copy=response.clone(),reader=copy.body?.getReader();
    if(!reader)throw Error('Missing road package body');
    const prefix:number[]=[];
    try{while(prefix.length<2){const part=await reader.read();if(part.done)break;for(const byte of part.value.subarray(0,2-prefix.length))prefix.push(byte);}}finally{void reader.cancel().catch(()=>{});}
    if(prefix[0]!==31||prefix[1]!==139){void response.body?.cancel().catch(()=>{});throw Error('Expected gzip road package');}
    await store.put(url,taggedPackage(response,info.edges));
    cachedPackageUrls.set(file,new URL(url,location.href).href);
    successStreak++;
    if(successStreak>=40&&concurrency<3){concurrency++;successStreak=0;}
    completed++;report(file);
    return;
   }catch(error){
    if(signal.aborted)throw Error('Download cancelled');
    if(error instanceof DOMException&&error.name==='QuotaExceededError')throw Error('Local road storage is full. Existing downloads were kept.');
    if(attempt===11)throw Error(`Cannot cache ${file}: ${String(error)}`);
    await pause(Math.min(60000,1500*2**Math.min(attempt,5)),signal);
   }
  }
  throw Error(`Road server repeatedly throttled download of ${file}. Retry to resume cached progress.`);
 };
 const worker=async(index:number)=>{
  while(!signal.aborted&&!fatal){
   if(next>=missing.length)return;
   if(index>=concurrency){await pause(500,signal);continue;}
   const item=next++;
   if(item>=missing.length)return;
   try{await fetchPackage(missing[item]);}
   catch(error){if(!signal.aborted)fatal=error instanceof Error?error:Error(String(error));return;}
   await pause(120,signal);
  }
 };
 await Promise.allSettled([worker(0),worker(1),worker(2)]);
 if(signal.aborted)throw Error('Download cancelled');
 if(fatal)throw fatal;
 if(completed!==total)throw Error(`Only ${completed} of ${total} road packages cached.`);
 onProgress({completed,total,failed:0,active:false});
}


export type RoadLibraryPackage={id:string;file:string;edges:number;partial:boolean;saved:boolean};
export type RoadLibrarySnapshot={packages:RoadLibraryPackage[];savedPackages:number;liveRegions:number;storage:Awaited<ReturnType<typeof storageStatus>>;cacheAvailable:boolean};
/** Distance to a tile's bounding box rather than the tile centre, so a
 * depot beside a tile boundary can download the roads on both sides. */
export function nearbyRoadPackageIds(manifest:Manifest,point:[number,number],radiusKm:number):string[]{
 const latScale=111.32,lonScale=latScale*Math.max(.1,Math.cos(point[1]*Math.PI/180));
 return Object.keys(manifest.tiles).map(id=>{
  const [x,y]=id.split('_').map(Number),size=manifest.tileSize;
  const dx=Math.max(x*size-point[0],0,point[0]-(x+1)*size)*lonScale;
  const dy=Math.max(y*size-point[1],0,point[1]-(y+1)*size)*latScale;
  return {id,distance:Math.hypot(dx,dy)};
 }).filter(t=>t.distance<=radiusKm).sort((a,b)=>a.distance-b.distance||a.id.localeCompare(b.id)).map(t=>t.id);
}
export async function roadLibrarySnapshot(point:[number,number],radiusKm:number):Promise<RoadLibrarySnapshot>{
 const [manifest,raw,live,storage]=await Promise.all([roadTileManifest(),openRoadCache(ROAD_PACKAGE_CACHE),openRoadCache(LIVE_ROAD_CACHE),storageStatus()]);
 const files=new Map<string,string[]>(),liveIds=new Set<string>();
 try{for(const request of await raw?.keys()??[]){
  const name=roadFileName(request.url);if(name){const urls=files.get(name)??[];urls.push(request.url);files.set(name,urls);}
 }}catch{/* optional storage */}
 try{for(const request of await live?.keys()??[]){
  const match=new URL(request.url).pathname.match(/\/local-road-region\/v[34]\/(-?\d+_-?\d+)\.json$/);
  if(match)liveIds.add(match[1]);
 }}catch{/* optional storage */}
 const packages=await Promise.all(nearbyRoadPackageIds(manifest,point,radiusKm).map(async id=>{
  const info=manifest.tiles[id];let saved=false;
  for(const key of files.get(info.file)??[])try{const response=await raw?.match(key);if(response&&packageRevisionMatches(response,info.edges)){saved=true;break;}}catch{/* cache unavailable */}
  return {id,file:info.file,edges:info.edges,partial:!!info.partial,saved};
 }));
 return {packages,savedPackages:files.size,liveRegions:liveIds.size,storage,cacheAvailable:!!raw};
}
