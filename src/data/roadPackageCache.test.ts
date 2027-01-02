import {afterEach,describe,expect,it,vi} from 'vitest';
import {loadCachedRoadPackage,encodeRoadJSON,decodeRoadJSON,taggedPackage,packageRevisionMatches,ROAD_PACKAGE_CACHE} from './roadPackageCache';
import {nearbyRoadPackageIds,readRoadManifest} from './roadTiles';

class MemoryCache{
 items=new Map<string,Response>();
 async match(key:RequestInfo|URL){return this.items.get(String(key))?.clone();}
 async put(key:RequestInfo|URL,value:Response){this.items.set(String(key),value);}
 async delete(key:RequestInfo|URL){return this.items.delete(String(key));}
}
const decode=async(r:Response)=>{
 const value=await r.json();if(!Array.isArray(value))throw Error('invalid package');return value as string[];
};
describe('persistent static road packages',()=>{
 it('stores the first successful load and reuses it on a later loader session with no fetch',async()=>{
  const cache=new MemoryCache(),fetcher=vi.fn(async()=>new Response(JSON.stringify(['road1','road2'])));
  const first=await loadCachedRoadPackage('/roads/a.gz',undefined,2,decode,cache,fetcher);
  expect(first).toEqual({value:['road1','road2'],source:'network',stored:true});
  const later=await loadCachedRoadPackage('/roads/a.gz',undefined,2,decode,cache,fetcher);
  expect(later).toEqual({value:['road1','road2'],source:'package-cache',stored:true});
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('reuses raw downloads saved under a former static host, preserving original cache name',async()=>{
  const cache=new MemoryCache(),fetcher=vi.fn(async()=>new Response('[]'));
  await cache.put('https://old.example/data/a.gz',new Response('["road"]'));
  expect(ROAD_PACKAGE_CACHE).toBe('travelempire-road-packages-v1');
  expect((await loadCachedRoadPackage('/new/a.gz','https://old.example/data/a.gz',1,decode,cache,fetcher)).value).toEqual(['road']);
  expect(fetcher).not.toHaveBeenCalled();
 });
 it('replaces corrupt cached entries, rather than retrying the same invalid tile forever',async()=>{
  const cache=new MemoryCache(),fetcher=vi.fn(async()=>new Response('["valid"]'));
  await cache.put('/roads/a.gz',new Response('<html>bad</html>'));
  const repaired=await loadCachedRoadPackage('/roads/a.gz',undefined,1,decode,cache,fetcher);
  expect(repaired.source).toBe('network');
  expect(repaired.stored).toBe(true);
  expect((await loadCachedRoadPackage('/roads/a.gz',undefined,1,decode,cache,fetcher)).source).toBe('package-cache');
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('never persists HTTP errors or invalid decoded data',async()=>{
  const cache=new MemoryCache();
  await expect(loadCachedRoadPackage('/roads/a.gz',undefined,1,decode,cache,async()=>new Response('down',{status:503}))).rejects.toThrow('HTTP 503');
  await expect(loadCachedRoadPackage('/roads/a.gz',undefined,1,decode,cache,async()=>new Response('bad'))).rejects.toThrow();
  expect(cache.items.size).toBe(0);
 });
 it('continues using real roads if browser storage is blocked or full',async()=>{
  const cache=new MemoryCache();
  cache.put=async()=>{throw Error('QuotaExceededError');};
  const result=await loadCachedRoadPackage('/roads/a.gz',undefined,1,decode,cache,async()=>new Response('["road"]'));
  expect(result).toEqual({value:['road'],source:'network',stored:false});
 });
 it('invalidates an explicitly tagged package when the manifest edge count changes',async()=>{
  const cache=new MemoryCache(),fetcher=vi.fn(async()=>new Response('["new","edge"]'));
  await cache.put('/roads/a.gz',taggedPackage(new Response('["old"]'),1));
  expect(packageRevisionMatches((await cache.match('/roads/a.gz'))!,2)).toBe(false);
  expect((await loadCachedRoadPackage('/roads/a.gz',undefined,2,decode,cache,fetcher)).value).toEqual(['new','edge']);
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
});
describe('live-road storage and nearby download selection',()=>{
 it('reads legacy plain JSON and new gzip entries without changing road data',async()=>{
  const roads=[{id:'osm:4',a:1,b:2,coordinates:[[23.7,38],[23.71,38]],oneway:1,turnRestrictions:[{id:'r'}]}];
  expect(await decodeRoadJSON(await encodeRoadJSON(roads,false))).toEqual(roads);
  expect(await decodeRoadJSON(await encodeRoadJSON(roads))).toEqual(roads);
 });
 it('includes both sides of the actual depot tile border, not the entire manifest',()=>{
  const info={file:'a.gz',edges:2};
  const manifest={format:'travelempire-road-tiles-v2-levels',tileSize:.1,tiles:{'236_379':info,'237_379':info,'250_390':info}};
  expect(nearbyRoadPackageIds(manifest,[23.7,37.95],5)).toEqual(expect.arrayContaining(['236_379','237_379']));
  expect(nearbyRoadPackageIds(manifest,[23.7,37.95],5)).not.toContain('250_390');
 });
});

describe('offline road manifest fallback',()=>{
 afterEach(()=>vi.unstubAllGlobals());
 it('retains the last valid manifest and serves it if the network is unavailable',async()=>{
  const cache=new MemoryCache(),manifest={format:'travelempire-road-tiles-v2-levels',tileSize:.1,tiles:{'236_379':{file:'a.gz',edges:2}}};
  vi.stubGlobal('caches',{open:async()=>cache});
  vi.stubGlobal('navigator',{onLine:true});
  const fetcher=vi.fn(async()=>new Response(JSON.stringify(manifest)));
  vi.stubGlobal('fetch',fetcher);
  expect(await readRoadManifest('/manifest.json')).toEqual(manifest);
  vi.stubGlobal('navigator',{onLine:false});
  expect(await readRoadManifest('/manifest.json')).toEqual(manifest);
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('does not replace a valid cached manifest with an invalid deployment response',async()=>{
  const cache=new MemoryCache(),manifest={format:'travelempire-road-tiles-v2-levels',tileSize:.1,tiles:{}};
  await cache.put('/manifest.json',new Response(JSON.stringify(manifest)));
  vi.stubGlobal('caches',{open:async()=>cache});vi.stubGlobal('navigator',{onLine:true});
  vi.stubGlobal('fetch',vi.fn(async()=>new Response('{"format":"wrong"}')));
  expect(await readRoadManifest('/manifest.json')).toEqual(manifest);
 });
});
