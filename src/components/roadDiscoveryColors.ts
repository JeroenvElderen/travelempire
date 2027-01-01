import type {RoadFeature} from './purpleRoadDiff';

/** Original discovery palette: muted red roads, royal blue completed roads. */
export const ROAD_DISCOVERY_COLORS={undiscovered:'#B34B5A',discovered:'#2563EB'} as const;

/** Keep the additional viewport-only source bounded on mobile. Discoveries are never capped here. */
export function visibleUndiscoveredRoadLimit(zoom:number,mobile:boolean,enabled:boolean):number{
 return enabled&&zoom>=9?(zoom>=14?(mobile?12000:24000):(mobile?6000:12000)):0;
}

/** Only roads present in the real graph and not in the saved discovery set can be red.
 * Recompute from the latest IDs so async viewport scans cannot resurrect a just-discovered road. */
export function undiscoveredRoads(
 visible:ReadonlyMap<string,RoadFeature>,
 discovered:ReadonlySet<string>,
):Map<string,RoadFeature>{
 const result=new Map<string,RoadFeature>();
 for(const [id,feature] of visible)if(!discovered.has(id))result.set(id,feature);
 return result;
}
