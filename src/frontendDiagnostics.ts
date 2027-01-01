// In-memory frontend performance diagnostics. No coordinates, identifiers or save data.
export type DiagnosticEntry={ms:number;category:string;message:string};
type Entry=DiagnosticEntry;
const entries:Entry[]=[];
export function diagnosticEntries():DiagnosticEntry[]{return entries.slice()}
export function clearDiagnostics(){entries.length=0}
const started=performance.now();
const buildId=import.meta.env.VITE_BUILD_ID||'unknown';
const buildTime=import.meta.env.VITE_BUILD_TIME||'not supplied';
let hiddenAt:number|null=null;
let lastFrame=performance.now();
let frameCount=0,frameTotal=0,frameWorst=0,frameDrops=0;
let lastSample=performance.now();
let frameRequest:number|null=null,sampleTimer:number|null=null;
function stopFrameSampling(){if(frameRequest!==null)cancelAnimationFrame(frameRequest);if(sampleTimer!==null)window.clearTimeout(sampleTimer);frameRequest=null;sampleTimer=null;}
function startFrameSampling(){
 if(document.hidden||frameRequest!==null||sampleTimer!==null)return;
 lastFrame=performance.now();lastSample=lastFrame;frameCount=0;frameTotal=0;frameWorst=0;frameDrops=0;
 frameRequest=requestAnimationFrame(frame);
}
export function diagnostic(category:string,message:string){
 entries.push({ms:Math.round(performance.now()),category,message});
 if(entries.length>1500)entries.shift();
}
function frame(now:number){
 frameRequest=null;if(document.hidden)return;
 const gap=now-lastFrame;lastFrame=now;
 if(gap>0&&gap<5000){frameCount++;frameTotal+=gap;frameWorst=Math.max(frameWorst,gap);if(gap>50)frameDrops++;}
 if(now-lastSample>=2000){
  diagnostic('frames',`fps=${Math.round(frameCount*1000/(now-lastSample))} avg=${Math.round(frameTotal/Math.max(1,frameCount))}ms worst=${Math.round(frameWorst)}ms gaps>50ms=${frameDrops} visibility=${document.visibilityState}`);
  // Sample a two-second window every ten seconds instead of forcing an
  // animation frame continuously even when the map and fleet are idle.
  sampleTimer=window.setTimeout(()=>{sampleTimer=null;startFrameSampling();},8000);
  return;
 }
 frameRequest=requestAnimationFrame(frame);
}
if(typeof window!=='undefined'){
 diagnostic('session',`diagnostics enabled build=${buildId} builtAt=${buildTime}`);
 const navigation=performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming|undefined;
 const discarded=(document as Document&{wasDiscarded?:boolean}).wasDiscarded;
 diagnostic('session:navigation',`type=${navigation?.type??'unknown'} wasDiscarded=${discarded??'unsupported'} visibility=${document.visibilityState}`);
 try{
  const lastExit=sessionStorage.getItem('travelempire.last-exit');
  diagnostic('session:previous-exit',lastExit??'none recorded');
  sessionStorage.setItem('travelempire.last-exit','active');
  window.addEventListener('pagehide',()=>sessionStorage.setItem('travelempire.last-exit','pagehide'));
 }catch{/* session storage can be unavailable in private browsing */}

 startFrameSampling();
 window.addEventListener('error',e=>diagnostic('error',String(e.message).slice(0,400)));
 const nativeWarn=console.warn.bind(console),nativeError=console.error.bind(console);
 const describe=(values:unknown[])=>values.map(v=>{try{return typeof v==='string'?v:v instanceof Error?v.message:JSON.stringify(v)}catch{return String(v)}}).join(' ').slice(0,450);
 console.warn=(...values:unknown[])=>{diagnostic('console:warn',describe(values));nativeWarn(...values)};
 console.error=(...values:unknown[])=>{diagnostic('console:error',describe(values));nativeError(...values)};
 window.addEventListener('unhandledrejection',e=>diagnostic('promise',String(e.reason).slice(0,250)));
 document.addEventListener('visibilitychange',()=>{const now=performance.now();if(document.visibilityState==='hidden'){stopFrameSampling();hiddenAt=now;diagnostic('visibility','hidden');}else{startFrameSampling();diagnostic('visibility',`visible backgroundMs=${hiddenAt===null?'unknown':Math.round(now-hiddenAt)}`);hiddenAt=null;}});
 window.addEventListener('pageshow',e=>{startFrameSampling();diagnostic('lifecycle',`pageshow persisted=${e.persisted}`);});
 window.addEventListener('pagehide',e=>{stopFrameSampling();diagnostic('lifecycle',`pagehide persisted=${e.persisted}`);});
 try{
  const observer=new PerformanceObserver(list=>{for(const e of list.getEntries())diagnostic('longtask',`duration=${Math.round(e.duration)}ms`);});
  observer.observe({entryTypes:['longtask']});
 }catch{/* Safari may not expose longtask entries. */}
}
export function diagnosticReport(){
 const nav=performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming|undefined;
 return ['TravelEmpire full frontend diagnostics',`Build: ${buildId}`,`Built at: ${buildTime}`,`Elapsed: ${Math.round(performance.now()-started)}ms`,`Navigation: ${nav?JSON.stringify({domInteractive:Math.round(nav.domInteractive),loadEventEnd:Math.round(nav.loadEventEnd)}):'unavailable'}`,`User agent: ${navigator.userAgent}`,`Entries: ${entries.length} (latest 1500)`,...entries.map(e=>`${e.ms}ms | ${e.category} | ${e.message}`)].join('\n');
}
