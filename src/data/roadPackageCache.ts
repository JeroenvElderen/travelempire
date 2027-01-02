/** Persistent raw gzip road packages, shared by the loader and download manager.
 * Keep the original cache name so prior downloads survive every release. */
export const ROAD_PACKAGE_CACHE='travelempire-road-packages-v1';
export const ROAD_MANIFEST_CACHE='travelempire-road-manifests-v1';
export const LIVE_ROAD_CACHE='travelempire-real-regions-v3-turns';
const REVISION_HEADER='X-TravelEmpire-Road-Edges';
const ENCODING_HEADER='X-TravelEmpire-Encoding';
type PackageCache=Pick<Cache,'match'|'put'|'delete'>;
type FetchPackage=(url:string)=>Promise<Response>;
export type RoadPackageSource='package-cache'|'network';
export type RoadPackageLoad<T>={value:T;source:RoadPackageSource;stored:boolean};

export function roadFileName(url:string):string{
 try{return decodeURIComponent(new URL(url,'https://local.invalid').pathname.split('/').pop()??'');}catch{return '';}
}
export function packageRevisionMatches(response:Response,edges?:number):boolean{
 const revision=response.headers.get(REVISION_HEADER);
 return response.ok&&(!revision||edges===undefined||revision===String(edges));
}
export function taggedPackage(response:Response,edges?:number):Response{
 if(edges===undefined)return response;
 // Fetch bodies are already transport-decoded; the asset itself is raw gzip.
 const headers=new Headers(response.headers);
 headers.delete('Content-Encoding');headers.delete('Content-Length');
 headers.delete('Vary');headers.set(REVISION_HEADER,String(edges));
 return new Response(response.body,{status:response.status,headers});
}
export async function openRoadCache(name:string):Promise<Cache|undefined>{
 try{return typeof caches==='undefined'?undefined:await caches.open(name);}catch{return undefined;}
}
/** Read and validate a cached package before using it. A bad cached response
 * is removed and retried once from the original source. Cache quota/permission
 * failures never prevent an otherwise valid real road tile from being used. */
export async function loadCachedRoadPackage<T>(
 url:string,alias:string|undefined,edges:number|undefined,
 decode:(response:Response)=>Promise<T>,cache:PackageCache|undefined,
 fetchPackage:FetchPackage=(url)=>fetch(url),
):Promise<RoadPackageLoad<T>>{
 if(cache)for(const key of new Set([url,...(alias?[alias]:[])])){
  let response:Response|undefined;
  try{response=await cache.match(key);}catch{continue;}
  if(!response)continue;
  if(packageRevisionMatches(response,edges)){
   try{return {value:await decode(response),source:'package-cache',stored:true};}catch{/* corrupt or truncated */}
  }
  try{await cache.delete(key);}catch{/* storage unavailable */}
 }
 const response=await fetchPackage(url);
 if(!response.ok)throw Error('HTTP '+response.status);
 let copy:Response|undefined;
 if(cache)try{copy=response.clone();}catch{/* still decode the original */}
 let value:T;
 try{value=await decode(response);}catch(error){
  if(copy?.body)void copy.body.cancel().catch(()=>{});
  throw error;
 }
 let stored=false;
 if(cache&&copy)try{await cache.put(url,taggedPackage(copy,edges));stored=true;}catch{/* quota or private mode */}
 return {value,source:'network',stored};
}
/** Newly generated local extracts are stored as compact gzip. Older plain
 * JSON entries stay readable, including the same v4 cache keys. */
export async function encodeRoadJSON(value:unknown,compress=true):Promise<Response>{
 const json=JSON.stringify(value);
 if(compress&&typeof CompressionStream!=='undefined'){
  try{
   const body=new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
   return new Response(body,{headers:{'Content-Type':'application/json',[ENCODING_HEADER]:'gzip'}});
  }catch{/* older webview */}
 }
 return new Response(json,{headers:{'Content-Type':'application/json'}});
}
export async function decodeRoadJSON(response:Response):Promise<unknown>{
 if(response.headers.get(ENCODING_HEADER)==='gzip'){
  if(!response.body)throw Error('Missing compressed road payload');
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
 }
 return response.json();
}
export async function storageStatus():Promise<{persistent:boolean|undefined;usage:number|undefined;quota:number|undefined}>{
 const manager=typeof navigator==='undefined'?undefined:navigator.storage;
 if(!manager)return {persistent:undefined,usage:undefined,quota:undefined};
 const [persistent,estimate]=await Promise.all([
  manager.persisted?.().catch(()=>undefined),
  manager.estimate?.().catch(()=>undefined),
 ]);
 return {persistent,usage:estimate?.usage,quota:estimate?.quota};
}
export async function requestRoadStoragePersistence():Promise<boolean|undefined>{
 try{return typeof navigator==='undefined'?undefined:await navigator.storage?.persist?.();}catch{return undefined;}
}
