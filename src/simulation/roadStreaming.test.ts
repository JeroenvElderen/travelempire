import {describe,expect,it} from 'vitest';
import {advanceTaxi,roadSegmentLoaded,speedForEdge,tickTaxi,type Point,type RoadGraph,type Taxi} from './taxi';
import {vehicleActivity} from './vehicleActivity';
const a:Point=[0,0],b:Point=[.001,0],c:Point=[.002,0];
const graph=():RoadGraph=>({nodes:new Map([['1',a],['2',b]]),nodeKeys:['1','2'],edges:new Map([
 ['1',[{id:'10:1:2',to:'2',meters:111,speedKph:50,highway:'residential'}]]
])});
const taxi=(overrides:Partial<Taxi>={}):Taxi=>({
 id:'e',name:'Explorer',kind:'explorer',driver:'Driver',status:'EXPLORING',
 position:a,path:[a,b,c],edgeIds:['10:1:2','20:2:3'],leg:0,distanceIntoLeg:0,
 discoveryEdgeIds:['10:1:2','20:2:3'],fare:0,completed:0,...overrides
});
describe('vehicle movement across streamed road data',()=>{
 it('stops at the last loaded junction, preserves its route, and resumes after the exact segment merges',()=>{
  const g=graph(),v=taxi();
  expect(roadSegmentLoaded(g,'20:2:3')).toBe(false);
  const first=tickTaxi(v,g,60);
  expect(first.taxi.position).toEqual(b);
  expect(first.taxi.status).toBe('EXPLORING');
  expect(first.taxi.leg).toBe(1);
  expect(first.taxi.edgeIds).toEqual(v.edgeIds);
  expect(first.taxi.waitingForRoadData).toBe(true);
  expect(first.discovered).toEqual(['10:1:2']);
  expect(vehicleActivity(first.taxi).label).toBe('Waiting for road data');
  g.nodes.set('3',c);g.nodeKeys.push('3');
  g.edges.set('2',[{id:'20:2:3',to:'3',meters:111,speedKph:25}]);
  expect(roadSegmentLoaded(g,'20:2:3')).toBe(true);
  expect(speedForEdge(g,'20:2:3')).toBe(25);
  const next=tickTaxi(first.taxi,g,60);
  expect(next.taxi.position).toEqual(c);
  expect(next.taxi.waitingForRoadData).toBeUndefined();
  expect(next.discovered).toEqual(['10:1:2','20:2:3']);
 });
 it('never moves a reloaded save halfway along an unloaded road until that edge is available',()=>{
  const g=graph(),v=taxi({position:[.0015,0],leg:1,distanceIntoLeg:55.66,
   lastRoadFrom:'1',lastRoadTo:'2',lastRoadId:'10:1:2'});
  const stopped=advanceTaxi(v,g,60);
  expect(stopped.distanceMeters).toBe(0);
  expect(stopped.taxi.position).toEqual(v.position);
  expect(stopped.taxi.distanceIntoLeg).toBe(v.distanceIntoLeg);
  expect(stopped.waitingForRoadData).toBe(true);
  g.nodes.set('3',c);g.nodeKeys.push('3');
  g.edges.set('2',[{id:'20:2:3',to:'3',meters:111,speedKph:30}]);
  const resumed=advanceTaxi(stopped.taxi,g,60);
  expect(resumed.taxi.position).toEqual(c);
  expect(resumed.crossed).toEqual(['20:2:3']);
 });
 it('uses the newly streamed speed without resetting the stable graph identity',()=>{
  const g=graph();expect(speedForEdge(g,'10:1:2')).toBe(50);
  expect(speedForEdge(g,'20:2:3')).toBe(50);
  g.nodes.set('3',c);g.nodeKeys.push('3');
  g.edges.set('2',[{id:'20:2:3',to:'3',meters:111,speedKph:90}]);
  expect(speedForEdge(g,'20:2:3')).toBe(90);
 });
});