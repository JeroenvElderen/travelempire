import {describe,expect,it} from 'vitest';
import {brakingEnvelope,cornerSpeedMps,drivingDynamics,integrateLegMotion} from './vehicleDynamics';
import {advanceTaxi,roadSpeedKph,speedForDirectedEdge,tickTaxi,type Point,type Taxi,type RoadGraph} from './taxi';
import {parsePostedSpeedKph,importedRoadSpeedKph} from '../data/hardcodedSpeedLimits';
import {acceleratedMotionFraction} from '../components/vehicleMotion';
const profile=drivingDynamics({});
const a:Point=[0,0],b:Point=[.009,0],c:Point=[.009,.009],d:Point=[.018,0];
const firstId='10:1:2',nextId='20:2:3';
function graph(points:Point[],speeds:number[]):RoadGraph{
 const nodes=new Map(points.map((p,i)=>[String(i+1),p]));
 const edges:RoadGraph['edges']=new Map();
 for(let i=0;i<points.length-1;i++){
  const from=String(i+1),to=String(i+2),id=i===0?firstId:nextId;
  edges.set(from,[...(edges.get(from)??[]),{id,to,meters:1000,speedKph:speeds[i]}]);
  edges.set(to,[...(edges.get(to)??[]),{id,to:from,meters:1000,speedKph:speeds[i]}]);
 }
 return {nodes,edges,nodeKeys:[...nodes.keys()]};
}
const vehicle=(path:Point[],overrides:Partial<Taxi>={}):Taxi=>({
 id:'e',name:'Explorer',kind:'explorer',driver:'Driver',status:'EXPLORING',
 position:path[0],path,edgeIds:path.length>2?[firstId,nextId]:[firstId],
 leg:0,distanceIntoLeg:0,speedKph:0,fare:0,completed:0,...overrides
});
describe('posted and directional road speeds',()=>{
 it('uses explicit limits, supports mph, and falls back for unknown values',()=>{
  expect(parsePostedSpeedKph('30 mph')).toBeCloseTo(48.28032);
  expect(parsePostedSpeedKph('walk')).toBe(5);
  expect(parsePostedSpeedKph('DE:urban')).toBeUndefined();
  expect(parsePostedSpeedKph('50 @ (07:00-17:00)')).toBeUndefined();
  expect(roadSpeedKph({highway:'motorway',maxspeed:'80'})).toBe(80);
  expect(roadSpeedKph({highway:'primary'})).toBe(90);
  expect(importedRoadSpeedKph({highway:'residential',speed:50,speedForward:30,speedBackward:20},true)).toBe(30);
  expect(importedRoadSpeedKph({highway:'residential',speed:50,speedForward:30,speedBackward:20},false)).toBe(20);
 });
 it('uses the specific direction when a two-way road has different posted limits',()=>{
  const g=graph([a,b],[80]);g.edges.get('2')![0].speedKph=20;
  expect(speedForDirectedEdge(g,firstId,a,b)).toBe(80);
  expect(speedForDirectedEdge(g,firstId,b,a)).toBe(20);
  const reverse=advanceTaxi(vehicle([b,a]),g,20);
  expect(reverse.taxi.speedKph).toBeCloseTo(20);
 });
});
describe('continuous vehicle dynamics',()=>{
 it('accelerates smoothly from rest instead of jumping to the limit',()=>{
  const g=graph([a,b],[100]),v=vehicle([a,b]);
  const first=advanceTaxi(v,g,1);
  expect(first.taxi.speedKph).toBeCloseTo(profile.acceleration*3.6);
  expect(first.distanceMeters).toBeCloseTo(profile.acceleration/2);
  const second=advanceTaxi(first.taxi,g,1);
  expect(second.taxi.speedKph).toBeGreaterThan(first.taxi.speedKph!);
  expect(second.distanceMeters).toBeGreaterThan(first.distanceMeters);
  const cruise=advanceTaxi(second.taxi,g,25);
  expect(cruise.taxi.speedKph).toBeLessThanOrEqual(100);
 });
 it('integrates an interval equivalently in many uneven pieces including braking',()=>{
  const once=integrateLegMotion(6,25,0,180,60,profile);
  let speed=6,remaining=180,time=0;for(const dt of [0.2,0.7,1.4,2.1,5.6,50]){
   if(remaining<=1e-5)break;
   const part=integrateLegMotion(speed,25,0,remaining,dt,profile);
   speed=part.speed;remaining-=part.distance;time+=part.seconds;
  }
  expect(once.arrived).toBe(true);expect(remaining).toBeCloseTo(0,6);
  expect(speed).toBeCloseTo(0,6);expect(time).toBeCloseTo(once.seconds,6);
 });
 it('brakes before a right-angle bend, not after the turn',()=>{
  const g=graph([a,b,c],[90,90]),length=1001.88;
  const current=vehicle([a,b,c],{position:[b[0]-100/111320,0],distanceIntoLeg:length-100,speedKph:90});
  const first=advanceTaxi(current,g,3);
  expect(first.taxi.leg).toBe(0);
  expect(first.taxi.speedKph).toBeLessThan(90);
  expect(cornerSpeedMps(a,b,c)*3.6).toBeLessThan(30);
  let moving=first.taxi;
  for(let i=0;i<200&&moving.leg===0;i++)moving=advanceTaxi(moving,g,.1).taxi;
  expect(moving.leg).toBe(1);
  expect(moving.speedKph).toBeLessThanOrEqual(cornerSpeedMps(a,b,c)*3.6+profile.acceleration*.1*3.6+.001);
 });
 it('looks ahead to a lower speed on a later straight segment and stops at the destination',()=>{
  const g=graph([a,b,d],[90,20]),length=1001.88;
  let moving=vehicle([a,b,d],{position:[b[0]-100/111320,0],distanceIntoLeg:length-100,speedKph:90});
  expect(brakingEnvelope(20/3.6,100,profile.braking)*3.6).toBeGreaterThan(90);
  for(let i=0;i<200&&moving.leg===0;i++)moving=advanceTaxi(moving,g,.1).taxi;
  expect(moving.leg).toBe(1);
  expect(moving.speedKph).toBeLessThanOrEqual(20.001);
  const arriving=advanceTaxi(moving,g,300);
  expect(arriving.taxi.position).toEqual(d);
  expect(arriving.taxi.speedKph).toBe(0);
 });
 it('brakes to a full stop at the next real junction for an operational stop',()=>{
  const g=graph([a,b,d],[100,100]);
  const result=tickTaxi(vehicle([a,b,d],{explorationStopPending:true,speedKph:50,discoveryEdgeIds:[firstId,nextId]}),g,120);
  expect(result.taxi.position).toEqual(b);
  expect(result.taxi.speedKph).toBe(0);
  expect(result.taxi.status).toBe('IDLE');
  expect(result.discovered).toEqual([firstId]);
 });
 it('applies weather as a lower speed target while preserving real elapsed time',()=>{
  const g=graph([a,b],[80]);
  const slow=advanceTaxi(vehicle([a,b]),g,20,Date.UTC(2026,0,1),.5);
  expect(slow.taxi.speedKph).toBeCloseTo(40);
  expect(slow.distanceMeters).toBeGreaterThan(150);
 });
 it('interpolates confirmed accelerated and braked positions monotonically without extrapolation',()=>{
  const start=vehicle([a,b]),fast={...start,speedKph:30};
  expect(acceleratedMotionFraction(start,fast,.5)).toBeCloseTo(.25);
  expect(acceleratedMotionFraction(fast,start,.5)).toBeCloseTo(.75);
  expect(acceleratedMotionFraction(start,fast,2)).toBe(1);
  expect(acceleratedMotionFraction(start,fast,-1)).toBe(0);
 });
});