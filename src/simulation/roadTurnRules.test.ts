import {describe,expect,it} from 'vitest';
import {forbiddenUTurn} from './roadTurnRules';
import {route,vehicleRoadApproach,tickTaxi,type RoadGraph,type Point,type Taxi} from './taxi';
import {planConnectedFrontier} from './connectedFrontier';
import {resolvePurpleExplorerStart} from './explorerStart';
import {validateExplorerMission} from './explorerMissionValidation';
import {planSpecialistMission} from './explorerPlanCore';

const points:Record<string,Point>={'1':[0,0],'2':[.001,0],'3':[.002,0],'4':[0,.001],'5':[.0005,-.001]};
function fixture(){
 const graph:RoadGraph={nodes:new Map(Object.entries(points)),nodeKeys:Object.keys(points),edges:new Map()};
 const link=(from:string,to:string,id:string)=>{
  const edges=graph.edges.get(from)??[];
  edges.push({id,to,meters:111,speedKph:50,highway:'residential'});
  graph.edges.set(from,edges);
 };
 link('1','2','10:1:2');link('2','1','10:1:2');
 link('2','3','11:2:3');link('3','2','11:2:3');
 link('1','4','12:1:4');link('4','1','12:1:4');
 return graph;
}
const purple=new Set(['10:1:2']),eligible=new Set(['10:1:2','11:2:3','12:1:4']);
const explorer=(overrides:Partial<Taxi>={}):Taxi=>({
 id:'e',kind:'explorer',explorerRole:'balanced',name:'Explorer',driver:'Autonomous',
 status:'IDLE',position:points['2'],path:[],edgeIds:[],leg:0,distanceIntoLeg:0,
 lastRoadFrom:'1',lastRoadTo:'2',lastRoadId:'10:1:2',fare:0,completed:0,...overrides
});
describe('no unnecessary U-turns',()=>{
 it('forbids reversing at a through junction even if its forward road is still red',()=>{
  const graph=fixture();
  expect(forbiddenUTurn(graph,'1','2','1',purple,false)).toBe(true);
  expect(forbiddenUTurn(graph,'1','2','3',purple,false)).toBe(false);
  expect(route(graph,'2','1','1',false)?.edgeIds).toEqual(['11:2:3','11:2:3','10:1:2']);
 });
 it('allows the reverse only at the physical cul-de-sac',()=>{
  const graph=fixture();
  expect(forbiddenUTurn(graph,'2','3','2',undefined,false)).toBe(false);
 });
 it('uses the OSM approach, not the legacy coordinate-key, when a scout finishes a segment',()=>{
  const graph=fixture();
  const t=explorer({status:'EXPLORING',position:points['1'],path:[points['1'],points['2']],edgeIds:['10:1:2'],lastRoadFrom:undefined,lastRoadTo:undefined,lastRoadId:undefined,discoveryEdgeIds:['10:1:2']});
  let current=t;
  for(let i=0;i<30&&current.status==='EXPLORING';i++)current=tickTaxi(current,graph,5).taxi;
  expect(current.lastRoadFrom).toBe('1');expect(current.lastRoadTo).toBe('2');
  expect(vehicleRoadApproach(graph,current)?.fromNode).toBe('1');
  expect(vehicleRoadApproach(graph,explorer({lastRoadFrom:'0.000000,0.000000',lastRoadTo:'0.001000,0.000000'}))?.fromNode).toBe('1');
 });
 it('plans straight ahead instead of reversing to a closer frontier behind the explorer',()=>{
  const graph=fixture();
  const plan=planConnectedFrontier(graph,'2',purple,eligible,new Set(),new Set(),'balanced',100,undefined,'1');
  expect(plan.route?.edgeIds[0]).toBe('11:2:3');
  const shared=planSpecialistMission(graph,'2',purple,'highway',()=>eligible,new Set(),new Set(),{incomingNode:'1'});
  expect(shared.route?.edgeIds[0]).toBe('11:2:3');
 });
 it('waits rather than reversing merely because the forward discovery is temporarily reserved',()=>{
  const graph=fixture();
  const plan=planConnectedFrontier(graph,'2',purple,eligible,new Set(['11:2:3']),new Set(),'balanced',100,undefined,'1');
  expect(plan.route).toBeNull();
 });
 it('retains the actual downstream endpoint while a vehicle is mid-road',()=>{
  const graph=fixture(),p:Point=[.0002,0];
  const anchor={edgeId:'10:1:2',fromNode:'1',toNode:'2',position:p};
  const start=resolvePurpleExplorerStart(graph,p,purple,undefined,20,undefined,anchor);
  expect(start?.node).toBe('2');expect(start?.incomingNode).toBe('1');
  expect(start?.connector?.to).toEqual(points['2']);
 });
 it('rejects a proposed successor whose first leg reverses at an intersection',()=>{
  const graph=fixture();
  const start=resolvePurpleExplorerStart(graph,points['2'],purple,undefined,20,undefined,vehicleRoadApproach(graph,explorer()))!;
  const bad={path:[points['2'],points['1'],points['4']],edgeIds:['10:1:2','12:1:4'],discoveryEdgeIds:['12:1:4']};
  expect(validateExplorerMission(graph,bad,points['2'],start,purple,eligible,new Set(),new Set())).toEqual({ok:false,reason:'illegal-u-turn'});
 });
 it('does not bypass the turn guard when one long movement step reaches a junction',()=>{
  const graph=fixture();
  const t=explorer({status:'EXPLORING',position:points['1'],
   path:[points['1'],points['2'],points['1'],points['4']],
   edgeIds:['10:1:2','10:1:2','12:1:4'],discoveryEdgeIds:['10:1:2','12:1:4'],
   lastRoadFrom:undefined,lastRoadTo:undefined,lastRoadId:undefined});
  const result=tickTaxi(t,graph,60);
  expect(result.taxi.position).toEqual(points['2']);
  expect(result.taxi.status).toBe('IDLE');
  expect(result.distanceMeters).toBeGreaterThan(100);
  expect(result.distanceMeters).toBeLessThan(120);
  expect(result.discovered).toEqual(['10:1:2']);
 });
 it('stops a legacy route at the junction instead of actually executing the illegal U-turn',()=>{
  const graph=fixture();
  const t=explorer({status:'EXPLORING',path:[points['2'],points['1'],points['4']],edgeIds:['10:1:2','12:1:4'],discoveryEdgeIds:['12:1:4']});
  const result=tickTaxi(t,graph,5);
  expect(result.taxi.position).toEqual(points['2']);expect(result.taxi.status).toBe('IDLE');expect(result.distanceMeters).toBe(0);
 });
});
