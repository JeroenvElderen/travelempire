/** Bounded coverage planning. Coordinates select data cells only; they
 * never create road edges or authorize movement. */
import type {Point} from '../simulation/taxi';
export const validWorldPoint=(p:Point)=>Number.isFinite(p[0])&&Number.isFinite(p[1])&&p[0]>=-180&&p[0]<180&&p[1]>=-90&&p[1]<90;
const gridIndex=(value:number,size:number)=>Math.floor(value/size+1e-10);
const wrap=(value:number,min:number,count:number)=>((value-min)%count+count)%count+min;
export function coverageCell(x:number,y:number,size:number):string|undefined{
 const halfX=Math.round(180/size),halfY=Math.round(90/size);
 if(y< -halfY||y>=halfY)return;
 return wrap(x,-halfX,halfX*2)+'_'+y;
}
const localMeters=(a:Point,b:Point)=>Math.hypot((a[0]-b[0])*111320*Math.cos((a[1]+b[1])*Math.PI/360),(a[1]-b[1])*111320);
/** Exact grid traversal across the bounded route corridor. A 3 km sample
 * can skip narrow live cells, especially at high latitudes. At grid corners
 * also include the two touching cells so no boundary edge is missed. */
export function routeCoverageCells(path:readonly Point[],size:number,maxMeters=6000,maxCells=40,maxSegments=512):string[]{
 if(!path.length||!validWorldPoint(path[0])||!(size>0)||maxCells<=0||maxMeters<0)return [];
 const result=new Set<string>();
 const add=(x:number,y:number)=>{const cell=coverageCell(x,y,size);if(cell&&result.size<maxCells)result.add(cell);};
 let budget=maxMeters;
 add(gridIndex(path[0][0],size),gridIndex(path[0][1],size));
 for(let i=1;i<path.length&&i<=maxSegments&&result.size<maxCells&&budget>0;i++){
  const a=path[i-1],raw=path[i];if(!validWorldPoint(a)||!validWorldPoint(raw))break;
  // At the dateline use the adjacent world copy, not a 360° corridor.
  let lng=raw[0];if(lng-a[0]>180)lng-=360;else if(lng-a[0]<-180)lng+=360;
  const b:Point=[lng,raw[1]],length=localMeters(a,b);
  if(!length)continue;
  const fraction=Math.min(1,budget/length);
  const x0=a[0]/size,y0=a[1]/size,x1=(a[0]+(b[0]-a[0])*fraction)/size,y1=(a[1]+(b[1]-a[1])*fraction)/size;
  let x=gridIndex(a[0],size),y=gridIndex(a[1],size);
  const dx=x1-x0,dy=y1-y0,sx=Math.sign(dx),sy=Math.sign(dy);
  const deltaX=sx?1/Math.abs(dx):Infinity,deltaY=sy?1/Math.abs(dy):Infinity;
  let tx=sx?Math.max(0,((sx>0?x+1:x)-x0)/dx):Infinity;
  let ty=sy?Math.max(0,((sy>0?y+1:y)-y0)/dy):Infinity;
  add(x,y);
  for(let n=0;n<maxCells*3&&result.size<maxCells&&Math.min(tx,ty)<=1+1e-9;n++){
   if(Math.abs(tx-ty)<1e-9){add(x+sx,y);add(x,y+sy);x+=sx;y+=sy;tx+=deltaX;ty+=deltaY;}
   else if(tx<ty){x+=sx;tx+=deltaX;}else{y+=sy;ty+=deltaY;}
   add(x,y);
  }
  budget-=length*fraction;
 }
 return [...result];
}
/** Search only the connected ring of already loaded, nonempty regions.
 * A stationary scout can grow beyond its first four neighbours without
 * requesting an unrelated island or repeatedly fetching empty ocean cells. */
export function connectedCoverageFrontier(start:string,size:number,isCovered:(id:string)=>boolean,canRequest:(id:string)=>boolean,maxRing=4):string[]{
 const [cx,cy]=start.split('_').map(Number);
 if(!Number.isInteger(cx)||!Number.isInteger(cy)||maxRing<0)return [];
 if(!isCovered(start))return canRequest(start)?[start]:[];
 const seen=new Set<string>([start]),queue:[number,number][]=[[0,0]],result:string[]=[];
 for(let i=0;i<queue.length;i++){
  const [dx,dy]=queue[i];
  for(const [a,b] of [[dx-1,dy],[dx+1,dy],[dx,dy-1],[dx,dy+1]]){
   if(Math.abs(a)+Math.abs(b)>maxRing)continue;
   const cell=coverageCell(cx+a,cy+b,size);if(!cell||seen.has(cell))continue;
   seen.add(cell);
   if(isCovered(cell))queue.push([a,b]);
   else if(canRequest(cell))result.push(cell);
  }
 }
 return result;
}
