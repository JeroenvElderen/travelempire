/** Explorer Autopilot 2.0 Phase 3.
 * Pure recovery decisions. No automatic teleporting, new road discovery,
 * heavy tow trucks, or cancellation of real operational/ferry travel.
 */
import {forbiddenRoadTurn} from './roadTurnRules';
import {directedRoadLeg,meters,vehicleRoadApproach,type Point,type RoadGraph,type Taxi} from './taxi';

type ActiveExplorer=Pick<Taxi,'kind'|'status'|'position'|'path'|'edgeIds'|'leg'|
 'distanceIntoLeg'|'scoutingRuns'|'deliveryUntil'|'refillRequested'|
 'refillDestination'|'serviceDestination'|'serviceUntil'|'refillUntil'|
 'recoveryPending'|'ferryTrip'|'shiftParked'|'restStopId'|
 'explorerRole'|'discoveryEdgeIds'|'escapeTransitEdgeIds'|'lastRoadFrom'|'lastRoadTo'|'lastRoadId'|'waitingForRoadData'>;
export type ExplorerRouteHealth=
 {state:'valid';reason:'connected-directed-route'}|
 {state:'waiting-for-tiles';reason:'saved-route-tiles-loading'|'discovery-state-loading';edgeId:string}|
 {state:'invalid';reason:'route-shape'|'invalid-road-permission'|
  'one-way-or-layer-disconnected'|'illegal-u-turn';edgeId?:string;leg?:number};

export type ExplorerProgressWatch={
 position:Point;leg:number;distanceIntoLeg:number;scoutingRuns:number;
 remainingRoadId:string|null;lastProgressAt:number;lastObservedAt:number;
};

/** An unchanged vehicle is not necessarily stuck: exclude every valid
 * game-clock rest, ferry booking, refuel, service and recovery operation.
 * The caller only observes while the tab and dispatcher are active.
 */
export function explorerMovementEligible(
 vehicle:ActiveExplorer,now:number,energyPercent:number,
):boolean{
 return vehicle.kind==='explorer'&&vehicle.status==='EXPLORING'&&
  !vehicle.waitingForRoadData&&!vehicle.ferryTrip&&!vehicle.recoveryPending&&!vehicle.refillRequested&&
  !vehicle.refillDestination&&!vehicle.serviceDestination&&!vehicle.shiftParked&&
  !vehicle.restStopId&&!(vehicle.deliveryUntil&&vehicle.deliveryUntil>now)&&
  !(vehicle.refillUntil&&vehicle.refillUntil>now)&&
  !(vehicle.serviceUntil&&vehicle.serviceUntil>now)&&energyPercent>10&&
  vehicle.leg<vehicle.edgeIds.length&&vehicle.path.length>1;
}

/** Persist in the worker between dispatch ticks. A Safari reload resets the
 * watchdog (no false 60s stall from time spent with road data unloaded).
 */
export function watchExplorerProgress(
 previous:ExplorerProgressWatch|undefined,vehicle:ActiveExplorer,now:number,
):{watch:ExplorerProgressWatch;stalledMs:number}{
 const current:ExplorerProgressWatch={
  position:[...vehicle.position],leg:vehicle.leg,
  distanceIntoLeg:vehicle.distanceIntoLeg,scoutingRuns:vehicle.scoutingRuns??0,
  remainingRoadId:vehicle.edgeIds[vehicle.leg]??null,lastProgressAt:now,lastObservedAt:now,
 };
 // Time without dispatcher observations (background tabs or worker resets)
 // is not evidence of a stationary vehicle.
 if(!previous||now<previous.lastObservedAt||now-previous.lastObservedAt>30000)
  return {watch:current,stalledMs:0};
 const advanced=meters(previous.position,vehicle.position)>=2||
  previous.leg!==current.leg||
  Math.abs(previous.distanceIntoLeg-vehicle.distanceIntoLeg)>=2||
  previous.remainingRoadId!==current.remainingRoadId;
 if(advanced)return {watch:current,stalledMs:0};
 // Keep the last meaningful progress anchor so sub-two-metre movement
 // across successive samples accumulates. Appending a successor alone is
 // not physical movement and must not reset the stall timer.
 return {watch:{...previous,lastObservedAt:now,scoutingRuns:current.scoutingRuns},
  stalledMs:Math.max(0,now-previous.lastProgressAt)};
}

