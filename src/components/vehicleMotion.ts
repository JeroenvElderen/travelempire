import type {Taxi} from '../simulation/taxi';
// Render on the exact road segment used by the movement/discovery integrator.
export function roadAlignedPosition(t:Taxi):[number,number]{
 if(t.waitingForRoadData||t.routeInvalid||t.path.length<2||t.status==='IDLE'||t.status==='PAUSED'||t.status==='REFUELLING'||t.status==='SERVICING')return t.position;
 if(t.leg>=t.path.length-1)return t.path[t.path.length-1];
 const leg=Math.max(0,t.leg);
 const a=t.path[leg],b=t.path[leg+1];
 if(!a||!b)return t.position;
 const dx=(b[0]-a[0])*111320*Math.cos((a[1]+b[1])*Math.PI/360);
 const dy=(b[1]-a[1])*111320;
 const length=Math.hypot(dx,dy);
 const fraction=length>0?Math.max(0,Math.min(1,t.distanceIntoLeg/length)):1;
 return [a[0]+(b[0]-a[0])*fraction,a[1]+(b[1]-a[1])*fraction];
}
export function alignedTaxi(t:Taxi):Taxi{
 const position=roadAlignedPosition(t);
 return position===t.position?t:{...t,position};
}
// Compile only the portion driven between two authoritative snapshots.
// Sampling a frame is O(log traversed legs), never O(the entire saved route).
export type TravelledMotion={points:[number,number][];ends:number[];total:number;start:[number,number];end:[number,number]};
const lengthBetween=(a:[number,number],b:[number,number])=>Math.hypot(
 (b[0]-a[0])*111320*Math.cos((a[1]+b[1])*Math.PI/360),(b[1]-a[1])*111320);
export function compileTravelledMotion(from:Taxi,to:Taxi):TravelledMotion{
 const start=from.position,end=to.position;
 const stationary=(point:[number,number]):TravelledMotion=>({points:[point],ends:[],total:0,start:point,end:point});
 if(!sameDirectedRoute(from,to))return stationary(end);
 if(to.leg<from.leg||to.leg===from.leg&&to.distanceIntoLeg<from.distanceIntoLeg)return stationary(start);
 if(from.leg===to.leg&&from.distanceIntoLeg===to.distanceIntoLeg&&start[0]===end[0]&&start[1]===end[1])return stationary(end);
 const path=to.path;
 if(from.leg<0||from.leg>=path.length-1||to.leg>=path.length)return stationary(end);
 const points:[number,number][]=[start],ends:number[]=[];
 let total=0;
 const append=(p:[number,number])=>{
  const length=lengthBetween(points[points.length-1],p);
  if(!Number.isFinite(length)||length<=0)return;
  total+=length;points.push(p);ends.push(total);
 };
 for(let leg=from.leg;leg<to.leg&&leg<path.length-1;leg++)append(path[leg+1]);
 append(end);
 return {points,ends,total,start,end};
}
export function sampleTravelledMotion(motion:TravelledMotion,fraction:number):{position:[number,number];heading?:number}{
 const {points,ends,total,start,end}=motion;
 if(!ends.length||total<.001)return {position:end};
 const distance=total*Math.max(0,Math.min(1,fraction));
 let low=0,high=ends.length-1;
 while(low<high){const mid=(low+high)>>>1;if(ends[mid]<distance)low=mid+1;else high=mid;}
 const a=points[low],b=points[low+1],before=low?ends[low-1]:0;
 const t=Math.max(0,Math.min(1,(distance-before)/(ends[low]-before)));
 return {position:fraction<=0?start:fraction>=1?end:[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t],
  heading:Math.atan2((b[0]-a[0])*Math.cos((a[1]+b[1])*Math.PI/360),b[1]-a[1])*180/Math.PI};
}
export function positionOnTravelledRoute(from:Taxi,to:Taxi,fraction:number):[number,number]{
 return sampleTravelledMotion(compileTravelledMotion(from,to),fraction).position;
}

// A route extension may share the same edge IDs but a reversed edge has
// different endpoint order. Only interpolate across a directed prefix.
export function sameDirectedRoute(from:Taxi,to:Taxi):boolean{
 if(from.path.length<2||to.path.length<2||from.edgeIds.length>to.edgeIds.length)return false;
 return (from.edgeIds===to.edgeIds||from.edgeIds.every((id,i)=>id===to.edgeIds[i]))&&
  (from.path===to.path||from.path.every((p,i)=>!!to.path[i]&&p[0]===to.path[i][0]&&p[1]===to.path[i][1]));
}
export function staleMotion(from:Taxi,to:Taxi):boolean{
 return sameDirectedRoute(from,to)&&(to.leg<from.leg||
  to.leg===from.leg&&to.distanceIntoLeg+0.001<from.distanceIntoLeg);
}

/** Visual easing only: approximate the speed ramp between confirmed ticks
 * without ever predicting beyond the end or moving backwards on the path. */
export function acceleratedMotionFraction(from:Taxi,to:Taxi,fraction:number):number{
 const f=Math.max(0,Math.min(1,fraction));
 if(!Number.isFinite(from.speedKph)||!Number.isFinite(to.speedKph))return f;
 const a=Math.max(0,from.speedKph??0),b=Math.max(0,to.speedKph??0);
 return a+b>0?(2*a*f+(b-a)*f*f)/(a+b):f*f*(3-2*f);
}
