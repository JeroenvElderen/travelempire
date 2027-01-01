import type {RoadGraph,Point,Taxi} from './taxi';
import {explicitlyForbiddenTurn,forbiddenRoadTurn,turnStateKey} from './roadTurnRules';
import {roundaboutBridges} from './roundaboutTransit';

export type ExplorerRouteDiagnostic={
 visitedPurpleNodes:number;reachableClassEdges:number;
 eligibleClassRoads:number;unsafeOneWaySkipped:number;reason:string;
};
export type ExplorerRoutePlan={
 path:Point[];edgeIds:string[];discoveryEdgeIds:string[];
 /** Undiscovered cross-class roads used only for a legally directed escape. */
 escapeTransitEdgeIds:string[];
 diagnostic:ExplorerRouteDiagnostic;
};

/** Discover specialist roads through the connected purple network.
 * Only a compact, verified roundabout loop between two purple entrances
 * can be crossed before discovery. Other red transit is limited to legal
 * one-way escapes AFTER discovery. */
export function planReachableExplorerRoad(
 graph:RoadGraph,start:string,explored:Set<string>,eligible:Set<string>,
 reservedRoads:Set<string>,reservedTargets:Set<string>,
 role:Taxi['explorerRole'],
 searchRange:'local'|'extended'='local',
 allowRoundabout=false,
 incomingNode='',
):{route:ExplorerRoutePlan|null;diagnostic:ExplorerRouteDiagnostic}{
 const diag:ExplorerRouteDiagnostic={visitedPurpleNodes:0,reachableClassEdges:0,
  eligibleClassRoads:eligible.size,unsafeOneWaySkipped:0,reason:'no-connected-class-road'};
 if(!graph.nodes.has(start))return {route:null,diagnostic:{...diag,reason:'no-start-node'}};
 const initialKey=turnStateKey(start,incomingNode);
 const distances=new Map<string,number>([[initialKey,0]]);
 const parent=new Map<string,{state:string;nodes:string[];ids:string[]}>();
 type State={node:string;incoming:string;key:string;distance:number};
 const heap:State[]=[{node:start,incoming:incomingNode,key:initialKey,distance:0}];
 const push=(item:State)=>{
  let i=heap.length;heap.push(item);
  while(i>0){const p=(i-1)>>1;if(heap[p].distance<=item.distance)break;heap[i]=heap[p];i=p;}
  heap[i]=item;
 };
 const pop=()=>{
  const first=heap[0],last=heap.pop()!;
  if(heap.length){let i=0;while(i*2+1<heap.length){
   let child=i*2+1;
   if(child+1<heap.length&&heap[child+1].distance<heap[child].distance)child++;
   if(last.distance<=heap[child].distance)break;
   heap[i]=heap[child];i=child;
  }heap[i]=last;}
  return first;
 };
 // A one-way entrance is allowed only if there is a directed escape to
 // the existing purple network. Reversing a bidirectional edge is always
 // legal; a true one-way cul-de-sac is never an automatic exploration target.
 // Escape traversal may cross other road classes, but only eligible roads
 // become purple. A safe escape must terminate back on a purple road.
 type EscapeStep={from:string;to:string;id:string};
 const escapes=new Map<string,EscapeStep[]|null>();
 let escapeSearchBudgetHit=false;
 const safeExit=(from:string,to:string,id:string,requirePurple=false):EscapeStep[]|null=>{
  const cacheKey=from+'|'+to+'|'+id+'|'+requirePurple;
  if(escapes.has(cacheKey))return escapes.get(cacheKey)!;
  const reverse=(graph.edges.get(to)??[]).some(e=>e.to===from&&e.id===id&&e.meters>0&&!e.taxiOnly&&!explicitlyForbiddenTurn(graph,from,to,from,false,id,id));
  if(reverse&&!requirePurple){escapes.set(cacheKey,[]);return [];}
  // Already at a purple road junction, hence an existing connected exit.
  if(!requirePurple&&(graph.edges.get(to)??[]).some(e=>explored.has(e.id)&&e.meters>0&&!e.taxiOnly&&!forbiddenRoadTurn(graph,from,to,e.to,undefined,false,e.id,id))){
   escapes.set(cacheKey,[]);return [];
  }
  const initial=turnStateKey(to,from);
  const visited=new Set([initial]),parents=new Map<string,{state:string;step:EscapeStep}>();
  const queue=[{node:to,incoming:from,key:initial}];let finish:string|undefined,visitedCount=0;
  // Search with the incoming direction, otherwise a short but illegal
  // U-turn can hide a longer legal exit through another approach.
  for(let i=0;i<queue.length&&i<7000;i++){
   visitedCount++;
   const item=queue[i],node=item.node;
   for(const edge of graph.edges.get(node)??[]){
    if(edge.meters<=0||edge.taxiOnly||
     forbiddenRoadTurn(graph,item.incoming,node,edge.to,undefined,false,edge.id))continue;
    const purple=explored.has(edge.id);
    if(!purple&&(reservedRoads.has(edge.id)||reservedTargets.has(edge.to)))continue;
    const key=turnStateKey(edge.to,node);
    if(visited.has(key))continue;
    visited.add(key);
    parents.set(key,{state:item.key,step:{from:node,to:edge.to,id:edge.id}});
    // A real purple segment, not a geometric crossing, completes an escape.
    if(purple){finish=key;break;}
    queue.push({node:edge.to,incoming:node,key});
   }
   if(finish)break;
  }
  if(!finish){
   if(queue.length>visitedCount)escapeSearchBudgetHit=true;
   escapes.set(cacheKey,null);return null;
  }
  const result:EscapeStep[]=[];
  let at=finish;
  while(at!==initial){
   const item=parents.get(at);if(!item){escapes.set(cacheKey,null);return null;}
   result.push(item.step);at=item.state;
  }
  result.reverse();
  escapes.set(cacheKey,result);
  return result;
 };
 const safeRoad=(from:string,to:string,id:string):boolean=>{
  if(safeExit(from,to,id)!==null)return true;
  diag.unsafeOneWaySkipped++;
  return false;
 };
 // Search across already discovered purple roads, then enter ONLY an
 // eligible road of the explorer's own class. Red streets of other classes
 // cannot act as a shortcut to an isolated specialist road.
 // A long purple transfer is still legal and sometimes necessary.
 const extended=searchRange==='extended';
 const maxVisits=extended?50000:role==='highway'||role==='poi'?30000:12000;
 const maxTravel=extended?role==='highway'||role==='poi'?85000:60000:
  role==='highway'||role==='poi'?24000:14000;

 let winner:{from:string;to:string;id:string;state:string}|null=null;
 while(heap.length&&diag.visitedPurpleNodes<maxVisits){
  const current=pop();
  if(current.distance!==(distances.get(current.key)??Infinity))continue;
  if(current.distance>maxTravel){diag.reason='outside-search-distance';break;}
  diag.visitedPurpleNodes++;
  const links=graph.edges.get(current.node)??[];
  // An undiscovered road can be entered ONLY at a junction reached by
  // driving a discovered road. Class filtering applies to discovery, not transit.
  for(const edge of links){
   if(edge.meters<=0||edge.taxiOnly||!eligible.has(edge.id)||explored.has(edge.id)||
      reservedRoads.has(edge.id)||reservedTargets.has(edge.to))continue;
   if(forbiddenRoadTurn(graph,current.incoming,current.node,edge.to,undefined,false,edge.id))continue;
   diag.reachableClassEdges++;
   if(!safeRoad(current.node,edge.to,edge.id))continue;
   winner={from:current.node,to:edge.to,id:edge.id,state:current.key};break;
  }
  if(winner)break;
  for(const edge of links){
   if(edge.meters<=0||edge.taxiOnly)continue;
   const purple=explored.has(edge.id);
   // A vehicle cannot cross any red road to reach its first eligible
   // discovery. It may transfer as far as necessary along existing purple.
   if(!purple)continue;
   if(forbiddenRoadTurn(graph,current.incoming,current.node,edge.to,undefined,false,edge.id))continue;
   const next=current.distance+edge.meters,key=turnStateKey(edge.to,current.node);
   if(next>maxTravel||next>=(distances.get(key)??Infinity))continue;
   distances.set(key,next);
   parent.set(key,{state:current.key,nodes:[current.node,edge.to],ids:[edge.id]});
   push({node:edge.to,incoming:current.node,key,distance:next});
  }
  // Roundabouts are a strictly bounded exception. They are inferred from
  // a CLOSED directed ring with two purple entrances, never from a red
  // street that simply leads to another undiscovered road.
  if(allowRoundabout)for(const bridge of roundaboutBridges(
   graph,current.node,explored,reservedRoads)){
   let incoming=current.incoming,legal=true;
   for(let i=0;i<bridge.ids.length;i++){
    const from=bridge.nodes[i],to=bridge.nodes[i+1];
    if(forbiddenRoadTurn(graph,incoming,from,to,undefined,false,bridge.ids[i],i>0?bridge.ids[i-1]:undefined)||!(graph.edges.get(from)??[]).some(e=>e.id===bridge.ids[i]&&e.to===to&&!e.taxiOnly)){legal=false;break;}
    incoming=from;
   }
   if(!legal)continue;
   const key=turnStateKey(bridge.to,incoming),next=current.distance+bridge.meters;
   if(next>maxTravel||next>=(distances.get(key)??Infinity))continue;
   distances.set(key,next);
   parent.set(key,{state:current.key,nodes:bridge.nodes,ids:bridge.ids});
   push({node:bridge.to,incoming,key,distance:next});
  }
 }
 if(!winner){
  if(!extended&&eligible.size>0)
   return planReachableExplorerRoad(graph,start,explored,eligible,
    reservedRoads,reservedTargets,role,'extended',allowRoundabout,incomingNode);
  if(!allowRoundabout&&eligible.size>0)
   return planReachableExplorerRoad(graph,start,explored,eligible,
    reservedRoads,reservedTargets,role,'local',true,incomingNode);
  if(diag.reason==='no-connected-class-road'&&diag.visitedPurpleNodes>=maxVisits)
   diag.reason='search-node-budget';
  else if(diag.reason==='no-connected-class-road'&&escapeSearchBudgetHit)
   diag.reason='escape-search-node-budget';
  else if(diag.unsafeOneWaySkipped>0&&diag.reason==='no-connected-class-road')
   diag.reason='one-way-no-legal-exit';
  return {route:null,diagnostic:diag};
 }
 const selected=winner as {from:string;to:string;id:string;state:string};
 const segments:Array<{nodes:string[];ids:string[]}>=[],ringTransit:string[]=[];
 let at=selected.state;
 while(at!==initialKey){
  const step=parent.get(at);if(!step)return {route:null,diagnostic:{...diag,reason:'broken-parent-route'}};
  segments.push(step);at=step.state;
  if(segments.length>maxVisits)return {route:null,diagnostic:{...diag,reason:'route-too-long'}};
 }
 segments.reverse();
 const keys=[start],ids:string[]=[];
 for(const step of segments){
  keys.push(...step.nodes.slice(1));ids.push(...step.ids);
  if(step.ids.length>1)for(const id of step.ids)if(!ringTransit.includes(id))ringTransit.push(id);
 }
 keys.push(selected.to);ids.push(selected.id);
 // Follow connected straight road segments, rather than stop at every OSM
 // micro-edge. A turn is postponed to the next physical junction.
 const discovery=[selected.id];
 let cursor=selected.to,previous=selected.from,meters=0;
 const used=new Set<string>([selected.id]);
 const angle=(a:string,b:string,c:string)=>{
  const p=graph.nodes.get(a),q=graph.nodes.get(b),r=graph.nodes.get(c);
  if(!p||!q||!r)return -1;
  const scale=Math.cos(q[1]*Math.PI/180);
  const ax=(q[0]-p[0])*scale,ay=q[1]-p[1],bx=(r[0]-q[0])*scale,by=r[1]-q[1];
  return (ax*bx+ay*by)/Math.max(1e-12,Math.hypot(ax,ay)*Math.hypot(bx,by));
 };
 for(let i=0;i<30&&meters<2200;i++){
  const forwards=(graph.edges.get(cursor)??[]).filter(e=>
   e.meters>0&&!e.taxiOnly&&eligible.has(e.id)&&!explored.has(e.id)&&
   !used.has(e.id)&&!reservedRoads.has(e.id)&&
   !reservedTargets.has(e.to)&&e.to!==previous&&
   !forbiddenRoadTurn(graph,previous,cursor,e.to,undefined,false,e.id,ids.at(-1)))
    .map(e=>({e,cos:angle(previous,cursor,e.to)}))
    .filter(item=>item.cos>=0.70).sort((a,b)=>b.cos-a.cos);
  const next=forwards.find(item=>safeRoad(cursor,item.e.to,item.e.id))?.e;
  if(!next)break;
  ids.push(next.id);keys.push(next.to);discovery.push(next.id);
  used.add(next.id);meters+=next.meters;previous=cursor;cursor=next.to;
 }
 // If the last segment is one-way and cannot reverse, commit its
 // known legal escape in the SAME assignment so the vehicle never idles in
 // the middle of an unsafe one-way corridor.
 const lastFrom=keys[keys.length-2],lastTo=keys[keys.length-1],
  lastId=ids[ids.length-1];
 // Reversing the final two-way segment is insufficient if a one-way edge
 // earlier in the corridor prevents returning to purple.
 const irreversibleDiscovery=ids.some((id,i)=>!explored.has(id)&&
  !(graph.edges.get(keys[i+1])??[]).some(e=>e.id===id&&e.to===keys[i]&&e.meters>0&&!e.taxiOnly));
 const exit=lastFrom&&lastTo&&lastId?
  safeExit(lastFrom,lastTo,lastId,irreversibleDiscovery):[];
 if(exit===null)return {route:null,diagnostic:{...diag,reason:escapeSearchBudgetHit?'escape-search-node-budget':'one-way-no-legal-exit'}};
 const escapeTransitEdgeIds:string[]=[...ringTransit];
 for(const step of exit??[]){
  keys.push(step.to);ids.push(step.id);
  // Cross-class escape roads remain red, even though the explorer drives on them.
  if(!explored.has(step.id)){
   if(eligible.has(step.id)){if(!discovery.includes(step.id))discovery.push(step.id);}
   else if(!escapeTransitEdgeIds.includes(step.id))escapeTransitEdgeIds.push(step.id);
  }
 }
 const path=keys.map(id=>graph.nodes.get(id)!).filter(Boolean);
 diag.reason='planned';
 return {route:{path,edgeIds:ids,discoveryEdgeIds:discovery,
  escapeTransitEdgeIds,diagnostic:diag},diagnostic:diag};
}
