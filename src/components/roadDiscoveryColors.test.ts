import {describe,expect,it} from 'vitest';
import {ROAD_DISCOVERY_COLORS,undiscoveredRoads,visibleUndiscoveredRoadLimit} from './roadDiscoveryColors';
import {diffVisibleRoads,withRoadFeatureId} from './purpleRoadDiff';
const road=(id:string,tunnel=false)=>withRoadFeatureId({type:'Feature',properties:{roadId:id,tunnel},geometry:{type:'LineString',coordinates:[[23.72,37.98],[23.721,37.981]]}});
describe('original road discovery colours',()=>{
 it('uses the original red and royal blue palette',()=>{
  expect(ROAD_DISCOVERY_COLORS).toEqual({undiscovered:'#B34B5A',discovered:'#2563EB'});
 });
 it('removes just-discovered roads from the red source without changing unrelated roads',()=>{
  const visible=new Map([['a',road('a')],['b',road('b',true)]]);
  const before=undiscoveredRoads(visible,new Set());
  const after=undiscoveredRoads(visible,new Set(['b']));
  expect(diffVisibleRoads(before,after)).toEqual({add:[],remove:['b']});
  expect(after.get('a')).toBe(visible.get('a'));
  expect(visible.size).toBe(2);
 });
 it('honours saved discoveries after a viewport reload and restores red on a discovery reset',()=>{
  const visible=new Map([['a',road('a')],['b',road('b')]]);
  const restored=undiscoveredRoads(visible,new Set(['a','offscreen']));
  expect([...restored.keys()]).toEqual(['b']);
  const reset=undiscoveredRoads(visible,new Set());
  expect(diffVisibleRoads(restored,reset)).toEqual({add:[visible.get('a')],remove:[]});
 });
 it('caps preview geometry and can hide it without capping discoveries',()=>{
  expect(visibleUndiscoveredRoadLimit(13,true,true)).toBe(6000);
  expect(visibleUndiscoveredRoadLimit(13,false,true)).toBe(12000);
  expect(visibleUndiscoveredRoadLimit(8,true,true)).toBe(0);
  expect(visibleUndiscoveredRoadLimit(17,false,false)).toBe(0);
 });
});
