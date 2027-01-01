import {describe,expect,it} from 'vitest';
import {parseRoadElements} from '../data/osmRoadSource';
import {parseTurnRestrictions,type OSMRestrictionRelation} from '../data/osmTurnRestrictions';
import {explicitlyForbiddenTurn,forbiddenRoadTurn,mergeRoadTurnRestrictions} from './roadTurnRules';
import {advanceTaxi,route,routeDiscovered,routeToNearestTarget,tickTaxi,type RoadGraph,type Taxi,type Point} from './taxi';
import {planConnectedFrontier} from './connectedFrontier';
import {validateExplorerMission} from './explorerMissionValidation';

const nodes=[
 {type:'node' as const,id:1,lon:0,lat:0},
 {type:'node' as const,id:2,lon:.001,lat:0},
 {type:'node' as const,id:3,lon:.002,lat:0},
 {type:'node' as const,id:4,lon:.001,lat:.001},
 {type:'node' as const,id:5,lon:.002,lat:.001},
];
const way=(id:number,n:number[],oneway='yes')=>({type:'way' as const,id,nodes:n,tags:{highway:'residential',oneway}});
const ways=[way(10,[1,2]),way(20,[2,3],'no'),way(30,[2,4],'no'),way(40,[3,5]),way(50,[5,4])];
function relation(restriction:string,extra:Record<string,string>={},from=10,to=30):OSMRestrictionRelation{
 return {type:'relation',id:900,tags:{type:'restriction',restriction,...extra},members:[
  {type:'way',ref:from,role:'from'},{type:'node',ref:2,role:'via'},{type:'way',ref:to,role:'to'}
 ]};
}
function fixture(r=relation('no_left_turn')){
 const roads=parseRoadElements([...nodes,...ways,r]);
 const graph:RoadGraph={nodes:new Map(),edges:new Map(),nodeKeys:[]};
 for(const road of roads){
  const a=String(road.a),b=String(road.b);
  for(const [key,point] of [[a,road.coordinates[0]],[b,road.coordinates[1]]] as [string,Point][]){
   if(!graph.nodes.has(key)){graph.nodes.set(key,point);graph.nodeKeys.push(key);}
  }
  const add=(from:string,to:string)=>{
   const links=graph.edges.get(from)??[];
   links.push({id:road.id,to,meters:road.length,speedKph:50,highway:'residential'});
   graph.edges.set(from,links);
  };
  if(road.oneway!==-1)add(a,b);
  if(road.oneway!==1)add(b,a);
  mergeRoadTurnRestrictions(graph,road.turnRestrictions);
  mergeRoadTurnRestrictions(graph,road.turnRestrictions);
 }
 return {graph,roads};
}
const vehicle=(graph:RoadGraph,overrides:Partial<Taxi>={}):Taxi=>({
 id:'v',kind:'explorer',name:'Explorer',driver:'Driver',position:graph.nodes.get('2')!,
 status:'EXPLORING',path:[graph.nodes.get('2')!,graph.nodes.get('4')!],edgeIds:['30:2:4'],
 leg:0,distanceIntoLeg:0,completed:0,fare:0,lastRoadFrom:'1',lastRoadTo:'2',lastRoadId:'10:1:2',...overrides
});
describe('OSM turn restrictions',()=>{
 it('attaches restrictions to the real incoming segment, not all nearby roads',()=>{
  const {roads,graph}=fixture();
  expect(roads.find(r=>r.id==='10:1:2')?.turnRestrictions).toEqual([
   {via:2,fromWay:10,toWays:[30],restriction:'no_left_turn',mode:'all'}
  ]);
  expect(roads.find(r=>r.id==='30:2:4')?.turnRestrictions).toBeUndefined();
  expect(graph.turnRestrictions?.get('2')).toHaveLength(1);
 });
 it('finds the legal detour in ordinary, discovered and operational routes',()=>{
  const {graph,roads}=fixture();
  const detour=['20:2:3','40:3:5','50:5:4'];
  expect(route(graph,'2','4','1',false)?.edgeIds).toEqual(detour);
  expect(routeDiscovered(graph,'2','4',new Set(roads.map(r=>r.id)),'1',true)?.edgeIds).toEqual(detour);
  expect(routeToNearestTarget(graph,'2',[{node:'4',offsetMeters:0}],'1')?.edgeIds).toEqual(detour);
  expect(route(graph,'2','4')?.edgeIds).toEqual(['30:2:4']); // no prohibited approach
 });
 it('only_* forbids every other exit, even with no explicit no-left relation',()=>{
  const {graph}=fixture(relation('only_straight_on',{},10,20));
  expect(explicitlyForbiddenTurn(graph,'1','2','4',false,'30:2:4')).toBe(true);
  expect(explicitlyForbiddenTurn(graph,'1','2','3',false,'20:2:3')).toBe(false);
  expect(route(graph,'2','4','1',false)?.edgeIds[0]).toBe('20:2:3');
 });
 it('applies taxi exemptions and taxi-specific restrictions independently',()=>{
  const exempt=fixture(relation('no_left_turn',{except:'bus; taxi'})).graph;
  expect(route(exempt,'2','4','1',true)?.edgeIds).toEqual(['30:2:4']);
  expect(route(exempt,'2','4','1',false)?.edgeIds[0]).toBe('20:2:3');
  const specific=fixture(relation('no_left_turn',{'restriction:taxi':'only_straight_on'},10,30)).graph;
  expect(explicitlyForbiddenTurn(specific,'1','2','3',true,'20:2:3')).toBe(true);
  expect(explicitlyForbiddenTurn(specific,'1','2','3',false,'20:2:3')).toBe(false);
 });
 it('distinguishes a same-way no-U-turn from continuing along the way',()=>{
  const {graph}=fixture();
  graph.turnRestrictions=undefined;
  const r={via:2,fromWay:10,toWays:[10],restriction:'no_u_turn',mode:'all' as const};
  mergeRoadTurnRestrictions(graph,[r]);
  expect(explicitlyForbiddenTurn(graph,'1','2','1',false,'10:1:2','10:1:2')).toBe(true);
  expect(explicitlyForbiddenTurn(graph,'1','2','3',false,'10:2:3','10:1:2')).toBe(false);
 });
 it('does not incorrectly turn a via-way or conditional-only relation into a node ban',()=>{
  const viaWay=relation('no_left_turn');viaWay.members![1]={type:'way',ref:20,role:'via'};
  const conditional=relation('');conditional.tags!['restriction:conditional']='no_left_turn @ (Mo-Fr 07:00-09:00)';
  expect(parseTurnRestrictions([viaWay,conditional]).size).toBe(0);
 });
 it('rejects a forbidden explorer frontier/mission and stops a saved illegal turn',()=>{
  const {graph,roads}=fixture();
  const purple=new Set(['10:1:2']);
  const eligible=new Set(roads.map(r=>r.id));
  const planned=planConnectedFrontier(graph,'2',purple,eligible,new Set(),new Set(),'balanced',100,undefined,'1');
  expect(planned.route?.edgeIds[0]).toBe('20:2:3');
  const t=vehicle(graph);
  expect(validateExplorerMission(graph,{path:t.path,edgeIds:t.edgeIds,discoveryEdgeIds:t.edgeIds},t.position,
   {node:'2',roadId:'10:1:2',incomingRoadId:'10:1:2',incomingNode:'1',distanceFromRoadMeters:0},
   purple,eligible,new Set(),new Set())).toEqual({ok:false,reason:'osm-turn-restriction'});
  expect(tickTaxi(t,graph,60).taxi.position).toEqual(t.position);
  expect(advanceTaxi(t,graph,60).blockedTurn).toBe(true);
 });
 it('does not enter a one-way segment backwards or jump between coincident unconnected OSM nodes',()=>{
  const {graph}=fixture();
  const wrong=vehicle(graph,{position:graph.nodes.get('2')!,path:[graph.nodes.get('2')!,graph.nodes.get('1')!],edgeIds:['10:1:2']});
  expect(advanceTaxi(wrong,graph,60).distanceMeters).toBe(0);
  graph.nodes.set('6',graph.nodes.get('2')!);graph.nodeKeys.push('6');
  graph.nodes.set('7',[.001,-.001]);graph.nodeKeys.push('7');
  graph.edges.set('6',[{id:'60:6:7',to:'7',meters:111,speedKph:30}]);
  const disconnected=vehicle(graph,{path:[graph.nodes.get('2')!,graph.nodes.get('7')!],edgeIds:['60:6:7']});
  expect(advanceTaxi(disconnected,graph,60).distanceMeters).toBe(0);
 });
});
