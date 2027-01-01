import type {RoadGraph} from './taxi';

/** A short OSM connector can represent a U-turn even when its node ID
 * differs from the original approach. Compare actual approach geometry. */
export function reversesRoadDirection(graph:RoadGraph,previous:string,current:string,next:string):boolean{
 if(!previous)return false;
 if(previous===next)return true;
 const a=graph.nodes.get(previous),b=graph.nodes.get(current),c=graph.nodes.get(next);
 if(!a||!b||!c)return false;
 const scale=Math.cos(b[1]*Math.PI/180);
 const ax=(b[0]-a[0])*scale,ay=b[1]-a[1],bx=(c[0]-b[0])*scale,by=c[1]-b[1];
 const magnitude=Math.hypot(ax,ay)*Math.hypot(bx,by);
 return magnitude>1e-15&&(ax*bx+ay*by)/magnitude<-.94;
}

/** Never reverse merely because the destination or reserved frontier behind
 * us is shorter. A reversal is allowed only at a physical, legally drivable
 * dead end. An undiscovered or reserved exit is not a physical dead end. */
export function forbiddenUTurn(
 graph:RoadGraph,previous:string,current:string,next:string,
 _allowed?:ReadonlySet<string>,allowTaxiOnly=true,
):boolean{
 if(!reversesRoadDirection(graph,previous,current,next))return false;
 return (graph.edges.get(current)??[]).some(e=>
  e.meters>0&&(!e.taxiOnly||allowTaxiOnly)&&graph.nodes.has(e.to)&&
  !reversesRoadDirection(graph,previous,current,e.to));
}
export const turnStateKey=(node:string,incoming:string)=>JSON.stringify([node,incoming]);
