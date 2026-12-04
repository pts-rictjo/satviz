import {useEffect,useMemo,useRef,useState} from "react";
import {Activity,Atom,ChevronRight,FileUp,Pause,Play,Search,SkipBack,SkipForward,Orbit,Info,AlertCircle} from "lucide-react";
import Scene from "./components/Scene";
import {loadSimulation} from "./lib/loadSimulation";
import {useStore} from "./store";
import type {Particle} from "./types";
export default function App(){
 const [trj,setTrj]=useState<File|null>(null),[meta,setMeta]=useState<File|null>(null),[ledger,setLedger]=useState<File|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[query,setQuery]=useState("");
 const [sourceMode,setSourceMode]=useState<"browser"|"server">("browser"),[serverRuns,setServerRuns]=useState<Array<{name:string;meta:string;ledger:string}>>([]),[serverRun,setServerRun]=useState("");
 const sim=useStore(s=>s.simulation),setSim=useStore(s=>s.setSimulation),frame=useStore(s=>s.frame),setFrame=useStore(s=>s.setFrame),selected=useStore(s=>s.selected),select=useStore(s=>s.select),playing=useStore(s=>s.playing),setPlaying=useStore(s=>s.setPlaying),speed=useStore(s=>s.speed),setSpeed=useStore(s=>s.setSpeed);
 const inputTrj=useRef<HTMLInputElement>(null),inputMeta=useRef<HTMLInputElement>(null),inputLedger=useRef<HTMLInputElement>(null);
 const particles=sim?.ledger.particles??[];
 const filtered=useMemo(()=>particles.filter(p=>p.name.toLowerCase().includes(query.toLowerCase())||p.type.toLowerCase().includes(query.toLowerCase())),[particles,query]);
 const current=selected===null?null:particles[selected];
 async function refreshServer(){setError("");try{const r=await fetch("/api/simulations");if(!r.ok)throw new Error("Servern svarade inte.");setServerRuns(await r.json());}catch(e){setError(e instanceof Error?e.message:"Kunde inte nå lokal server.");}}
 async function openFiles(){setBusy(true);setError("");try{
   if(sourceMode==="browser"){if(!trj||!meta||!ledger)throw new Error("Välj .trj, .meta.json och .ledger.json.");setSim(await loadSimulation(trj,meta,ledger));}
   else {if(!serverRun)throw new Error("Välj en simulering från servern.");const run=serverRuns.find(x=>x.name===serverRun);if(!run)throw new Error("Simuleringen finns inte i serverlistan.");const [tb,mb,lb]=await Promise.all([fetch(`/api/files/${encodeURIComponent(run.name)}`),fetch(`/api/files/${encodeURIComponent(run.meta)}`),fetch(`/api/files/${encodeURIComponent(run.ledger)}`)]);if(!tb.ok||!mb.ok||!lb.ok)throw new Error("Kunde inte läsa alla tre filer från servern.");const files=await Promise.all([tb.blob(),mb.blob(),lb.blob()]);setSim(await loadSimulation(new File([files[0]],run.name),new File([files[1]],run.meta),new File([files[2]],run.ledger)));}
 }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}

 useEffect(()=>{if(!playing||!sim)return;const id=window.setInterval(()=>{const f=useStore.getState().frame;if(f>=sim.trajectory.frameCount-1){setPlaying(false);return;}setFrame(Math.min(sim.trajectory.frameCount-1,f+Math.max(1,Math.round(speed))));},80);return()=>clearInterval(id);},[playing,sim,speed,setFrame,setPlaying]);
 const choose=(p:Particle)=>select(p.index);
 const links=sim?.ledger.interaction_ledger?.satellite_parent_links??[];
 const childCount=(idx:number)=>links.find(l=>l.parent_index===idx)?.satellite_indices.length??0;
 const parentIndex=(idx:number)=>links.find(l=>l.satellite_indices.includes(idx))?.parent_index;
 return <main className="app-shell">
  <header className="topbar"><div className="brand"><div className="brand-mark"><Atom size={21}/></div><div><strong>SATELLITIC</strong><span>TRAJECTORY EXPLORER</span></div></div><div className="top-status"><span className="status-dot"/>{sim?"SIMULATION LOADED":"AWAITING DATA"}<span className="version">v0.1 · MAIN SIMULATOR</span></div></header>
  <div className="workspace">
   <aside className="sidebar">
    <section className="panel-section"><div className="section-title"><span>DATA SOURCE</span><span className="step-tag">01 / LOAD</span></div>
     <div className="source-tabs"><button className={sourceMode==="browser"?"chosen":""} onClick={()=>setSourceMode("browser")}>BROWSER FILES</button><button className={sourceMode==="server"?"chosen":""} onClick={()=>{setSourceMode("server");void refreshServer();}}>LOCAL SERVER</button></div>
     {sourceMode==="server"?<><div className="server-select"><select value={serverRun} onChange={e=>setServerRun(e.target.value)}><option value="">Select a simulation…</option>{serverRuns.map(r=><option key={r.name} value={r.name}>{r.name}</option>)}</select><button onClick={()=>void refreshServer()} title="Refresh server list">↻</button></div><p className="microcopy">Server directory is configured with SATELLITIC_DATA_DIR.</p></>:null}

     {sourceMode==="browser"?<><div className="file-pick" onClick={()=>inputTrj.current?.click()}><FileUp size={17}/><div><b>{trj?.name??"Trajectory (.trj)"}</b><small>Binary TRJX · positions / velocity</small></div><ChevronRight size={15}/></div>
     <input ref={inputTrj} hidden type="file" accept=".trj" onChange={e=>setTrj(e.target.files?.[0]??null)}/>
     <div className="file-pick compact" onClick={()=>inputMeta.current?.click()}><div><b>{meta?.name??"Metadata (.meta.json)"}</b><small>Frame timing and particle registry</small></div><ChevronRight size={15}/></div>
     <input ref={inputMeta} hidden type="file" accept=".json" onChange={e=>setMeta(e.target.files?.[0]??null)}/>
     <div className="file-pick compact" onClick={()=>inputLedger.current?.click()}><div><b>{ledger?.name??"Topology (.ledger.json)"}</b><small>Masses, radii and parent links</small></div><ChevronRight size={15}/></div>
     <input ref={inputLedger} hidden type="file" accept=".json" onChange={e=>setLedger(e.target.files?.[0]??null)}/></>:null}
     <button className="primary-button" disabled={busy} onClick={openFiles}>{busy?"Läser in…":"LOAD SIMULATION"} <ChevronRight size={15}/></button>
     {error&&<div className="error"><AlertCircle size={15}/>{error}</div>}
     <p className="microcopy">{sourceMode==="browser"?"Filerna läses lokalt i webbläsaren och laddas inte upp.":"Filerna läses från den konfigurerade lokala serverkatalogen."}</p>
    </section>
    <section className="panel-section object-section"><div className="section-title"><span>OBJECT HIERARCHY</span><span className="count">{particles.length||"—"}</span></div>
     <div className="searchbox"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search celestial bodies…"/></div>
     <div className="object-list">{filtered.map(p=><button key={p.index} className={`object-row ${selected===p.index?"active":""}`} onClick={()=>choose(p)}><span className={`object-dot ${p.type.toLowerCase()}`}/><span className="object-name">{p.name}</span><span className="object-type">{p.type}</span>{childCount(p.index)>0&&<span className="child-count">{childCount(p.index)}</span>}</button>)}{!particles.length&&<div className="empty-list">Load a simulation to inspect its bodies.</div>}</div>
    </section>
    <section className="panel-section selected-panel"><div className="section-title"><span>OBJECT INSPECTOR</span><Info size={14}/></div>
     {current?<><h3>{current.name}</h3><div className="type-pill">{current.type}</div><div className="metric"><span>PARTICLE INDEX</span><b>{current.index}</b></div><div className="metric"><span>MASS</span><b>{current.mass_kg?`${current.mass_kg.toExponential(3)} kg`:"—"}</b></div><div className="metric"><span>CHILD SATELLITES</span><b>{childCount(current.index)}</b></div>{parentIndex(current.index)!==undefined&&<div className="metric"><span>PARENT</span><b>{particles[parentIndex(current.index)!]?.name??"—"}</b></div>}</>:<div className="empty-list">Select a body in the scene or hierarchy.</div>}
    </section>
   </aside>
   <section className="viewport"><div className="viewport-head"><div><div className="eyebrow">LIVE SIMULATION VIEW</div><h1>{current?.name??"Solar system"} <span>{current?" / FOCUSED OBJECT":" / OVERVIEW"}</span></h1></div><div className="view-chip"><Orbit size={14}/> 3D ORBITAL SPACE</div></div>
    <Scene/>
    <div className="scene-legend"><span><i className="legend-star"/> STAR</span><span><i className="legend-planet"/> PLANET</span><span><i className="legend-moon"/> MOON</span><span><i className="legend-sat"/> SATELLITE</span></div>
    <div className="timeline"><div className="timeline-top"><div className="time-label"><Activity size={15}/> TEMPORAL CONTROL <span>{sim?`FRAME ${String(frame+1).padStart(5,"0")} / ${sim.trajectory.frameCount}`:"NO DATA"}</span></div><div className="time-value">{sim?`${(frame*sim.trajectory.dt).toExponential(3)} s`:"— s"}</div></div>
     <input className="range" type="range" min={0} max={Math.max(1,(sim?.trajectory.frameCount??1)-1)} value={frame} disabled={!sim} onChange={e=>setFrame(Number(e.target.value))}/>
     <div className="timeline-controls"><div className="transport"><button title="First frame" onClick={()=>setFrame(0)} disabled={!sim}><SkipBack size={16}/></button><button className="play-button" title="Play/pause" onClick={()=>setPlaying(!playing)} disabled={!sim}>{playing?<Pause size={17}/>:<Play size={17}/>}</button><button title="Next frame" onClick={()=>setFrame(Math.min((sim?.trajectory.frameCount??1)-1,frame+1))} disabled={!sim}><SkipForward size={16}/></button></div><div className="speed-control"><span>PLAYBACK</span><select value={speed} onChange={e=>setSpeed(Number(e.target.value))}><option value={1}>1×</option><option value={2}>2×</option><option value={5}>5×</option><option value={10}>10×</option><option value={25}>25×</option></select></div><div className="frame-info">{sim?`${sim.trajectory.particleCount} bodies · Δt ${sim.trajectory.dt}s`:"Waiting for trajectory"}</div></div>
    </div>
   </section>
  </div>
  <footer><span>© SATELLITIC VISUALIZER</span><span>COORDINATES: {sim?.ledger.units?.position??"—"} · TIME: {sim?.ledger.units?.time??"—"}</span><span>LOCAL ANALYSIS ENVIRONMENT</span></footer>
 </main>
}
