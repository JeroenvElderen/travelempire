export type RenderBounds={west:number;east:number;south:number;north:number};
/** Cull only outside a generous viewport margin; normalize wrapped longitudes
 * so vehicles crossing the date line do not disappear spuriously. */
export function withinMarkerViewport(point:readonly [number,number],bounds:RenderBounds,padding=.2):boolean{
 let {west,east,south,north}=bounds;
 const [lng,lat]=point;
 if(![west,east,south,north,lng,lat].every(Number.isFinite))return true;
 if(east<west)east+=360*Math.ceil((west-east)/360);
 const span=east-west,latPadding=Math.max(.00005,(north-south)*padding);
 if(lat<south-latPadding||lat>north+latPadding)return false;
 if(span>=360)return true;
 const center=(west+east)/2;
 const wrapped=lng+360*Math.round((center-lng)/360);
 const lngPadding=Math.max(.00005,span*padding);
 return wrapped>=west-lngPadding&&wrapped<=east+lngPadding;
}
/** Only visual cadence changes; the simulation still uses its own clock. */
export function markerFrameInterval(mobile:boolean,visibleCount:number,mapMoving:boolean):number{
 if(!mobile)return 0;
 return mapMoving||visibleCount>=60?50:32;
}
type FrameScheduler={request:(cb:(time:number)=>void)=>number;cancel:(id:number)=>void};
/** One pending RAF at most; no hidden-tab callbacks or idle animation churn.
 * A snapshot, viewport change, or resume can wake the loop. */
export function createVisibleFrameLoop(scheduler:FrameScheduler,visible:()=>boolean,step:(time:number)=>boolean){
 let pending:number|null=null,disposed=false;
 const pause=()=>{if(pending!==null){scheduler.cancel(pending);pending=null;}};
 const wake=()=>{
  if(disposed||pending!==null||!visible())return;
  pending=scheduler.request(time=>{
   pending=null;
   if(!disposed&&visible()&&step(time))wake();
  });
 };
 const dispose=()=>{disposed=true;pause();};
 return {wake,pause,dispose};
}
/** Immutable discovery arrays only: reuse the existing Set on a verified
 * append, but rebuild on a reset, reorder or replacement (including reload). */
export function updateDiscoveryIndex(previous:readonly string[],known:Set<string>,next:readonly string[]):{known:Set<string>;additions:string[];replaced:boolean}{
 if(previous===next)return {known,additions:[],replaced:false};
 const append=next.length>=previous.length&&previous.every((id,i)=>id===next[i]);
 if(append){
  const additions:string[]=[];
  for(let i=previous.length;i<next.length;i++)if(!known.has(next[i])){known.add(next[i]);additions.push(next[i]);}
  return {known,additions,replaced:false};
 }
 const replacement=new Set(next);
 return {known:replacement,additions:[...replacement].filter(id=>!known.has(id)),replaced:true};
}
