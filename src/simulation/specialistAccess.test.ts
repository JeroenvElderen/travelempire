import {describe,expect,it} from 'vitest';
import {specialistCanDepart,unlockedSpecialistRoles} from './specialistAccess';
import type {RoadGraph,Point} from './taxi';

const nodes=new Map<string,Point>([
 ['A',[0,0]],['B',[0.001,0]],['C',[0.002,0]],['D',[0.003,0]],
 ['X',[1,0]],['Y',[1.001,0]]
]);
const graph:RoadGraph={nodes,nodeKeys:[...nodes.keys()],edges:new Map()};
const add=(a:string,b:string,id:string,highway:string)=>{
 const list=graph.edges.get(a)??[];
 list.push({id,to:b,meters:111,speedKph:40,highway});
 graph.edges.set(a,list);
};
add('A','B','seed-service','service');
add('B','A','seed-service','service');
add('B','C','local-next','residential');
add('C','B','local-next','residential');
add('C','D','highway-next','motorway');
add('D','C','highway-next','motorway');
add('X','Y','distant-highway','motorway');
add('Y','X','distant-highway','motorway');

const access=(connected:string[],purple:string[],poi:string[]=[])=>unlockedSpecialistRoles(
 graph,new Set(connected),new Set(purple),new Set(poi));

describe('all-road explorer departure eligibility',()=>{
 it('every explorer can depart from the same real discovered parking road',()=>{
  const unlocked=access(['A','B'],['seed-service']);
  for(const role of ['highway','primary','secondary','residential','poi'] as const){
   expect(unlocked.has(role)).toBe(true);
   expect(specialistCanDepart({kind:'explorer',explorerRole:role},unlocked)).toBe(true);
  }
 });
 it('does not mark a disconnected component as a discovered departure network',()=>{
  expect(access(['X','Y'],['seed-service']).size).toBe(0);
 });
 it('does not unlock any road data if the purple network is empty',()=>{
  expect(access([],[]).size).toBe(0);
 });
 it('does not block a passenger taxi',()=>{
  expect(specialistCanDepart({kind:'taxi',explorerRole:'highway'},new Set())).toBe(true);
 });
});
