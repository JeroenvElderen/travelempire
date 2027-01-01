/** Shared all-road exploration policy for desktop and iPhone. */
import {planConnectedFrontier} from './connectedFrontier';
import {planReachableExplorerRoad,type ExplorerRoutePlan,type ExplorerRouteDiagnostic} from './explorerRoadPlanner';
import {specialistFallbackRoles,type SpecialistExplorerRole} from './explorerRoles';
import type {RoadGraph,Taxi} from './taxi';

export type ExplorerSearchState='planned'|'incomplete'|'exhausted';
export type ExplorerSearchDecision={
 route:ExplorerRoutePlan|null;
 diagnostic:ExplorerRouteDiagnostic;
 tier:Taxi['explorerRole'];
 state:ExplorerSearchState;
 reason:string;
};

/** "No target found within this budget" is not "no target exists". */
export function explorerSearchConclusive(reason:string):boolean{
 return reason==='no-connected-class-road'||reason==='one-way-no-legal-exit';
}

export const EXPLORER_ROLE_ORDER:readonly SpecialistExplorerRole[]=[
 'highway','primary','secondary','residential','poi',
];

/** Saved role IDs are retained for artwork and fleet identity. Every
 * explorer uses the same directed planner, including legacy vehicles. */
export function usesAutopilotRoutePlanner(_role:Taxi['explorerRole']):boolean{
 return true;
}

/** One shared search over all drivable, non-taxi-only roads. Never claim
 * exhaustion if a bounded search or deferred directed escape is incomplete. */
export function planSpecialistMission(
 graph:RoadGraph,startNode:string,discovered:ReadonlySet<string>,
 role:Taxi['explorerRole'],
 eligible:(tier:Taxi['explorerRole'])=>Set<string>,
 reservedEdges:ReadonlySet<string>,reservedTargets:ReadonlySet<string>,
 options:{fallbackAllowed?:boolean;maxVisits?:number;incomingNode?:string}={},
):ExplorerSearchDecision{
 const tier=specialistFallbackRoles(role)[0]!;
 const allowed=eligible(tier);
 const primary=planConnectedFrontier(graph,startNode,discovered,allowed,
  reservedEdges,reservedTargets,tier,options.maxVisits??75000,undefined,options.incomingNode);
 if(primary.route)return {...primary,tier,state:'planned',reason:'planned-all-roads'};
 if(!explorerSearchConclusive(primary.diagnostic.reason))
  return {...primary,tier,state:'incomplete',reason:primary.diagnostic.reason};
 if(options.fallbackAllowed===false)
  return {...primary,tier,state:'incomplete',reason:'directed-fallback-pending'};
 const directed=planReachableExplorerRoad(graph,startNode,new Set(discovered),
  allowed,new Set(reservedEdges),new Set(reservedTargets),tier,'local',false,options.incomingNode);
 if(directed.route)return {...directed,tier,state:'planned',reason:'planned-all-roads-directed'};
 if(!explorerSearchConclusive(directed.diagnostic.reason))
  return {...directed,tier,state:'incomplete',reason:directed.diagnostic.reason};
 return {...directed,tier,state:'exhausted',reason:'no-reachable-specialist-frontier'};
}
