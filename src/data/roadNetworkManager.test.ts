import {describe,expect,it} from 'vitest';
import {RoadNetworkManager} from './roadNetworkManager';
import {localRegionId} from './osmRoadSource';

type LoaderHarness={
 loaded:Set<string>;available:Set<string>;queued:Set<string>;queue:string[];
 tileSize:number;pump:()=>void;
};
function harness(){
 const manager=new RoadNetworkManager(()=>{},()=>{});
 const state=manager as unknown as LoaderHarness;
 state.tileSize=0.1;
 state.pump=()=>{}; // Inspect scheduling without opening network requests or web workers.
 return{manager,state};
}
describe('automatic explorer expansion across road tile boundaries',()=>{
 it('requests adjacent tiles when the explorer is idle inside an already loaded tile',()=>{
  const {manager,state}=harness();
  state.loaded.add('240_380');
  state.available=new Set(['240_380','241_380','239_380','245_380']);
  const requested=manager.considerExplorerExpansion([[24.05,38.05]]);
  expect(requested).toBe(2);
  expect(state.queue).toContain('241_380');
  expect(state.queue).toContain('239_380');
  expect(state.queue).not.toContain('245_380');
  manager.dispose();
 });
 it('never synthesizes nonexistent tiles or jumps to a disconnected island',()=>{
  const {manager,state}=harness();
  state.loaded.add('240_380');
  state.available=new Set(['240_380','245_380','240_382']);
  expect(manager.considerExplorerExpansion([[24.05,38.05]])).toBe(0);
  expect(state.queue).toHaveLength(0);
  manager.dispose();
 });
 it('continues into the next ring once the first adjacent tile is loaded',()=>{
  const {manager,state}=harness();
  state.loaded.add('240_380');
  state.loaded.add('241_380');
  state.available=new Set(['240_380','241_380','242_380']);
  expect(manager.considerExplorerExpansion([[24.05,38.05]])).toBe(1);
  expect(state.queue).toEqual(['242_380']);
  expect(manager.considerExplorerExpansion([[24.05,38.05]])).toBe(0);
  manager.dispose();
 });
});

describe('live real street coverage when the original archive is missing',()=>{
 function liveHarness(){
  const {manager,state}=harness();
  const live=state as LoaderHarness&{initialized:boolean;completeAvailable:Set<string>};
  live.initialized=true;live.completeAvailable=new Set();
  return {manager,state:live};
 }
 it('does not mistake the partial starter archive for complete vehicle coverage',()=>{
  const {manager,state}=liveHarness();
  state.available.add('237_379');state.loaded.add('237_379');
  const p:[number,number]=[23.701,37.971];
  expect(manager.considerEssentialLocations([p])).toBe(1);
  expect(state.queue).toEqual(['local:'+localRegionId(p)]);
  expect(manager.considerEssentialLocations([p])).toBe(0);
  manager.dispose();
 });
 it('requests missing actual streets in a street-level view, not a countrywide view',()=>{
  const {manager,state}=liveHarness();
  manager.considerViewport(20,25,35,40);
  expect(state.queue).toEqual([]);
  manager.considerViewport(23.69,23.73,37.96,37.99);
  expect(state.queue.length).toBeGreaterThan(1);
  expect(state.queue.every(id=>id.startsWith('local:'))).toBe(true);
  manager.dispose();
 });
 it('prefers a complete static package over an API request',()=>{
  const {manager,state}=liveHarness();
  state.available.add('237_379');state.completeAvailable.add('237_379');
  expect(manager.considerEssentialLocations([[23.701,37.971]])).toBe(1);
  expect(state.queue).toEqual(['237_379']);
  manager.dispose();
 });
 it('requests a neighbouring live cell for a stuck explorer',()=>{
  const {manager,state}=liveHarness();
  const p:[number,number]=[23.701,37.971];state.loaded.add('local:'+localRegionId(p));
  expect(manager.considerExplorerExpansion([p])).toBe(1);
  expect(state.queue[0]).toMatch(/^local:/);
  expect(state.queue[0]).not.toBe('local:'+localRegionId(p));
  manager.dispose();
 });
});

describe('continuous live route streaming and queue priority',()=>{
 function live(){
  const {manager,state}=harness();
  const extended=state as LoaderHarness&{initialized:boolean;completeAvailable:Set<string>;priority:Map<string,number>;coverageCounts:Map<string,number>};
  extended.initialized=true;extended.completeAvailable=new Set();
  return {manager,state:extended};
 }
 it('promotes an already queued viewport cell when a vehicle needs it',()=>{
  const {manager,state}=live(),p:[number,number]=[23.701,37.971];
  const id='local:'+localRegionId(p);
  manager.considerViewport(23.699,23.703,37.969,37.973);
  expect(state.queued.has(id)).toBe(true);
  expect(state.priority.get(id)).toBeGreaterThan(0);
  manager.considerEssentialLocations([p]);
  expect(state.priority.get(id)).toBeLessThan(0);
  expect(state.queue[0]).toBe(id);
  expect(state.queue.filter(k=>k===id)).toHaveLength(1);
  manager.dispose();
 });
 it('loads live cells along an actual upcoming route outside the bundled archive',()=>{
  const {manager,state}=live();
  expect(manager.considerRoute([[.001,.001],[.06,.001]])).toBeGreaterThan(0);
  expect(state.queue).toContain('local:0_0');
  expect(state.queue).toContain('local:1_0');
  expect(state.queue).toContain('local:2_0');
  expect(state.queue.every(k=>k.startsWith('local:'))).toBe(true);
  manager.dispose();
 });
 it('requests a live fallback when a saved edge is missing from an older loaded static package',()=>{
  const {manager,state}=live();
  state.available.add('0_0');state.completeAvailable.add('0_0');state.loaded.add('0_0');
  manager.considerRoute([[.001,.001],[.002,.001]],['10:1:2']);
  expect(state.queue).toContain('local:0_0');
  expect(state.priority.get('local:0_0')).toBeLessThan(0);
  manager.dispose();
 });
 it('expands beyond the original cross of five loaded live cells and does not expand from an empty ocean tile',()=>{
  const {manager,state}=live();
  for(const id of ['0_0','1_0','-1_0','0_1','0_-1'])state.loaded.add('local:'+id);
  expect(manager.considerExplorerExpansion([[.01,.01]])).toBe(1);
  expect(state.queue[0]).not.toMatch(/^local:(0_0|1_0|-1_0|0_1|0_-1)$/);
  manager.dispose();
  const empty=live();empty.state.loaded.add('local:0_0');empty.state.coverageCounts.set('local:0_0',0);
  expect(empty.manager.considerExplorerExpansion([[.01,.01]])).toBe(0);
  empty.manager.dispose();
 });
});