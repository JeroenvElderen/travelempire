import {COMPANY_STORAGE_KEY} from './company';
import {clearExploration} from './data/explorationStore';
import {clearMobilityProgress} from './data/mobilityStore';

export const PENDING_GAME_RESTART='travelempire.restart.pending.v1';
type GameStorage=Pick<Storage,'length'|'key'|'getItem'|'setItem'|'removeItem'>;
type ClearDiscoveries=(companyId:string)=>Promise<void>;

/** Queue only after confirmation: the old page may still save on pagehide. */
export function queueGameRestart(companyId:string,storage:GameStorage=localStorage):void{
 if(!companyId)throw Error('No active company to restart');
 storage.setItem(PENDING_GAME_RESTART,companyId);
}

async function clearCompanyDiscoveries(companyId:string):Promise<void>{
 const results=await Promise.allSettled([clearExploration(companyId),clearMobilityProgress(companyId)]);
 for(const result of results)if(result.status==='rejected')
  console.warn('[TravelEmpire] Could not remove an old local discovery record:',result.reason);
}

/** Run before App mounts or any save timers start. The next company gets a
 * fresh ID, even if a browser refuses a discovery record delete. */
export async function finishPendingGameRestart(
 storage?:GameStorage,
 clearDiscoveries:ClearDiscoveries=clearCompanyDiscoveries,
):Promise<boolean>{
 let target:string|null;
 let store:GameStorage;
 try{
  store=storage??localStorage;
  target=store.getItem(PENDING_GAME_RESTART);
 }catch{return false;}
 if(!target)return false;
 const raw=store.getItem(COMPANY_STORAGE_KEY);
 let activeId:string|undefined;
 try{const parsed=raw?JSON.parse(raw):null;if(typeof parsed?.id==='string')activeId=parsed.id;}catch{/* corrupt company save */}
 const startsNewGame=!activeId||activeId===target;
 const keys:string[]=[];
 for(let i=0;i<store.length;i++){
  const key=store.key(i);
  if(key?.startsWith('travelempire.')&&key.endsWith('.'+target))keys.push(key);
 }
 for(const key of keys)store.removeItem(key);
 // Do not remove any differently identified company created since queuing.
 if(startsNewGame)store.removeItem(COMPANY_STORAGE_KEY);
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  await Promise.race([
   clearDiscoveries(target),
   new Promise<void>(resolve=>{timer=setTimeout(()=>{console.warn('[TravelEmpire] Discovery cleanup timed out; old company records will not be reused.');resolve();},3000);}),
  ]);
 }catch(error){console.warn('[TravelEmpire] Local discovery cleanup failed:',error);}
 finally{if(timer!==undefined)clearTimeout(timer);}
 if(store.getItem(PENDING_GAME_RESTART)===target)store.removeItem(PENDING_GAME_RESTART);
 return startsNewGame;
}
