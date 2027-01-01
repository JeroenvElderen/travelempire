import {describe,expect,it} from 'vitest';
import {roadAlignedPosition,positionOnTravelledRoute,staleMotion} from './vehicleMotion';
import type {Taxi,Point} from '../simulation/taxi';
const a:Point=[0,0],b:Point=[.001,0],c:Point=[.001,.001];
const vehicle=(overrides:Partial<Taxi>={}):Taxi=>({id:'x',name:'Explorer',driver:'Autonomous',kind:'explorer',status:'EXPLORING',path:[a,b,c],edgeIds:['ab','bc'],position:a,leg:0,distanceIntoLeg:0,fare:0,completed:0,...overrides});
describe('confirmed vehicle positions never forecast a backwards jump',()=>{
 it('renders the actual end of a completed route, not the start of its last edge',()=>{
  expect(roadAlignedPosition(vehicle({position:c,leg:2,distanceIntoLeg:0}))).toEqual(c);
 });
 it('never interpolates backwards to an older same-route tick',()=>{
  const later=vehicle({position:[.001,.0005],leg:1,distanceIntoLeg:55});
  const older=vehicle({position:b,leg:1,distanceIntoLeg:0});
  expect(staleMotion(later,older)).toBe(true);
  expect(positionOnTravelledRoute(later,older,.5)).toEqual(later.position);
 });
 it('interpolates along the actual corner instead of crossing it diagonally',()=>{
  const start=vehicle(),end=vehicle({position:c,leg:2});
  const middle=positionOnTravelledRoute(start,end,.5);
  expect(middle[0]).toBeCloseTo(b[0],8);expect(middle[1]).toBeCloseTo(b[1],8);
 });
});
