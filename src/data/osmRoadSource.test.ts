import {describe,expect,it} from 'vitest';
import {parseRoadElements} from './osmRoadSource';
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
 it('retains taxi-only access and roundabout driving restrictions',()=>{
  const roads=parseRoadElements([...nodes,way(17,{highway:'service',access:'no',taxi:'yes','oneway:taxi':'-1'}),way(18,{highway:'secondary',junction:'roundabout'})]);
  expect(roads[0]).toMatchObject({taxiOnly:true,oneway:-1});
  expect(roads[2].oneway).toBe(1);
 });
});