/** Validate the still-to-be-driven part of an active *saved* mission.
 * Road endpoints are actual OSM node IDs, not nearest map coordinates:
 * a bridge visually crossing a tunnel must never count as a connection.
 * If a saved road tile is not present, HOLD the mission until it loads;
 * never erase it just because the graph was streaming during Safari resume.
 */
export function evaluateExplorerRoute(
 graph:RoadGraph,vehicle:ActiveExplorer,
 knownRoadIds:ReadonlySet<string>,
 roadEndpoints:ReadonlyMap<string,readonly [string,string]>,
 discovered:ReadonlySet<string>,
):ExplorerRouteHealth{
 if(vehicle.path.length!==vehicle.edgeIds.length+1||
  !Number.isInteger(vehicle.leg)||vehicle.leg<0||
  vehicle.leg>=vehicle.edgeIds.length)
  return {state:'invalid',reason:'route-shape',leg:vehicle.leg};
 // Safari restores purple discoveries from IndexedDB asynchronously after
 // restoring the fleet. Do not invalidate an otherwise saved active mission
 // while the historical discovery snapshot has not arrived yet.
 if(discovered.size===0)
  return {state:'waiting-for-tiles',reason:'discovery-state-loading',
   edgeId:vehicle.edgeIds[vehicle.leg]};
 const assigned=new Set(vehicle.discoveryEdgeIds??[]);
 const escape=new Set(vehicle.escapeTransitEdgeIds??[]);
 // Multiple legal orientations can match a very short OSM segment within
 // the coordinate tolerance. Preserve possible REAL node IDs until the next
 // leg disambiguates them; never connect geometrically overlapping levels.
 let possibleApproaches:Array<{from:string;to:string}>|null=null;
 const initialApproach=vehicleRoadApproach(graph,vehicle);
 for(let i=vehicle.leg;i<vehicle.edgeIds.length;i++){
  const id=vehicle.edgeIds[i];
  if(!knownRoadIds.has(id)||!roadEndpoints.has(id))
   return {state:'waiting-for-tiles',reason:'saved-route-tiles-loading',edgeId:id};
  if(!discovered.has(id)&&!assigned.has(id)&&!escape.has(id))
   return {state:'invalid',reason:'invalid-road-permission',edgeId:id,leg:i};
  const endpoints=roadEndpoints.get(id)!;
  const a=graph.nodes.get(endpoints[0]),b=graph.nodes.get(endpoints[1]);
  if(!a||!b)return {state:'waiting-for-tiles',reason:'saved-route-tiles-loading',edgeId:id};
  const forward=meters(vehicle.path[i],a)<=3&&meters(vehicle.path[i+1],b)<=3&&
   routeProgressesForward(vehicle.path[i],vehicle.path[i+1],a,b)&&
   (graph.edges.get(endpoints[0])??[]).some(e=>e.id===id&&e.to===endpoints[1]&&e.meters>0);
  const backward=meters(vehicle.path[i],b)<=3&&meters(vehicle.path[i+1],a)<=3&&
   routeProgressesForward(vehicle.path[i],vehicle.path[i+1],b,a)&&
   (graph.edges.get(endpoints[1])??[]).some(e=>e.id===id&&e.to===endpoints[0]&&e.meters>0);
  // An explorer can start midway along its first saved road segment.
  // Its legal downstream endpoint still must match a real directed edge.
  const midsegment=i===0&&vehicle.leg===0&&(
   meters(vehicle.path[i+1],b)<=3&&forwardAlongSegment(vehicle.path[i],a,b)&&
    routeProgressesForward(vehicle.path[i],vehicle.path[i+1],a,b)&&
    (graph.edges.get(endpoints[0])??[]).some(e=>e.id===id&&e.to===endpoints[1]&&e.meters>0)||
   meters(vehicle.path[i+1],a)<=3&&forwardAlongSegment(vehicle.path[i],b,a)&&
    routeProgressesForward(vehicle.path[i],vehicle.path[i+1],b,a)&&
    (graph.edges.get(endpoints[1])??[]).some(e=>e.id===id&&e.to===endpoints[0]&&e.meters>0));
  if(!forward&&!backward&&!midsegment)
   return {state:'invalid',reason:'one-way-or-layer-disconnected',edgeId:id,leg:i};
  // An OSM micro-edge may be shorter than the 3 m coordinate tolerance:
  // both forward and backward geometry can match the same path. Picking
  // "forward" unconditionally corrupts valid reversed routes on the next
  // leg, even though the graph contains a legal directed path.
  const nextApproaches:Array<{from:string;to:string}>=[];
  let illegalTurn=false;
  const candidates:[boolean,string,string][]=[
   [forward,endpoints[0],endpoints[1]],
   [backward,endpoints[1],endpoints[0]],
  ];
  // A genuine in-segment start is allowed only for the first leg. Its
  // downstream OSM node remains authoritative for every subsequent leg.
  if(midsegment&&i===0&&vehicle.leg===0){
   const midForward=meters(vehicle.path[i+1],b)<=3&&
    routeProgressesForward(vehicle.path[i],vehicle.path[i+1],a,b)&&
    forwardAlongSegment(vehicle.path[i],a,b)&&
    (graph.edges.get(endpoints[0])??[]).some(e=>e.id===id&&e.to===endpoints[1]&&e.meters>0);
   const midBackward=meters(vehicle.path[i+1],a)<=3&&
    routeProgressesForward(vehicle.path[i],vehicle.path[i+1],b,a)&&
    forwardAlongSegment(vehicle.path[i],b,a)&&
    (graph.edges.get(endpoints[1])??[]).some(e=>e.id===id&&e.to===endpoints[0]&&e.meters>0);
   if(midForward)candidates.push([true,endpoints[0],endpoints[1]]);
   if(midBackward)candidates.push([true,endpoints[1],endpoints[0]]);
  }
  for(const [valid,from,to] of candidates){
   if(!valid)continue;
   if(possibleApproaches!==null){
    const matching=possibleApproaches.filter(a=>a.to===from);
    if(!matching.length)continue;
    if(matching.every(a=>forbiddenRoadTurn(graph,a.from,from,to,undefined,false,id,vehicle.edgeIds[i-1]))){illegalTurn=true;continue;}
   }else if(initialApproach&&initialApproach.toNode===from&&vehicle.distanceIntoLeg<=.01&&
    forbiddenRoadTurn(graph,initialApproach.fromNode,from,to,undefined,false,id,initialApproach.edgeId)){illegalTurn=true;continue;}
   if(!nextApproaches.some(a=>a.from===from&&a.to===to))nextApproaches.push({from,to});
  }
  if(!nextApproaches.length)
   return {state:'invalid',reason:illegalTurn?'illegal-u-turn':'one-way-or-layer-disconnected',edgeId:id,leg:i};
  possibleApproaches=nextApproaches;
 }
 return {state:'valid',reason:'connected-directed-route'};
}
/**
 * A corrupt *future* edge must not abruptly erase a valid current mission.
 * Finish only the already verified directed prefix, and stop at a junction
 * with a real outgoing purple edge so the normal planner can safely resume.
 * Never truncate to an arbitrary nearby node or to a red one-way dead end.
 */
