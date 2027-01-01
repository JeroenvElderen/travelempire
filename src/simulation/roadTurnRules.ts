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

import type {RoadTurnRestriction} from '../data/osmTurnRestrictions';

/** Merge the sparse restrictions independently of edge deduplication: an
 * overlapping tile can add signed-turn metadata to a previously loaded road. */
export function mergeRoadTurnRestrictions(graph:RoadGraph,rules:readonly RoadTurnRestriction[]|undefined):void{
 if(!rules?.length)return;
 const index=graph.turnRestrictions??=new Map<string,RoadTurnRestriction[]>();
 for(const rule of rules){
  const key=String(rule.via),list=index.get(key)??[];
  if(!list.some(r=>r.fromWay===rule.fromWay&&r.mode===rule.mode&&r.restriction===rule.restriction&&
   r.toWays.length===rule.toWays.length&&r.toWays.every((way,i)=>way===rule.toWays[i]))){
   list.push(rule);index.set(key,list);
  }
 }
}
const osmWay=(id:string)=>/^\d+:\d+:\d+$/.test(id)?Number(id.split(':')[0]):undefined;
/** Check the posted OSM relation, in addition to the simulator's U-turn
 * policy. An only_* restriction excludes all other exits, including red ones.
 * Pass exact edge IDs whenever available; an ambiguous prior junction is
 * treated conservatively rather than assuming an unrestricted approach. */
export function explicitlyForbiddenTurn(
 graph:RoadGraph,previous:string,current:string,next:string,allowTaxiOnly=true,
 outgoingId?:string,incomingId?:string,
):boolean{
 if(!previous)return false;
 const rules=graph.turnRestrictions?.get(current);
 if(!rules?.length)return false;
 const fromIds=incomingId?[incomingId]:(graph.edges.get(previous)??[]).filter(e=>e.to===current).map(e=>e.id);
 const toIds=outgoingId?[outgoingId]:(graph.edges.get(current)??[]).filter(e=>e.to===next).map(e=>e.id);
 const reverse=previous===next;
 return fromIds.some(fromId=>{
  const from=osmWay(fromId);
  return rules.some(rule=>{
   if(rule.fromWay!==from||rule.mode==='taxi'&&!allowTaxiOnly||rule.mode==='car'&&allowTaxiOnly)return false;
   const matches=(toId:string)=>{
    const to=osmWay(toId);
    if(to===undefined||!rule.toWays.includes(to))return false;
    // A restriction from a way to itself must distinguish continuation
    // from a U-turn along the same physical OSM way.
    if(from===to)return rule.restriction.endsWith('_u_turn')?reverse:!reverse;
    return true;
   };
   return rule.restriction.startsWith('only_')?!toIds.length||!toIds.every(matches):toIds.some(matches);
  });
 });
}
export function forbiddenRoadTurn(
 graph:RoadGraph,previous:string,current:string,next:string,
 allowed?:ReadonlySet<string>,allowTaxiOnly=true,outgoingId?:string,incomingId?:string,taxiMode=allowTaxiOnly,
):boolean{
 return explicitlyForbiddenTurn(graph,previous,current,next,taxiMode,outgoingId,incomingId)||
  forbiddenUTurn(graph,previous,current,next,allowed,allowTaxiOnly);
}
