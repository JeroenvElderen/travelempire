import {describe,expect,it} from 'vitest';
import {advanceTaxi,createPassengerRequest,passengerPairKey,pricedPassengerFare,tickTaxi,
 type Point,type RoadGraph,type Taxi} from './taxi';

const A:Point=[23.9,37.9], B:Point=[23.903,37.9], C:Point=[23.905,37.9];
const ka='23.900000,37.900000',kb='23.903000,37.900000',kc='23.905000,37.900000';
const graph:RoadGraph={
 nodes:new Map([[ka,A],[kb,B],[kc,C]]),nodeKeys:[ka,kb,kc],
 edges:new Map([
  [ka,[{to:kb,id:'ab',meters:264,speedKph:30,highway:'residential'}]],
  [kb,[{to:ka,id:'ab',meters:264,speedKph:30,highway:'residential'},
       {to:kc,id:'bc',meters:176,speedKph:30,highway:'residential'}]],
  [kc,[{to:kb,id:'bc',meters:176,speedKph:30,highway:'residential'}]]
 ])
};
const purple=new Set(['ab','bc']);
describe('actual-distance fare and repeated passenger routes',()=>{
 it('reprices at pickup from the actual passenger route instead of a stale quote',()=>{
  const assigned:Taxi={
   id:'taxi-1',kind:'taxi',name:'Taxi',driver:'Driver',position:A,
   status:'TO_PICKUP',path:[A,B],edgeIds:['ab'],leg:0,distanceIntoLeg:0,
   pickup:B,dropoff:C,fare:20,jobSurgeMultiplier:1.25,
   activeJobId:'unique-passenger-job',completed:0
  };
  const pickedUp=tickTaxi(assigned,graph,120,purple);
  expect(pickedUp.taxi.status).toBe('TO_DROPOFF');
  expect(pickedUp.taxi.jobDistanceMeters).toBeGreaterThan(150);
  expect(pickedUp.taxi.jobDistanceMeters).toBeLessThan(200);
  expect(pickedUp.taxi.fare).toBe(
   pricedPassengerFare(pickedUp.taxi.jobDistanceMeters!,1.25));
  expect(pickedUp.taxi.fare).toBeLessThan(10);
  expect(pickedUp.earned).toBe(0);
  const arrived=tickTaxi(pickedUp.taxi,graph,120,purple);
  expect(arrived.finished).toBe(true);
  expect(arrived.earned).toBe(pickedUp.taxi.fare);
  expect(arrived.taxi.status).toBe('IDLE');
  expect(arrived.taxi.activeJobId).toBeUndefined();
 });
 it('integrates a longer elapsed interval just like several shorter steps on the same route',()=>{
  const at=Date.UTC(2026,10,1,1);
  const taxi:Taxi={id:'time-budget',kind:'taxi',name:'Taxi',driver:'Driver',position:A,
   status:'TO_PICKUP',path:[A,B,C],edgeIds:['ab','bc'],leg:0,distanceIntoLeg:0,
   pickup:C,fare:0,completed:0};
  const once=advanceTaxi(taxi,graph,45,at);
  let vehicle=taxi,distance=0;
  const crossed:string[]=[];
  for(let i=0;i<9;i++){
   const step=advanceTaxi(vehicle,graph,5,at);
   vehicle=step.taxi;distance+=step.distanceMeters;crossed.push(...step.crossed);
  }
  expect(once.distanceMeters).toBeGreaterThan(300);
  expect(once.distanceMeters).toBeCloseTo(distance,6);
  expect(once.taxi.leg).toBe(vehicle.leg);
  expect(once.taxi.position[0]).toBeCloseTo(vehicle.position[0],10);
  expect(once.taxi.position[1]).toBeCloseTo(vehicle.position[1],10);
  expect(once.crossed).toEqual(crossed);
  expect(once.crossed).toEqual(['ab']);
 });
 it('ignores invalid and non-positive elapsed intervals without moving the vehicle',()=>{
  const taxi:Taxi={id:'invalid-time',kind:'taxi',name:'Taxi',driver:'Driver',position:A,
   status:'TO_PICKUP',path:[A,B],edgeIds:['ab'],leg:0,distanceIntoLeg:0,fare:0,completed:0};
  for(const seconds of [0,-5,NaN,Infinity,-Infinity]){
   const result=advanceTaxi(taxi,graph,seconds);
   expect(result.taxi).toBe(taxi);
   expect(result.distanceMeters).toBe(0);
   expect(result.crossed).toEqual([]);
  }
 });
 it('does not generate a previously used pickup/dropoff pair again',()=>{
  const excluded=new Set([
   passengerPairKey(A,B),passengerPairKey(B,A),
   passengerPairKey(B,C),passengerPairKey(C,B),
   passengerPairKey(A,C),passengerPairKey(C,A)
  ]);
  expect(createPassengerRequest(graph,purple,A,Date.now(),1,
   new Set([ka,kb,kc]),excluded)).toBeNull();
 });
});
