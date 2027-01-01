import {directedRoadLeg,meters,vehicleRoadApproach,type DirectedRoadAnchor,type Point,type RoadGraph,type Taxi} from './taxi';

export type PassengerRouteIssue='missing-path'|'edge-count-mismatch'|'invalid-leg'|'invalid-coordinate'|null;

/** Verify the moving passenger's saved geometry before advancing it.
 * Geometry is never used to infer road connections: a replacement itinerary
 * must come from the directed OSM graph's actual route edges.
 */
export function passengerRouteIssue(taxi:Taxi):PassengerRouteIssue{
 if(taxi.status!=='TO_PICKUP'&&taxi.status!=='TO_DROPOFF')return null;
 if(taxi.path.length===1&&taxi.edgeIds.length===0&&taxi.leg===0&&taxi.status==='TO_PICKUP'&&taxi.pickup&&meters(taxi.position,taxi.pickup)<=12)return null;
 if(taxi.path.length<2)return 'missing-path';
 if(taxi.edgeIds.length!==taxi.path.length-1)return 'edge-count-mismatch';
 if(!Number.isInteger(taxi.leg)||taxi.leg<0||taxi.leg>taxi.path.length-1||!Number.isFinite(taxi.distanceIntoLeg)||taxi.distanceIntoLeg<0)return 'invalid-leg';
 if(taxi.leg===taxi.edgeIds.length){
  const target=taxi.status==='TO_PICKUP'?taxi.pickup:taxi.dropoff;
  return meters(taxi.position,taxi.path[taxi.leg])<=.5&&(!target||meters(taxi.position,target)<=100)?null:'invalid-leg';
 }
 const start=taxi.path[taxi.leg],end=taxi.path[taxi.leg+1];
 if(!start||!end||![...start,...end].every(Number.isFinite))return 'invalid-coordinate';
 return null;
}

/** Progress is measured on the directed route, not from map marker positions. */
export function passengerRouteAdvanced(
 before:Pick<Taxi,'leg'|'distanceIntoLeg'>,
 after:Pick<Taxi,'leg'|'distanceIntoLeg'>
):boolean{
 return after.leg>before.leg||
  (after.leg===before.leg&&after.distanceIntoLeg>before.distanceIntoLeg+0.2);
}

/** Keep a cumulative movement anchor, not the immediately previous frame.
 * Replacing or rewinding an itinerary also starts a new observation window.
 * A suspended browser must never count as time spent physically stationary. */
export type PassengerProgressWatch={leg:number;distanceIntoLeg:number;roadId:string|null;lastProgressAt:number;lastObservedAt:number};
export function watchPassengerProgress(previous:PassengerProgressWatch|undefined,taxi:Pick<Taxi,'leg'|'distanceIntoLeg'|'edgeIds'>,now:number):PassengerProgressWatch{
 const current={leg:taxi.leg,distanceIntoLeg:taxi.distanceIntoLeg,roadId:taxi.edgeIds[taxi.leg]??null,lastProgressAt:now,lastObservedAt:now};
 if(!previous||now<previous.lastObservedAt||now-previous.lastObservedAt>10000||previous.roadId!==current.roadId||taxi.leg<previous.leg||taxi.distanceIntoLeg<previous.distanceIntoLeg-.2||passengerRouteAdvanced(previous,taxi))return current;
 return {...previous,lastObservedAt:now};
}

/** A missing tile, ferry, refuel or intentional stop is not a stall. */
export function passengerRecoveryEligible(taxi:Taxi,now:number):boolean{
 return (!taxi.kind||taxi.kind==='taxi')&&(taxi.status==='TO_PICKUP'||taxi.status==='TO_DROPOFF')&&
  !taxi.waitingForRoadData&&!taxi.ferryTrip&&!taxi.recoveryPending&&
  !taxi.shiftParked&&!taxi.restStopId&&!taxi.refillDestination&&!taxi.serviceDestination&&
  !(taxi.deliveryUntil&&taxi.deliveryUntil>now);
}
/** Bounded, per-job retry backoff. Actual movement starts a fresh window. */
export function passengerRecoveryDelay(attempts:number):number{
 return Math.min(120000,15000*2**Math.max(0,Math.min(3,attempts-1)));
}
/** Use the actual incoming edge at a junction, not the rejected outgoing
 * edge. Otherwise a blocked U-turn could itself become the recovery anchor. */
export function passengerRecoveryAnchor(graph:RoadGraph,taxi:Taxi):DirectedRoadAnchor|undefined{
 if(taxi.distanceIntoLeg>.01){
  const a=taxi.path[taxi.leg],b=taxi.path[taxi.leg+1],id=taxi.edgeIds[taxi.leg];
  const active=a&&b&&id?directedRoadLeg(graph,id,a,b):undefined;
  return active?{...active,position:taxi.position}:undefined;
 }
 const incoming=vehicleRoadApproach(graph,taxi);
 if(incoming&&meters(graph.nodes.get(incoming.toNode)!,taxi.position)<=.5)return incoming;
 if(taxi.routeInvalid)return undefined;
 const start=taxi.path[taxi.leg],end=taxi.path[taxi.leg+1],id=taxi.edgeIds[taxi.leg];
 if(!start||!end||!id||meters(start,taxi.position)>.5)return undefined;
 const active=directedRoadLeg(graph,id,start,end);
 return active?{...active,position:taxi.position}:undefined;
}
export type PassengerRecoverySnapshot={
 job:string;status:Taxi['status'];position:Point;leg:number;distance:number;edgeId:string|null;
 destination:Point|undefined;start:Point|undefined;end:Point|undefined;
};
export function passengerRecoverySnapshot(taxi:Taxi):PassengerRecoverySnapshot{
 const copy=(p:Point|undefined):Point|undefined=>p?[...p]:undefined;
 return {job:taxi.activeJobId??'legacy:'+String(taxi.pickup)+':'+String(taxi.dropoff),
  status:taxi.status,position:[...taxi.position],leg:taxi.leg,distance:taxi.distanceIntoLeg,
  edgeId:taxi.edgeIds[taxi.leg]??null,destination:copy(taxi.status==='TO_PICKUP'?taxi.pickup:taxi.dropoff),
  start:copy(taxi.path[taxi.leg]),end:copy(taxi.path[taxi.leg+1])};
}
/** Worker results are stale after even a short real movement, another
 * itinerary, reset, new job, or destination change. Never rewind a taxi. */
export function samePassengerRecoverySnapshot(taxi:Taxi,expected:PassengerRecoverySnapshot):boolean{
 const current=passengerRecoverySnapshot(taxi);
 const same=(a:Point|undefined,b:Point|undefined)=>!a&&!b||!!a&&!!b&&a[0]===b[0]&&a[1]===b[1];
 return current.job===expected.job&&current.status===expected.status&&current.leg===expected.leg&&
  current.edgeId===expected.edgeId&&Math.abs(current.distance-expected.distance)<.01&&
  same(current.position,expected.position)&&same(current.start,expected.start)&&same(current.end,expected.end)&&
  same(current.destination,expected.destination);
}
