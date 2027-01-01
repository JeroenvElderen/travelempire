import {describe,expect,it} from 'vitest';
import {createVisibleFrameLoop,markerFrameInterval,withinMarkerViewport,updateDiscoveryIndex} from './mobileRenderPolicy';
import {compileTravelledMotion,sampleTravelledMotion,roadAlignedPosition} from './vehicleMotion';
import type {Taxi,Point} from '../simulation/taxi';
const a:Point=[0,0],b:Point=[.001,0],c:Point=[.001,.001];
const vehicle=(overrides:Partial<Taxi>={}):Taxi=>({id:'v',name:'Explorer',kind:'explorer',driver:'Driver',position:a,status:'EXPLORING',path:[a,b,c],edgeIds:['ab','bc'],leg:0,distanceIntoLeg:0,fare:0,completed:0,...overrides});
describe('mobile render-only performance policy',()=>{
 it('keeps visible and near-edge vehicles attached while culling remote markers',()=>{
  const bounds={west:0,east:1,south:0,north:1};
  expect(withinMarkerViewport([.5,.5],bounds)).toBe(true);
  expect(withinMarkerViewport([1.1,.5],bounds)).toBe(true);
  expect(withinMarkerViewport([1.5,.5],bounds)).toBe(false);
  expect(withinMarkerViewport([.5,-1],bounds)).toBe(false);
 });
 it('handles wrapped world bounds and global zoom safely',()=>{
  const bounds={west:170,east:-170,south:-20,north:20};
  expect(withinMarkerViewport([-175,0],bounds)).toBe(true);
  expect(withinMarkerViewport([175,0],bounds)).toBe(true);
  expect(withinMarkerViewport([0,0],bounds)).toBe(false);
  expect(withinMarkerViewport([-175,0],{west:-250,east:250,south:-90,north:90})).toBe(true);
 });
 it('adapts visual refresh only on mobile',()=>{
  expect(markerFrameInterval(false,200,true)).toBe(0);
  expect(markerFrameInterval(true,3,false)).toBe(32);
  expect(markerFrameInterval(true,60,false)).toBe(50);
  expect(markerFrameInterval(true,3,true)).toBe(50);
 });
 it('does not allocate new discovery sets on ordinary append updates',()=>{
  const known=new Set(['a','b']);
  const result=updateDiscoveryIndex(['a','b'],known,['a','b','c','c']);
  expect(result.known).toBe(known);expect(result.additions).toEqual(['c']);
  expect(result.replaced).toBe(false);expect([...known]).toEqual(['a','b','c']);
 });
 it('rebuilds the discovery index on a restart or changed same-length save',()=>{
  const known=new Set(['a','b']);
  const reset=updateDiscoveryIndex(['a','b'],known,[]);
  expect(reset.replaced).toBe(true);expect(reset.known.size).toBe(0);
  const replace=updateDiscoveryIndex(['a','b'],known,['a','x']);
  expect(replace.replaced).toBe(true);expect(replace.additions).toEqual(['x']);
  expect(replace.known.has('b')).toBe(false);
 });
 it('does no work for the same immutable discovery snapshot',()=>{
  const ids=['a','b'],known=new Set(ids);
  expect(updateDiscoveryIndex(ids,known,ids)).toEqual({known,additions:[],replaced:false});
 });
 it('runs at most one frame, sleeps while idle, and resumes without hidden frames',()=>{
  let visible=true,seq=0,calls=0,keep=true;
  const callbacks=new Map<number,(time:number)=>void>();
  const scheduler={request:(cb:(time:number)=>void)=>{callbacks.set(++seq,cb);return seq;},cancel:(id:number)=>{callbacks.delete(id);}};
  const step=()=>{calls++;return keep;};
  const loop=createVisibleFrameLoop(scheduler,()=>visible,step);
  const fire=()=>{const [id,cb]=[...callbacks][0];callbacks.delete(id);cb(100);};
  loop.wake();loop.wake();expect(callbacks.size).toBe(1);
  fire();expect(calls).toBe(1);expect(callbacks.size).toBe(1);
  visible=false;loop.pause();loop.wake();expect(callbacks.size).toBe(0);
  visible=true;keep=false;loop.wake();fire();expect(calls).toBe(2);expect(callbacks.size).toBe(0);
  loop.dispose();loop.wake();expect(callbacks.size).toBe(0);
 });
 it('compiles only the travelled road legs and samples exact corners and headings',()=>{
  const from=vehicle(),to=vehicle({position:c,leg:2});
  const motion=compileTravelledMotion(from,to);
  expect(motion.points).toEqual([a,b,c]);
  const first=sampleTravelledMotion(motion,.25),last=sampleTravelledMotion(motion,.75);
  expect(first.position[1]).toBe(0);expect(first.heading).toBeCloseTo(90,5);
  expect(last.position[0]).toBe(b[0]);expect(last.heading).toBeCloseTo(0,5);
  expect(sampleTravelledMotion(motion,1).position).toEqual(c);
 });
 it('never draws backwards on a stale snapshot or cuts across unrelated routes',()=>{
  const from=vehicle({position:b,leg:1});
  expect(sampleTravelledMotion(compileTravelledMotion(from,vehicle()),.5).position).toEqual(b);
  const unrelated=vehicle({position:c,path:[c,b,a],edgeIds:['bc','ab']});
  expect(sampleTravelledMotion(compileTravelledMotion(from,unrelated),.5).position).toEqual(c);
 });
 it('handles a stationary snapshot without allocating route-length geometry',()=>{
  const t=vehicle({position:b,leg:1});
  const motion=compileTravelledMotion(t,t);
  expect(motion.points).toHaveLength(1);expect(motion.total).toBe(0);
  expect(sampleTravelledMotion(motion,.5).position).toEqual(b);
 });
 it('keeps the authoritative position for waiting or invalid road states',()=>{
  const p:Point=[.0005,0];
  expect(roadAlignedPosition(vehicle({position:p,waitingForRoadData:true}))).toBe(p);
  expect(roadAlignedPosition(vehicle({position:p,routeInvalid:true}))).toBe(p);
 });
});
