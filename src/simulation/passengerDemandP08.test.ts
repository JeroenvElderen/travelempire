import {describe,expect,it} from 'vitest';
import {demandMarketSelection,generationIsFailure,profileForOwnedFleet,rotatingRemoteMarkets,suppliedPassengerMarkets} from './passengerDemandPolicy';
import {passengerQueueByDepot,regionalPassengerDemand,type PassengerDepotRegion,type DiscoveredServiceRegion} from './passengerDepotDemand';
import {passengerCompatible} from './passengerProfiles';
import {createPassengerRequest,meters,passengerPairKey,type Point,type Taxi,type RoadGraph,type PassengerRequest} from './taxi';

const home:Point=[23.73,37.96],remote:Point=[24.84,37.83];
const local:PassengerDepotRegion={id:'local',position:home,available:1};
const outside:PassengerDepotRegion={id:'remote',position:remote,available:1,remote:true};
const booking=(id:string,position:Point,originDepotId?:string):PassengerRequest=>({id,pickup:position,dropoff:position,fare:10,createdAt:0,expiresAt:60000,originDepotId});
const taxi=(id:string,patch:Partial<Taxi>={}):Taxi=>({id,name:id,driver:id,kind:'taxi',position:home,status:'IDLE',path:[],edgeIds:[],leg:0,distanceIntoLeg:0,fare:0,completed:0,vehicleSeats:4,...patch});

describe('P0.8 passenger market policy',()=>{
 it('treats a full market as a normal hold, not a generation failure',()=>{
  const queue=[booking('1',home),booking('2',home)];
  expect(demandMarketSelection(regionalPassengerDemand([local],queue),queue,4).hold).toBe('markets-full');
  expect(demandMarketSelection(regionalPassengerDemand([local],queue),queue,2).hold).toBe('queue-full');
  for(const reason of ['markets-full','queue-full','no-market','remote-quota','insufficient-discovery','no-unique-pair'] as const)expect(generationIsFailure(reason)).toBe(false);
  expect(generationIsFailure('no-connected-trip')).toBe(true);
  expect(generationIsFailure('search-budget')).toBe(true);
 });
 it('reserves local capacity without dropping any existing remote bookings',()=>{
  const queue=[booking('1',remote),booking('2',remote)];
  const states=regionalPassengerDemand([local,outside],queue);
  expect(demandMarketSelection(states,queue,4).eligible.map(r=>r.id)).toEqual(['local']);
  expect(queue).toHaveLength(2);
  const localFull=[...queue,booking('3',home),booking('4',home)];
  expect(demandMarketSelection(regionalPassengerDemand([local,outside],localFull),localFull,6).hold).toBe('markets-full');
 });
 it('does not count a booking in an unscanned distant market against the local quota',()=>{
  expect(passengerQueueByDepot([booking('1',remote,'old-market')],[local]).get('local')).toBe(0);
  expect(passengerQueueByDepot([booking('2',home,'old-local')],[local]).get('local')).toBe(1);
 });
 it('rotates a bounded remote market window, excluding supplied markets',()=>{
  const candidates:DiscoveredServiceRegion[]=Array.from({length:6},(_,i)=>({id:'c'+i,node:'n'+i,position:[home[0]+i*.2,home[1]],discoveredStops:20}));
  const first=rotatingRemoteMarkets(candidates,[local],0),next=rotatingRemoteMarkets(candidates,[local],1);
  expect(first.map(r=>r.id)).toEqual(['c1','c2','c3']);
  expect(next.map(r=>r.id)).toEqual(['c2','c3','c4']);
  expect(first.every(r=>r.remote&&r.idleSupply===0)).toBe(true);
 });
 it('places actual and predicted service supply at the taxi or real drop-off, not its depot',()=>{
  const finishing:Point=[24.81,37.83];
  const vehicles=[taxi('idle'),taxi('busy',{position:remote,status:'TO_DROPOFF',dropoff:finishing}),taxi('off'),taxi('invalid',{status:'TO_DROPOFF',dropoff:home,routeInvalid:true}),taxi('far',{status:'TO_DROPOFF',dropoff:remote})];
  const markets=suppliedPassengerMarkets(vehicles,new Set(['idle']),{busy:3600,invalid:3600,far:3600},100);
  expect(markets).toHaveLength(2);
  expect(markets.find(r=>r.position===home)).toMatchObject({available:1,idleSupply:1});
  expect(markets.find(r=>r.position===finishing)).toMatchObject({available:.5,idleSupply:0});
 });
 it('does not predict near-term demand for a driver about to finish their shift',()=>{
  expect(suppliedPassengerMarkets([taxi('busy',{status:'TO_DROPOFF',dropoff:home})],new Set(),{busy:100},100)).toEqual([]);
 });
 it('samples genuine profiles compatible with owned vehicles without altering an existing booking',()=>{
  const fleet=[{vehicleSeats:4}];
  let accepted=0;
  for(let i=0;i<60;i++){
   const job={id:'request-'+i,pickup:home,tripType:'local' as const,pickupPlaceKind:'airport' as const};
   const profile=profileForOwnedFleet(job,Date.UTC(2026,6,1,10),fleet);
   if(profile){accepted++;expect(passengerCompatible(fleet[0],profile)).toBe(true);}
   expect(profileForOwnedFleet(job,Date.UTC(2026,6,1,10),fleet)).toEqual(profile);
   expect(profileForOwnedFleet(job,Date.UTC(2026,6,1,10),[])).toBeNull();
  }
  expect(accepted).toBeGreaterThan(45);
 });
});

