import type {RoadGraph,Taxi} from './taxi';

export type RestrictedExplorerRole='highway'|'primary'|'secondary'|'residential'|'poi';
const roles:readonly RestrictedExplorerRole[]=['highway','primary','secondary','residential','poi'];

/** A real discovered junction enables every explorer identity. Actual
 * directed connectivity and access are verified by the mission planner. */
export function unlockedSpecialistRoles(
 graph:RoadGraph,connectedPurpleNodes:ReadonlySet<string>,
 explored:ReadonlySet<string>,_poiRoadIds:ReadonlySet<string>
):Set<RestrictedExplorerRole>{
 if(!explored.size)return new Set();
 for(const node of connectedPurpleNodes)
  if((graph.edges.get(node)??[]).some(e=>e.meters>0&&!e.taxiOnly&&explored.has(e.id)))return new Set(roles);
 return new Set();
}

export function specialistCanDepart(
 _vehicle:Pick<Taxi,'kind'|'explorerRole'>,
 _unlocked:ReadonlySet<RestrictedExplorerRole>
):boolean{
 // Do not impose a role gate. The shared purple-start validator still
 // requires a physically reachable, already-discovered legal road.
 return true;
}
