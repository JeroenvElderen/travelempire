import {describe,expect,it} from 'vitest';
import {parseRoadElements,localRegionId,localRegionBounds,localRegionIdsForBounds,roadsInBounds,staticTurnRestrictionQuery} from './osmRoadSource';
const nodes=[
 {type:'node' as const,id:1,lon:23.7,lat:37.9},
 {type:'node' as const,id:2,lon:23.701,lat:37.9},
 {type:'node' as const,id:3,lon:23.702,lat:37.9},
];
const way=(id:number,tags:Record<string,string>)=>({type:'way' as const,id,nodes:[1,2,3],tags});
describe('local OpenStreetMap road import',()=>{
 it('preserves actual OSM nodes, stable edge IDs and reverse one-way roads',()=>{
  const roads=parseRoadElements([...nodes,way(17,{highway:'residential',oneway:'-1',bridge:'yes',layer:'1'})]);
  expect(roads.map(r=>r.id)).toEqual(['17:1:2','17:2:3']);
  expect(roads[0]).toMatchObject({a:1,b:2,oneway:-1,bridge:true,layer:1});
  expect(roads[0].length).toBeGreaterThan(0);
 });
 it('does not make paths or forbidden access into general driving roads',()=>{
  expect(parseRoadElements([...nodes,way(17,{highway:'footway'}),way(18,{highway:'service',access:'private'}),way(19,{highway:'service',access:'no',psv:'yes',taxi:'no'})])).toEqual([]);
 });
 it('imports posted and directional limits and uses the road class when no limit is tagged',()=>{
  const roads=parseRoadElements([...nodes,way(17,{highway:'primary',maxspeed:'30 mph','maxspeed:forward':'30','maxspeed:backward':'20'}),way(18,{highway:'motorway'})]);
  expect(roads[0]).toMatchObject({speed:48,speedForward:30,speedBackward:20});
  expect(roads[2].speed).toBe(130);
 });
 it('retains taxi-only access and roundabout driving restrictions',()=>{
  const roads=parseRoadElements([...nodes,way(17,{highway:'service',access:'no',taxi:'yes','oneway:taxi':'-1'}),way(18,{highway:'secondary',junction:'roundabout'})]);
  expect(roads[0]).toMatchObject({taxiOnly:true,oneway:-1});
  expect(roads[2].oneway).toBe(1);
 });
});

describe('deterministic real road region coverage',()=>{
 it('requests only bounded turn relations for older static packages',()=>{
  const query=staticTurnRestrictionQuery('237_379');
  expect(query).toContain('rel["type"');expect(query).toContain('37.89800,23.69800,38.00200,23.80200');
  expect(query).not.toContain('highway');expect(()=>staticTurnRestrictionQuery('99999_379')).toThrow();
 });
 it('the same cell always requests the same full bounds',()=>{
  const id=localRegionId([23.701,37.971]);
  expect(localRegionId([23.709,37.979])).toBe(id);
  const b=localRegionBounds(id,.003);
  expect(b.west).toBeLessThan(23.701);expect(b.east).toBeGreaterThan(23.709);
 });
 it('enumerates a bounded street view but does not request nationwide data',()=>{
  expect(localRegionIdsForBounds(23.69,23.73,37.96,37.99).length).toBeGreaterThan(1);
  expect(localRegionIdsForBounds(20,25,35,40)).toEqual([]);
 });
 it('retains full real segments across cell boundaries and omits unrelated ways',()=>{
  const roads=parseRoadElements([...nodes,way(17,{highway:'residential'})]);
  expect(roadsInBounds(roads,{west:23.7005,east:23.7015,south:37.89,north:37.91}).map(r=>r.id)).toEqual(['17:1:2','17:2:3']);
  expect(roadsInBounds(roads,{west:24,east:25,south:37,north:38})).toEqual([]);
 });
});
