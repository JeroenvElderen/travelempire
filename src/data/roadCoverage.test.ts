import {describe,expect,it} from 'vitest';
import {connectedCoverageFrontier,routeCoverageCells} from './roadCoverage';
describe('bounded continuous road coverage',()=>{
 it('traverses every narrow high-latitude cell rather than sampling every 3km',()=>{
  expect(routeCoverageCells([[.001,80.011],[.099,80.011]],.02,6000,40)).toEqual(['0_4000','1_4000','2_4000','3_4000','4_4000']);
 });
 it('includes both touching cells when the route passes through a tile corner',()=>{
  const cells=routeCoverageCells([[.01,.01],[.03,.03]],.02);
  expect(new Set(cells)).toEqual(new Set(['0_0','1_0','0_1','1_1']));
 });
 it('bounds path lookahead and crosses the antimeridian without loading the entire world',()=>{
  expect(routeCoverageCells([[.001,.001],[10,.001]],.02,1000,3)).toEqual(['0_0']);
  expect(routeCoverageCells([[179.99,.001],[-179.99,.001]],.02,6000,8)).toEqual(['8999_0','-9000_0']);
  expect(routeCoverageCells([[NaN,0],[1,1]],.02)).toEqual([]);
 });
 it('continues from a ring of loaded neighbouring cells while remaining geographically bounded',()=>{
  const covered=new Set(['0_0','1_0','-1_0','0_1','0_-1']);
  const next=connectedCoverageFrontier('0_0',.02,cell=>covered.has(cell),cell=>!covered.has(cell),3);
  expect(next).toContain('2_0');expect(next).toContain('-1_-1');
  expect(next).not.toContain('3_0');
  expect(connectedCoverageFrontier('0_0',.02,()=>false,()=>false)).toEqual([]);
 });
});