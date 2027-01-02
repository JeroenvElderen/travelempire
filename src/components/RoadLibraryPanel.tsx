import {useEffect,useRef,useState} from 'react';
import {Database,Download,RefreshCw,ShieldCheck,X} from 'lucide-react';
import {cacheAllRoadPackages,roadLibrarySnapshot,type RoadLibrarySnapshot,type RoadDownloadProgress} from '../data/roadTiles';
import {requestRoadStoragePersistence} from '../data/roadPackageCache';
import './road-library.css';

type Location={lng:number;lat:number;label:string};
const formatBytes=(bytes:number|undefined)=>bytes===undefined?'Unavailable':bytes>=1e9?(bytes/1e9).toFixed(2)+' GB':(bytes/1e6).toFixed(1)+' MB';
export default function RoadLibraryPanel({location,onClose}:{location:Location;onClose:()=>void}){
 const [radius,setRadius]=useState(15),[snapshot,setSnapshot]=useState<RoadLibrarySnapshot|null>(null);
 const [loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [progress,setProgress]=useState<RoadDownloadProgress|null>(null);
 const abort=useRef<AbortController|null>(null),alive=useRef(true),revision=useRef(0);
 const closeRef=useRef<HTMLButtonElement>(null);
 const refresh=async(keepError=false)=>{
  const token=++revision.current;setLoading(true);if(!keepError)setError('');
  try{
   const next=await roadLibrarySnapshot([location.lng,location.lat],radius);
   if(alive.current&&token===revision.current)setSnapshot(next);
  }catch(e){if(alive.current&&token===revision.current)setError(String(e));}
  finally{if(alive.current&&token===revision.current)setLoading(false);}
 };
 useEffect(()=>{
  alive.current=true;closeRef.current?.focus();
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};
  window.addEventListener('keydown',key);
  return()=>{alive.current=false;abort.current?.abort();window.removeEventListener('keydown',key);};
 },[]);
 useEffect(()=>{setSnapshot(null);void refresh();return()=>{revision.current++;};},[radius,location.lng,location.lat]);
 const save=async()=>{
  if(!snapshot||abort.current)return;
  const ids=snapshot.packages.map(p=>p.id);
  if(!ids.length)return;
  setError('');setNotice('');
  const controller=new AbortController();abort.current=controller;
  setProgress({completed:snapshot.packages.filter(p=>p.saved).length,total:ids.length,failed:0,active:true});
  try{
   await cacheAllRoadPackages(controller.signal,p=>{if(alive.current)setProgress(p);},ids);
   if(alive.current)setNotice('Selected static packages are saved on this device.');
  }catch(e){if(alive.current){if(controller.signal.aborted)setNotice('Download stopped. Completed packages are kept.');else setError(String(e));}}
  finally{
   abort.current=null;
   if(alive.current){setProgress(p=>p?{...p,active:false}:null);await refresh(true);}
  }
 };
 const protect=async()=>{
  const granted=await requestRoadStoragePersistence();
  if(!alive.current)return;
  setNotice(granted===true?'Persistent storage granted.':granted===false?'Browser did not grant persistent storage. Roads remain cached while storage is retained.':'Persistent storage is unavailable in this browser.');
  await refresh();
 };
 const busy=progress?.active===true,saved=snapshot?.packages.filter(p=>p.saved).length??0,total=snapshot?.packages.length??0;
 return <div className="road-library-overlay" onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
  <section className="road-library-panel" role="dialog" aria-modal="true" aria-labelledby="road-library-title">
   <header className="road-library-header">
    <span className="road-library-icon"><Database size={24}/></span>
    <div><h2 id="road-library-title">Road library</h2><p>Saved on this device</p></div>
    <button ref={closeRef} type="button" className="road-library-close" onClick={onClose} aria-label="Close road library"><X size={21}/></button>
   </header>
   <div className="road-library-stats">
    <div><small>Static packages</small><strong>{snapshot?.savedPackages??'—'}</strong></div>
    <div><small>Live OSM regions</small><strong>{snapshot?.liveRegions??'—'}</strong></div>
    <div><small>Site storage used</small><strong>{formatBytes(snapshot?.storage.usage)}</strong></div>
    <div><small>Storage protection</small><strong>{snapshot?.storage.persistent===true?'Granted':snapshot?.storage.persistent===false?'Not granted':'Unknown'}</strong></div>
   </div>
   <div className="road-library-controls">
    <div><h3>Download nearby roads</h3><p>Around {location.label}</p></div>
    <label>Radius <select aria-label="Download radius" value={radius} disabled={busy} onChange={e=>setRadius(Number(e.target.value))}><option value={5}>5 km</option><option value={15}>15 km</option><option value={30}>30 km</option></select></label>
   </div>
   <div className="road-library-status" aria-live="polite">
    {loading?'Checking local packages…':total? `${saved} of ${total} available static packages saved`:'No static packages available in this area. Live roads will be saved as vehicles explore.'}
   </div>
   {total>0&&<div className="road-library-meter"><span style={{width:`${(busy&&progress?.total?progress.completed/progress.total:saved/total)*100}%`}}/></div>}
   {busy&&progress&&<p className="road-library-progress" aria-live="polite">Downloading {progress.completed} / {progress.total}</p>}
   {error&&<p className="road-library-error" role="alert">{error}</p>}
   {notice&&<p className="road-library-notice" role="status">{notice}</p>}
   <div className="road-library-actions">
    {busy?<button type="button" className="road-library-primary" onClick={()=>abort.current?.abort()}>Stop download</button>:<button type="button" className="road-library-primary" disabled={loading||!snapshot?.cacheAvailable||!total||saved===total} onClick={()=>void save()}><Download size={18}/> Save nearby roads</button>}
    <button type="button" className="road-library-secondary" disabled={busy||loading} onClick={()=>void refresh()} aria-label="Refresh road library"><RefreshCw size={17}/></button>
   </div>
   <button type="button" className="road-library-protect" disabled={snapshot?.storage.persistent===true} onClick={()=>void protect()}><ShieldCheck size={18}/> Request persistent storage</button>
   <p className="road-library-footnote">Static packages may cover part of the selected radius; remaining OSM roads are cached on demand. Site storage includes your saves and other assets. Downloaded roads are kept when restarting the game, but the browser can still remove website data.</p>
  </section>
 </div>;
}
