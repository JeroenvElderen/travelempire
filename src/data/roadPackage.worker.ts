/** Network fetch, gzip decompression and JSONL parsing off the UI thread. */
import {loadCachedRoadPackage,openRoadCache,ROAD_PACKAGE_CACHE} from './roadPackageCache';
import type {RoadSegment} from './roadTiles';
type Request={id:number;regionId:string;url:string;cachedUrl?:string;expectedEdges?:number};
async function decodePackage(response:Response,expectedEdges?:number):Promise<RoadSegment[]>{
 if(!response.body)throw Error('Missing road package body');
 const stream=response.body.pipeThrough(new DecompressionStream('gzip'));
 const content=await new Response(stream).text();
 const roads:RoadSegment[]=[];
 for(const line of content.split('\n'))if(line.trim()){
  const road=JSON.parse(line) as RoadSegment;
  if(!road||typeof road.id!=='string'||!Array.isArray(road.coordinates)||road.coordinates.length!==2)throw Error('Invalid road package');
  roads.push(road);
 }
 if(expectedEdges&&roads.length===0)throw Error('Empty road package');
 return roads;
}
self.onmessage=async(event:MessageEvent<Request>)=>{
 const {id,regionId,url,cachedUrl,expectedEdges}=event.data;
 try{
  const result=await loadCachedRoadPackage(url,cachedUrl,expectedEdges,response=>decodePackage(response,expectedEdges),await openRoadCache(ROAD_PACKAGE_CACHE));
  self.postMessage({id,regionId,roads:result.value,source:result.source,stored:result.stored});
 }catch(error){self.postMessage({id,error:'Road package '+regionId+': '+String(error)});}
};
