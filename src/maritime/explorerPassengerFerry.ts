import type {FerryNetwork} from './ferries';
import type {Point,RoadGraph,Taxi} from '../simulation/taxi';
import {meters,nearest} from '../simulation/taxi';
import {explorerClassEligible} from '../simulation/explorerRoles';

export type PassengerFerryOffer={
 routeId:string;fromPortId:string;toPortId:string;
 boarding:Point;destination:Point;geometry:Point[];
 durationMinutes:number;ticketEuros:number;seedRoadId?:string;
};

/** A vehicle ticket is not a route ownership purchase. Charged once at departure. */
export function passengerFerryTicketEuros(durationMinutes:number):number{
 return Math.round(Math.max(10,Math.min(100,10+durationMinutes*0.18))*100)/100;
}
/** Examine only the local road area near the destination, with strict work limits. */
function hasDestinationWork(graph:RoadGraph,start:string,role:Taxi['explorerRole'],discovered:ReadonlySet<string>):boolean{
 const anchor=graph.nodes.get(start);if(!anchor)return false;
 const queue=[start],visited=new Set([start]);
 for(let cursor=0;cursor<queue.length&&cursor<850;cursor++){
  const node=queue[cursor],point=graph.nodes.get(node);
  if(!point||meters(point,anchor)>2200)continue;
  for(const edge of graph.edges.get(node)??[]){
   if(edge.meters<=0||edge.taxiOnly||!explorerClassEligible(role,edge.highway))continue;
   if(!discovered.has(edge.id))return true;
   if((discovered.has(edge.id)||node===start)&&visited.size<950&&!visited.has(edge.to)){
    visited.add(edge.to);queue.push(edge.to);
   }
  }
 }
 return false;
}
function accessibleNode(graph:RoadGraph,p:Point):{id:string;point:Point}|null{
 const id=nearest(graph,p),point=id?graph.nodes.get(id):undefined;
 return point&&meters(point,p)<=300?{id,point}:null;
}
/** Only a real drivable outgoing road can seed a fresh ferry arrival.
 * No class hierarchy: prefer an existing discovered connection, or the
 * shortest legal local road when the destination network is untouched. */
function destinationSeed(graph:RoadGraph,anchor:string,discovered:ReadonlySet<string>):{available:boolean;seedRoadId?:string}{
 const edges=(graph.edges.get(anchor)??[]).filter(e=>e.meters>0&&!e.taxiOnly&&explorerClassEligible(undefined,e.highway));
 if(edges.some(e=>discovered.has(e.id)))return {available:true};
 const first=edges.sort((a,b)=>a.meters-b.meters||a.id.localeCompare(b.id))[0];
 return first?{available:true,seedRoadId:first.id}:{available:false};
}
/** Limited topological checks; missing destination data must be loaded first. */
export function choosePassengerFerry(
 explorer:Taxi,network:FerryNetwork,graph:RoadGraph,discovered:ReadonlySet<string>,
):PassengerFerryOffer|null{
 if(explorer.kind!=='explorer'||explorer.status!=='IDLE'||explorer.ferryTrip)return null;
 const portsById=new Map(network.ports.map(p=>[p.id,p]));
 const starts=network.ports.map(p=>({p,distance:meters(explorer.position,p.roadAccess??p.position)}))
  .filter(item=>item.distance<=7500)
  .sort((a,b)=>a.distance-b.distance).slice(0,3);
 if(!starts.length)return null;
 const visited=new Set(explorer.ferryVisitedPorts??[]);
 let best:PassengerFerryOffer|null=null,bestScore=Infinity;
 for(const {p:source,distance} of starts){
  const options=network.routes.filter(r=>r.from===source.id||r.to===source.id).slice(0,12);
  if(!options.length)continue;
  const boarding=accessibleNode(graph,source.roadAccess??source.position);
  if(!boarding)continue;
  // Ferry departures must be reachable on an already discovered road.
  if(!(graph.edges.get(boarding.id)??[]).some(e=>!e.taxiOnly&&e.meters>0&&discovered.has(e.id)))continue;
  for(const ferry of options){
   const reverse=ferry.to===source.id;
   const destinationPortId=reverse?ferry.from:ferry.to;
   if(visited.has(destinationPortId))continue;
   const dest=portsById.get(destinationPortId);
   if(!dest||meters(source.position,dest.position)<800)continue;
   const destination=accessibleNode(graph,dest.roadAccess??dest.position);
   if(!destination||!hasDestinationWork(graph,destination.id,explorer.explorerRole,discovered))continue;
   const gate=destinationSeed(graph,destination.id,discovered);
   if(!gate.available)continue;
   const score=distance+ferry.durationMinutes*20;
   if(score>=bestScore)continue;
   bestScore=score;
   best={routeId:ferry.id,fromPortId:source.id,toPortId:dest.id,
    boarding:boarding.point,destination:destination.point,
    geometry:reverse?[...ferry.geometry].reverse():ferry.geometry,
    durationMinutes:ferry.durationMinutes,ticketEuros:passengerFerryTicketEuros(ferry.durationMinutes),
     seedRoadId:gate.seedRoadId};
  }
 }
 return best;
}
export function ferryPosition(geometry:Point[],fraction:number):Point{
 if(!geometry.length)return [0,0];
 if(geometry.length===1)return geometry[0];
 const progress=Math.max(0,Math.min(1,fraction));
 const lengths:number[]=[];let total=0;
 for(let i=1;i<geometry.length;i++){const length=meters(geometry[i-1],geometry[i]);lengths.push(length);total+=length;}
 if(total<=0)return geometry[0];
 let distance=total*progress;
 for(let i=0;i<lengths.length;i++){
  if(distance>lengths[i]&&i<lengths.length-1){distance-=lengths[i];continue;}
  const a=geometry[i],b=geometry[i+1],t=lengths[i]?Math.min(1,distance/lengths[i]):0;
  return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
 }
 return geometry[geometry.length-1];
}
