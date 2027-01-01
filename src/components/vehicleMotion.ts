import type {Taxi} from '../simulation/taxi';
// Render on the exact road segment used by the movement/discovery integrator.
export function roadAlignedPosition(t:Taxi):[number,number]{
 if(t.path.length<2||t.status==='IDLE'||t.status==='PAUSED'||t.status==='REFUELLING'||t.status==='SERVICING')return t.position;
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
// Interpolate the distance travelled along the actual OSM route, not the
// straight chord between simulation snapshots (which cuts across corners).
export function positionOnTravelledRoute(from:Taxi,to:Taxi,fraction:number):[number,number]{
 const start=from.position,end=to.position;
 if(sameDirectedRoute(from,to)&&(to.leg<from.leg||to.leg===from.leg&&to.distanceIntoLeg<from.distanceIntoLeg))return start;
 if(fraction<=0)return start;
 if(fraction>=1)return end;
 if(!sameDirectedRoute(from,to)){
  return end;
 }
 const path=to.path;
 // On a mission transition, the old and new routes differ: don't attempt
 // to traverse unrelated geometry.
 if(from.leg>to.leg||from.leg>=path.length-1||to.leg>=path.length)return end;
 const points:[number,number][]=[start];
 for(let leg=from.leg;leg<to.leg&&leg<path.length-1;leg++)points.push(path[leg+1]);
 points.push(end);
 const distances:number[]=[];let total=0;
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i];
  const dx=(b[0]-a[0])*111320*Math.cos((a[1]+b[1])*Math.PI/360);
  const dy=(b[1]-a[1])*111320;
  const length=Math.hypot(dx,dy);distances.push(length);total+=length;
 }
 if(total<0.001)return end;
 let remaining=total*fraction;
 for(let i=0;i<distances.length;i++){
  if(remaining<=distances[i]||i===distances.length-1){
   const t=distances[i]>0?Math.min(1,remaining/distances[i]):1;
   return [points[i][0]+(points[i+1][0]-points[i][0])*t,points[i][1]+(points[i+1][1]-points[i][1])*t];
  }
  remaining-=distances[i];
 }
 return end;
}

// A route extension may share the same edge IDs but a reversed edge has
// different endpoint order. Only interpolate across a directed prefix.
export function sameDirectedRoute(from:Taxi,to:Taxi):boolean{
 if(from.path.length<2||to.path.length<2||from.edgeIds.length>to.edgeIds.length)return false;
 return from.edgeIds.every((id,i)=>id===to.edgeIds[i])&&
  from.path.every((p,i)=>!!to.path[i]&&p[0]===to.path[i][0]&&p[1]===to.path[i][1]);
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
