import {describe,expect,it,vi} from 'vitest';
import {tickTaxi,type Point,type RoadGraph,type Taxi} from './taxi';
import {passengerRecoveryAnchor,passengerRecoveryDelay,passengerRecoveryEligible,passengerRecoverySnapshot,samePassengerRecoverySnapshot,passengerRouteIssue} from './passengerRouteRecovery';
import {explorerRecoveryJunction,explorerMovementEligible} from './explorerRecoveryController';
import {shouldAutomaticallyRecover} from './recoveryEligibility';
import {vehicleActivity} from './vehicleActivity';
const a:Point=[0,0],b:Point=[.001,0],c:Point=[.002,0];
const fixture=():RoadGraph=>({nodes:new Map([['1',a],['2',b],['3',c]]),nodeKeys:['1','2','3'],edges:new Map([
 ['1',[{id:'10:1:2',to:'2',meters:111,speedKph:50}]],
 ['2',[{id:'10:1:2',to:'1',meters:111,speedKph:50},{id:'20:2:3',to:'3',meters:111,speedKph:50}]]
])});
const taxi=(overrides:Partial<Taxi>={}):Taxi=>({
 id:'t',name:'Taxi',driver:'Driver',kind:'taxi',status:'TO_PICKUP',
 position:a,path:[a,b],edgeIds:['10:1:2'],leg:0,distanceIntoLeg:0,
 pickup:b,dropoff:c,activeJobId:'job-1',fare:20,completed:0,...overrides
});
describe('P0.6 safe stuck vehicle recovery',()=>{
 it('keeps a pickup and fare when onward discovery data is not available, then retries',()=>{
  vi.useFakeTimers();vi.setSystemTime(100000);
  try{
   const g=fixture(),purple=new Set(['10:1:2']);
   const hold=tickTaxi(taxi(),g,60,purple);
   expect(hold.taxi.position).toEqual(b);
   expect(hold.taxi.activeJobId).toBe('job-1');
   expect(hold.taxi.status).toBe('TO_PICKUP');
   expect(hold.earned).toBe(0);
   expect(hold.taxi.pickupRouteRetryAt).toBe(115000);
   expect(vehicleActivity(hold.taxi).label).toBe('Waiting for passenger route');
   expect(passengerRouteIssue(hold.taxi)).toBeNull();
   purple.add('20:2:3');
   expect(tickTaxi(hold.taxi,g,1,purple).taxi.status).toBe('TO_PICKUP');
   vi.setSystemTime(115001);
   const resumed=tickTaxi(hold.taxi,g,1,purple);
   expect(resumed.taxi.status).toBe('TO_DROPOFF');
   expect(resumed.taxi.activeJobId).toBe('job-1');
   expect(resumed.taxi.path[0]).toEqual(b);
   expect(resumed.taxi.pickupRouteRetryAt).toBeUndefined();
  }finally{vi.useRealTimers();}
 });
 it('holds a blocked passenger turn at the actual junction and uses the incoming road',()=>{
  const g=fixture(),t=taxi({status:'TO_DROPOFF',pickup:a,dropoff:a,
   path:[a,b,a],edgeIds:['10:1:2','10:1:2'],jobDrivenMeters:25});
  const result=tickTaxi(t,g,60,new Set(['10:1:2','20:2:3']));
  expect(result.taxi.position).toEqual(b);
  expect(result.taxi.activeJobId).toBe('job-1');
  expect(result.taxi.routeInvalid).toBe(true);
  expect(result.taxi.jobDrivenMeters).toBeGreaterThan(100);
  expect(result.earned).toBe(0);
  expect(passengerRecoveryAnchor(g,result.taxi)).toMatchObject({fromNode:'1',toNode:'2',edgeId:'10:1:2'});
 });
 it('never pays out a corrupted or wrong-destination saved passenger itinerary',()=>{
  const g=fixture();
  for(const t of [taxi({status:'TO_DROPOFF',path:[],edgeIds:[]}),taxi({status:'TO_DROPOFF',position:a,leg:1}),taxi({status:'TO_DROPOFF',dropoff:[1,1]})]){
   const result=tickTaxi(t,g,60);
   expect(result.earned).toBe(0);expect(result.finished).toBe(false);expect(result.taxi.activeJobId).toBe('job-1');
  }
 });
 it('rejects a blocked mid-road one-way mismatch without moving or dropping the mission',()=>{
  const p:Point=[.0017,0],g=fixture();
  const t=taxi({kind:'explorer',status:'EXPLORING',position:p,path:[c,b],edgeIds:['20:2:3'],distanceIntoLeg:33,discoveryEdgeIds:['20:2:3']});
  const result=tickTaxi(t,g,60);
  expect(result.taxi.position).toEqual(p);expect(result.taxi.edgeIds).toEqual(t.edgeIds);
  expect(result.taxi.routeInvalid).toBe(true);expect(result.discovered).toEqual([]);
 });
 it('does not count missing road tiles, ferries or operational waits as passenger or explorer stalls',()=>{
  for(const t of [taxi({waitingForRoadData:true}),taxi({recoveryPending:true}),taxi({shiftParked:true}),taxi({restStopId:'hotel:1'})])
   expect(passengerRecoveryEligible(t,100)).toBe(false);
  expect(explorerMovementEligible(taxi({kind:'explorer',status:'EXPLORING',waitingForRoadData:true}),100,90)).toBe(false);
  expect(shouldAutomaticallyRecover(taxi({status:'RETURNING',path:[],edgeIds:[],waitingForRoadData:true,energyRemaining:30}),500000)).toBe(false);
 });
 it('uses exponential retry backoff with a two-minute maximum',()=>{
  expect([1,2,3,4,50].map(passengerRecoveryDelay)).toEqual([15000,30000,60000,120000,120000]);
 });
 it('rejects stale worker replies after travel, route replacement or new booking',()=>{
  const t=taxi(),snapshot=passengerRecoverySnapshot(t);
  expect(samePassengerRecoverySnapshot(t,snapshot)).toBe(true);
  expect(samePassengerRecoverySnapshot({...t,position:[.000001,0]},snapshot)).toBe(false);
  expect(samePassengerRecoverySnapshot({...t,edgeIds:['different']},snapshot)).toBe(false);
  expect(samePassengerRecoverySnapshot({...t,activeJobId:'new'},snapshot)).toBe(false);
  expect(samePassengerRecoverySnapshot({...t,dropoff:a,pickup:c},snapshot)).toBe(false);
 });
 it('requires an exact safe purple junction for explorer recovery',()=>{
  const g=fixture(),purple=new Set(['10:1:2','20:2:3']);
  const t=taxi({kind:'explorer',status:'EXPLORING',position:b,path:[b,c],edgeIds:['20:2:3'],
   lastRoadFrom:'1',lastRoadTo:'2',lastRoadId:'10:1:2'});
  expect(explorerRecoveryJunction(g,t,purple)).toBe('2');
  expect(explorerRecoveryJunction(g,t,new Set(['10:1:2']))).toBeNull();
  expect(explorerRecoveryJunction(g,{...t,position:[.00101,0]},purple)).toBeNull();
  expect(explorerRecoveryJunction(g,{...t,distanceIntoLeg:1},purple)).toBeNull();
 });
});