export function safeExplorerRoutePrefix(
 graph:RoadGraph,vehicle:ActiveExplorer,health:ExplorerRouteHealth,
 roadEndpoints:ReadonlyMap<string,readonly [string,string]>,
 discovered:ReadonlySet<string>,
):{path:Point[];edgeIds:string[];discoveryEdgeIds:string[];escapeTransitEdgeIds:string[]}|null{
 if(health.state!=='invalid'||health.leg===undefined||health.leg<=vehicle.leg||
  health.leg>=vehicle.edgeIds.length)return null;
 const stop=health.leg;
 const previousId=vehicle.edgeIds[stop-1],pair=roadEndpoints.get(previousId);
 if(!pair)return null;
 const a=graph.nodes.get(pair[0]),b=graph.nodes.get(pair[1]);
 const from=vehicle.path[stop-1],to=vehicle.path[stop];
 if(!a||!b||!from||!to)return null;
 const forward=meters(from,a)<=3&&meters(to,b)<=3&&
  (graph.edges.get(pair[0])??[]).some(e=>e.id===previousId&&e.to===pair[1]&&e.meters>0);
 const backward=meters(from,b)<=3&&meters(to,a)<=3&&
  (graph.edges.get(pair[1])??[]).some(e=>e.id===previousId&&e.to===pair[0]&&e.meters>0);
 // The previous leg is known legal; match its *actual* OSM destination ID
 // instead of snapping a nearby motorway bridge to an underpass.
 const node=forward?pair[1]:backward?pair[0]:null;
 if(!node||(graph.edges.get(node)??[]).some(e=>discovered.has(e.id)&&e.meters>0)===false)return null;
 const edgeIds=vehicle.edgeIds.slice(0,stop);
 const planned=new Set(edgeIds);
 return {path:vehicle.path.slice(0,stop+1),edgeIds,
  discoveryEdgeIds:(vehicle.discoveryEdgeIds??[]).filter(id=>planned.has(id)),
  escapeTransitEdgeIds:(vehicle.escapeTransitEdgeIds??[]).filter(id=>planned.has(id))};
}

