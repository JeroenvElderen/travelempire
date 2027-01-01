import {describe,expect,it,vi} from 'vitest';
import {COMPANY_STORAGE_KEY} from './company';
import {finishPendingGameRestart,PENDING_GAME_RESTART,queueGameRestart} from './gameRestart';
function testStorage(values:Record<string,string>){
 const data=new Map(Object.entries(values));
 return {
  get length(){return data.size;},
  key:(i:number)=>[...data.keys()][i]??null,
  getItem:(key:string)=>data.get(key)??null,
  setItem:(key:string,value:string)=>{data.set(key,value);},
  removeItem:(key:string)=>{data.delete(key);},
 };
}
describe('restart local game',()=>{
 it('does nothing on normal startup',async()=>{
  const storage=testStorage({[COMPANY_STORAGE_KEY]:'{"id":"old"}','travelempire.fleet.v0.8.old':'fleet'});
  const clear=vi.fn(async()=>{});
  expect(await finishPendingGameRestart(storage,clear)).toBe(false);
  expect(storage.getItem(COMPANY_STORAGE_KEY)).toBe('{"id":"old"}');
  expect(clear).not.toHaveBeenCalled();
 });
 it('clears only the confirmed company after reload, including late pagehide writes',async()=>{
  const storage=testStorage({
   [COMPANY_STORAGE_KEY]:'{"id":"old"}',
   'travelempire.fleet.v0.8.old':'fleet',
   'travelempire.research.v1.old':'research',
   'travelempire.clock.old':'clock',
   'travelempire.internal-buildings.v1.old':'buildings',
   'travelempire.map.undiscovered-roads':'on',
   'travelempire.sidebar.collapsed':'true',
   'travelempire.fleet.v0.8.other':'other fleet',
   'different-app.old':'unrelated',
  });
  const clear=vi.fn(async()=>{});
  queueGameRestart('old',storage);
  expect(storage.getItem(COMPANY_STORAGE_KEY)).not.toBeNull();
  storage.setItem('travelempire.world.v1.old','late save');
  expect(await finishPendingGameRestart(storage,clear)).toBe(true);
  for(const key of [COMPANY_STORAGE_KEY,PENDING_GAME_RESTART,'travelempire.fleet.v0.8.old','travelempire.research.v1.old','travelempire.clock.old','travelempire.internal-buildings.v1.old','travelempire.world.v1.old'])
   expect(storage.getItem(key)).toBeNull();
  expect(storage.getItem('travelempire.map.undiscovered-roads')).toBe('on');
  expect(storage.getItem('travelempire.sidebar.collapsed')).toBe('true');
  expect(storage.getItem('travelempire.fleet.v0.8.other')).toBe('other fleet');
  expect(storage.getItem('different-app.old')).toBe('unrelated');
  expect(clear).toHaveBeenCalledWith('old');
 });
 it('does not delete a newly created company if an old restart remains queued',async()=>{
  const storage=testStorage({[COMPANY_STORAGE_KEY]:'{"id":"new"}','travelempire.fleet.v0.8.new':'new fleet'});
  queueGameRestart('old',storage);
  expect(await finishPendingGameRestart(storage,async()=>{})).toBe(false);
  expect(storage.getItem(COMPANY_STORAGE_KEY)).toBe('{"id":"new"}');
  expect(storage.getItem('travelempire.fleet.v0.8.new')).toBe('new fleet');
 });
 it('starts fresh even when the browser refuses IndexedDB cleanup',async()=>{
  const storage=testStorage({[COMPANY_STORAGE_KEY]:'{"id":"old"}'});
  queueGameRestart('old',storage);
  expect(await finishPendingGameRestart(storage,async()=>{throw Error('blocked');})).toBe(true);
  expect(storage.getItem(COMPANY_STORAGE_KEY)).toBeNull();
  expect(storage.getItem(PENDING_GAME_RESTART)).toBeNull();
 });
});
