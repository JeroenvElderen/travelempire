import {energyPercent} from './energy';
import {meters,type PassengerRequest,type Point,type Taxi} from './taxi';
import type {PassengerDepotRegion,PassengerRegionStatus,DiscoveredServiceRegion} from './passengerDepotDemand';
import {passengerCompatible,passengerProfileFor,type PassengerProfile} from './passengerProfiles';

export type DemandGenerationOutcome='created'|'queue-full'|'no-market'|'markets-full'|'remote-quota'|'insufficient-discovery'|'no-unique-pair'|'no-connected-trip'|'search-budget'|'fleet-incompatible';
export const generationIsFailure=(outcome:DemandGenerationOutcome)=>
 outcome==='no-connected-trip'||outcome==='search-budget'||outcome==='fleet-incompatible';

/** Demand follows service locations, not ownership/depot addresses. Busy
 * local taxis count as half a future vehicle at their actual drop-off.
 * An off-duty, remote long-distance, stopped or depleted vehicle is not
 * imaginary near-term capacity. These predictions never assign a job. */
export function suppliedPassengerMarkets(
 taxis:readonly Taxi[],availableIdle:ReadonlySet<string>,dutySeconds:Readonly<Record<string,number>>|undefined,now:number,
):PassengerDepotRegion[]{
 const regions=new Map<string,PassengerDepotRegion>();
 for(const t of taxis){
  if(t.kind&&t.kind!=='taxi'||t.shiftParked||t.scheduledShiftParked||t.scheduledBreakPending||t.scheduledRestPending||
   t.restStopId||t.recoveryPending||t.ferryTrip||t.refillRequested||t.refillDestination||t.serviceDestination||
   (t.deliveryUntil??0)>now||energyPercent(t)<=10)continue;
  const duty=dutySeconds?.[t.id]??0;
  let point:Point|undefined,weight=0,id:string|undefined;
  if(t.status==='IDLE'&&availableIdle.has(t.id)){point=t.position;weight=1;}
  else if(t.status==='REPOSITIONING'&&!t.repositionStopPending&&t.repositionTarget&&t.coverageRegionId&&duty>0){
   point=t.repositionTarget;weight=1;id=t.coverageRegionId;
  }else if((t.status==='TO_PICKUP'||t.status==='TO_DROPOFF')&&!t.waitingForRoadData&&!t.routeInvalid&&t.dropoff&&duty>=1800&&
   meters(t.position,t.dropoff)<=8000&&(t.status==='TO_DROPOFF'||!!t.pickup&&meters(t.pickup,t.dropoff)<=8000)){
   point=t.dropoff;weight=.5;
  }
  if(!point||!point.every(Number.isFinite)||weight<=0)continue;
  // Stable service cells prevent overlapping local and remote market labels
  // from changing as a taxi crosses a small road segment.
  id??='roaming:'+Math.floor(point[0]/.055)+':'+Math.floor(point[1]/.055);
  const old=regions.get(id);
  if(old){old.available+=weight;old.idleSupply=(old.idleSupply??0)+(t.status==='IDLE'?1:0);}
  else regions.set(id,{id,position:point,available:weight,idleSupply:t.status==='IDLE'?1:0,remote:false});
 }
 return [...regions.values()];
}

/** Select a bounded rotating window of independently discovered markets.
 * Rotation is driven by demand evaluations, not successful bookings. A
 * saturated market cannot freeze the rotation and starve the next town. */
export function rotatingRemoteMarkets(
 candidates:readonly DiscoveredServiceRegion[],supplied:readonly PassengerDepotRegion[],sequence:number,limit=3,
):PassengerDepotRegion[]{
 const uncovered=candidates.filter(r=>!supplied.some(s=>meters(s.position,r.position)<5200));
 if(!uncovered.length)return [];
 const start=((Math.floor(sequence)%uncovered.length)+uncovered.length)%uncovered.length;
 return Array.from({length:Math.min(Math.max(0,limit),uncovered.length)},(_,i)=>{
  const region=uncovered[(start+i)%uncovered.length];
  return {id:region.id,position:region.position,available:1,idleSupply:0,remote:true};
 });
}

/** Reserve capacity near actual service if there is any. Remote requests
 * remain a real expansion opportunity but cannot consume the entire small
 * fleet's queue. Existing bookings are never evicted to enforce the cap. */
export function demandMarketSelection(
 regions:readonly PassengerRegionStatus[],queue:readonly PassengerRequest[],queueLimit:number,
):{eligible:PassengerRegionStatus[];hold?:DemandGenerationOutcome}{
 if(queue.length>=queueLimit)return {eligible:[],hold:'queue-full'};
 if(!regions.length)return {eligible:[],hold:'no-market'};
 const local=regions.filter(r=>!r.remote);
 const remoteCount=queue.filter(q=>!local.some(r=>meters(q.pickup,r.position)<=5200)).length;
 const remoteLimit=local.length?Math.max(1,Math.floor(queueLimit/2)):queueLimit;
 const open=regions.filter(r=>r.waiting<Math.min(r.remote?2:4,r.maxWaiting));
 if(!open.length)return {eligible:[],hold:'markets-full'};
 const eligible=open.filter(r=>!r.remote||remoteCount<remoteLimit&&(!local.length||queue.length<queueLimit-1));
 return eligible.length?{eligible}:{eligible:[],hold:'remote-quota'};
}

/** Choose a genuine compatible profile before creating a booking. Do not
 * shrink an existing customer's party or relax premium/luggage requirements.
 * Sampling conditioned on owned fleet capacity avoids wasting whole routes. */
export function profileForOwnedFleet(
 job:Pick<PassengerRequest,'id'|'pickup'|'tripType'|'pickupPlaceKind'>,gameAt:number,
 fleet:readonly Pick<Taxi,'vehicleSeats'|'vehicleClass'>[],
):PassengerProfile|null{
 for(let i=0;i<5;i++){
  const profile=passengerProfileFor(i?{...job,id:job.id+':profile:'+i}:job,gameAt);
  if(fleet.some(t=>passengerCompatible(t,profile)))return profile;
 }
 return null;
}