/** A coordinate tolerance larger than a short road must not make a
 * one-way reverse turn appear legal. Require positive longitudinal progress
 * in the edge's actual OSM direction, even for sub-3-metre segments.
 */
function routeProgressesForward(start:Point,end:Point,from:Point,to:Point):boolean{
 const cos=Math.max(.1,Math.cos(from[1]*Math.PI/180));
 const dx=(end[0]-start[0])*cos,dy=end[1]-start[1];
 const ex=(to[0]-from[0])*cos,ey=to[1]-from[1];
 return dx*ex+dy*ey>0;
}

function forwardAlongSegment(position:Point,from:Point,to:Point):boolean{
 const length=meters(from,to);
 if(length<1)return false;
 return meters(from,position)<=length+3&&meters(position,to)<=length+3&&
  Math.abs(meters(from,position)+meters(position,to)-length)<=4;
}

export type ExplorerExhaustionProof={
 origin:string;role:Taxi['explorerRole'];at:number;
 roadCount:number;discoveredCount:number;
};
/** A ferry eligibility hint is only emitted after a completed class search.
 * An incomplete node budget, an operational rest, or reserved candidates
 * cannot count as exhaustion. Fresh searches are necessary after road changes.
 */
export function explorerFerryEligible(
 vehicle:ActiveExplorer,
 proof:ExplorerExhaustionProof|undefined,
 now:number,energy:number,
 origin:string|null,
 roadCount:number,discoveredCount:number,
):boolean{
 return !!proof&&(vehicle.status==='IDLE'||vehicle.status==='PAUSED'&&!!vehicle.shiftParked)&&
  !vehicle.ferryTrip&&!vehicle.recoveryPending&&
  !vehicle.refillRequested&&!vehicle.refillDestination&&!vehicle.serviceDestination&&
  !(vehicle.deliveryUntil&&vehicle.deliveryUntil>now)&&
  energy>15&&!!origin&&origin===proof.origin&&
  proof.role===vehicle.explorerRole&&
  proof.roadCount===roadCount&&proof.discoveredCount===discoveredCount&&
  now-proof.at>=0&&now-proof.at<=120000;
}

/** At most two automatic replan attempts per explorer in any five-minute
 * window. A stable valid route is retained when an explorer is still midway
 * through an undiscovered segment: dropping it would risk an illegal restart.
 */
export function canRetryStalledExplorer(
 previous:{attempts:number;firstAt:number;lastAt:number}|undefined,now:number,
):{allowed:boolean;next:{attempts:number;firstAt:number;lastAt:number}}{
 const reset=!previous||now<previous.firstAt||now-previous.firstAt>300000;
 const attempts=reset?0:previous.attempts;
 const firstAt=reset?now:previous.firstAt;
 const lastAt=reset?0:previous.lastAt;
 const allowed=attempts<2&&(reset||now-lastAt>=60000);
 return {allowed,next:{attempts:attempts+(allowed?1:0),firstAt,
  lastAt:allowed?now:lastAt}};
}

/** A stall may restart at an exact directed, discovered junction only.
 * Never reinterpret a point halfway along a segment as a nearby crossing. */
export function explorerRecoveryJunction(graph:RoadGraph,vehicle:ActiveExplorer,discovered:ReadonlySet<string>):string|null{
 if(vehicle.distanceIntoLeg>.01||vehicle.waitingForRoadData)return null;
 const incoming=vehicleRoadApproach(graph,vehicle);
 const id=vehicle.edgeIds[vehicle.leg],a=vehicle.path[vehicle.leg],b=vehicle.path[vehicle.leg+1];
 const active=a&&b&&id?directedRoadLeg(graph,id,a,b):undefined;
 const node=incoming?.toNode??active?.fromNode;
 if(!node||!graph.nodes.has(node)||meters(graph.nodes.get(node)!,vehicle.position)>.5)return null;
 const legal=(graph.edges.get(node)??[]).some(e=>e.meters>0&&!e.taxiOnly&&discovered.has(e.id)&&
  (!incoming||!forbiddenRoadTurn(graph,incoming.fromNode,incoming.toNode,e.to,undefined,false,e.id,incoming.edgeId)));
 return legal?node:null;
}