function roads(disconnected=false){
 const nodes=new Map<string,Point>([
  ['a',[23.73,37.96]],['b',[23.737,37.96]],['c',[23.744,37.96]],
  ['d',[23.751,37.96]],['e',[23.758,37.96]],['f',[23.765,37.96]],
 ]);
 const edges:RoadGraph['edges']=new Map([...nodes.keys()].map(id=>[id,[]]));
 const discovered=new Set<string>();
 const both=(a:string,b:string,id:string)=>{discovered.add(id);for(const [from,to] of [[a,b],[b,a]])edges.get(from)!.push({to,id,meters:meters(nodes.get(from)!,nodes.get(to)!),speedKph:40});};
 both('a','b','ab');both('c','d','cd');both('e','f','ef');
 if(!disconnected){both('b','c','bc');both('d','e','de');}
 return {graph:{nodes,edges,nodeKeys:[...nodes.keys()]},discovered};
}
const stats=()=>({routeChecks:0,excludedPairs:0,candidatePairs:0,budgetExhausted:false});
describe('P0.8 bounded real-road booking generation',()=>{
 it('prefers accessible origin and destination stops and validates their actual road route',()=>{
  const {graph,discovered}=roads(),s=stats();
  const result=createPassengerRequest(graph,discovered,home,1000,1,new Set(graph.nodeKeys),new Set(),['a'],{preferredDropoffStops:['f'],stats:s,random:()=>.5});
  expect(result?.pickup).toEqual(graph.nodes.get('a'));
  expect(result?.dropoff).toEqual(graph.nodes.get('f'));
  expect(result?.tripDistanceMeters).toBeGreaterThan(3000);
  expect(s.routeChecks).toBe(1);
 });
 it('excludes both directions of an existing ride without starting redundant route searches',()=>{
  const {graph,discovered}=roads(),s=stats(),a=graph.nodes.get('a')!,b=graph.nodes.get('b')!;
  expect(createPassengerRequest(graph,discovered,home,1000,1,new Set(['a','b']),new Set([passengerPairKey(a,b),passengerPairKey(b,a)]),[],{stats:s,random:()=>.5})).toBeNull();
  expect(s.routeChecks).toBe(0);expect(s.excludedPairs).toBe(2);
 });
 it('stays within a strict route budget even with disconnected discovered roads',()=>{
  const {graph,discovered}=roads(true),s=stats();
  // These eligible stops each have a legal outgoing road, but belong to different components.
  const result=createPassengerRequest(graph,discovered,home,1000,1,new Set(['a','c','e']),new Set(),[],{maxRouteAttempts:3,stats:s,random:()=>.5});
  expect(result).toBeNull();expect(s.routeChecks).toBe(3);expect(s.budgetExhausted).toBe(true);
 });
 it('never fabricates an undiscovered connector to reach a preferred destination',()=>{
  const {graph,discovered}=roads();discovered.delete('bc');
  const result=createPassengerRequest(graph,discovered,home,1000,1,new Set(['a','f']),new Set(),['a'],{preferredDropoffStops:['f'],random:()=>.5});
  expect(result).toBeNull();
 });
});
