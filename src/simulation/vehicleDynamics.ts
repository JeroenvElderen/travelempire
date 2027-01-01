import type {Point,Taxi} from './taxi';

export type DrivingDynamics={acceleration:number;braking:number;lateral:number};
/** Comfortable simulation defaults in m/s², not a claim about a specific
 * vehicle's real-world performance. Policies never raise posted limits. */
export function drivingDynamics(vehicle:Pick<Taxi,'kind'|'drivingPolicy'>):DrivingDynamics{
 if(vehicle.kind==='recovery')return {acceleration:1.35,braking:2.7,lateral:1.6};
 if(vehicle.drivingPolicy==='economy')return {acceleration:1.6,braking:2.8,lateral:1.8};
 if(vehicle.drivingPolicy==='performance')return {acceleration:3,braking:3.6,lateral:2.4};
 return {acceleration:2.25,braking:3.2,lateral:2.1};
}
export function brakingEnvelope(exitMps:number,distance:number,braking:number):number{
 return Math.sqrt(Math.max(0,exitMps*exitMps+2*braking*Math.max(0,distance)));
}
/** Local geometry bounds speed at a real graph vertex. Gentle changes
 * need no artificial stop; tight turns are slow, legal U-turns start from rest.
 * Long tangent segments do not imply a huge intersection turning radius. */
export function cornerSpeedMps(a:Point,b:Point,c:Point,lateral=2.1):number{
 const scale=Math.cos(b[1]*Math.PI/180)*111320;
 const ux=(b[0]-a[0])*scale,uy=(b[1]-a[1])*111320;
 const vx=(c[0]-b[0])*scale,vy=(c[1]-b[1])*111320;
 const l1=Math.hypot(ux,uy),l2=Math.hypot(vx,vy);
 if(l1<.01||l2<.01)return Infinity;
 const cosine=Math.max(-1,Math.min(1,(ux*vx+uy*vy)/(l1*l2)));
 const degrees=Math.acos(cosine)*180/Math.PI;
 if(degrees<4)return Infinity;
 if(degrees>=165)return 0;
 const radians=degrees*Math.PI/180;
 const radius=Math.max(2,Math.min(160,Math.min(l1,l2)*.5/Math.tan(radians/2)));
 const geometric=Math.sqrt(lateral*radius);
 // Restrict tight junctions on long straight approach legs too. This is
 // a continuous conservative turning-speed curve, not a road speed limit.
 const angleCap=(degrees<=45?100-(degrees-4)*55/41:
  degrees<=90?45-(degrees-45)*23/45:22-(degrees-90)*14/75)/3.6;
 return Math.max(2,Math.min(geometric,angleCap));
}

export type LegMotion={distance:number;seconds:number;speed:number;arrived:boolean};
/** Exact piecewise constant-acceleration integration. Switch analytically
 * between accelerate, cruise and brake phases (no tick-rate dependency).
 * All distances and speeds are SI units. */
export function integrateLegMotion(initialMps:number,capMps:number,exitMps:number,remaining:number,seconds:number,profile:DrivingDynamics):LegMotion{
 const eps=1e-7;
 if(remaining<=eps)return {distance:Math.max(0,remaining),seconds:0,speed:Math.max(0,Math.min(initialMps,exitMps)),arrived:true};
 if(seconds<=0||!Number.isFinite(seconds))return {distance:0,seconds:0,speed:Math.max(0,initialMps),arrived:false};
 const cap=Math.max(.15,capMps),exit=Math.max(0,Math.min(cap,exitMps));
 const a=profile.acceleration,b=profile.braking;
 // A stale saved speed can be physically impossible near a changed stop.
 // Recover within an emergency braking envelope; never blow past a vertex.
 let v=Math.max(0,Math.min(Number.isFinite(initialMps)?initialMps:0,brakingEnvelope(exit,remaining,8)));
 let d=remaining,time=seconds;
 for(let phase=0;phase<12&&time>eps&&d>eps;phase++){
  const brakingDist=Math.max(0,(v*v-exit*exit)/(2*b));
  let rate=0,phaseSeconds=0;
  if(v>exit+eps&&brakingDist>=d-eps){
   rate=-(v*v-exit*exit)/(2*d);phaseSeconds=2*d/(v+exit);
  }else if(v>cap+eps){
   rate=-b;phaseSeconds=(v-cap)/b;
  }else if(v<cap-eps){
   const peak=Math.min(cap,Math.sqrt(Math.max(0,(2*a*b*d+b*v*v+a*exit*exit)/(a+b))));
   if(peak>v+eps){rate=a;phaseSeconds=(peak-v)/a;}
   else if(v>exit+eps){rate=-(v*v-exit*exit)/(2*d);phaseSeconds=2*d/(v+exit);}
   else{rate=a;phaseSeconds=Math.min(time,Math.sqrt(2*d/a));}
  }else{
   phaseSeconds=Math.max(0,(d-brakingDist)/Math.max(v,eps));
   if(phaseSeconds<=eps&&v>exit+eps){rate=-(v*v-exit*exit)/(2*d);phaseSeconds=2*d/(v+exit);}
  }
  // Also bound the phase by the actual endpoint. This matters when an
  // imported or changed speed limit requires deceleration immediately.
  const finalSq=v*v+2*rate*d;
  const endpointSeconds=finalSq>=-eps&&v+Math.sqrt(Math.max(0,finalSq))>eps?
   2*d/(v+Math.sqrt(Math.max(0,finalSq))):Infinity;
  const step=Math.min(time,phaseSeconds,endpointSeconds);
  if(!(step>0))break;
  const moved=Math.max(0,v*step+rate*step*step/2);
  d=Math.max(0,d-moved);v=Math.max(0,v+rate*step);time=Math.max(0,time-step);
 }
 const arrived=d<=1e-5;
 return {distance:arrived?remaining:remaining-d,seconds:seconds-time,speed:arrived?Math.min(v,exit):v,arrived};
}
