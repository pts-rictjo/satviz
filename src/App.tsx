import {useEffect,useMemo,useRef,useState} from "react";
import {Activity,Atom,ChevronRight,ChevronLeft,FileUp,Pause,Play,Search,SkipBack,SkipForward,Orbit,Info,AlertCircle,ZoomIn,ZoomOut,RotateCcw,Circle,Square} from "lucide-react";
import Scene,{type CameraActions, type RecordingActions} from "./components/Scene";
import {loadSimulation} from "./lib/loadSimulation";
import {useStore, SCALE_PRESETS, type ScalePresetId} from "./store";
import type {Particle} from "./types";

const EMPTY_PARTICLES: Particle[] = [];

// Slider position is linear, but the displayed body-size multiplier is logarithmic.
const BODY_SCALE_MIN = 0.01;
const BODY_SCALE_MAX = 1000;
const BODY_SCALE_STEPS = 1000;
const POINT_SCALE_MIN = 0.125;
const POINT_SCALE_MAX = 6;
const scaleToSlider = (scale: number, min = BODY_SCALE_MIN, max = BODY_SCALE_MAX) => Math.round(
 Math.max(0, Math.min(1, (Math.log10(scale) - Math.log10(min)) / (Math.log10(max) - Math.log10(min)))) * BODY_SCALE_STEPS
);
const sliderToScale = (position: number, min = BODY_SCALE_MIN, max = BODY_SCALE_MAX) => min * Math.pow(
 max / min, position / BODY_SCALE_STEPS
);
const formatScale = (scale: number) => scale >= 10 ? scale.toFixed(1) : scale >= 1 ? scale.toFixed(2) : scale.toPrecision(2);
export default function App(){
 const [trj,setTrj]=useState<File|null>(null),[meta,setMeta]=useState<File|null>(null),[ledger,setLedger]=useState<File|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[query,setQuery]=useState("");
 const [controlsOpen,setControlsOpen]=useState(false),[cameraActions,setCameraActions]=useState<CameraActions|null>(null),[recordingActions,setRecordingActions]=useState<RecordingActions|null>(null),[recording,setRecording]=useState(false),[listScrollTop,setListScrollTop]=useState(0);
 const [sourceMode,setSourceMode]=useState<"browser"|"server">("browser"),[serverRuns,setServerRuns]=useState<Array<{name:string;meta:string;ledger:string}>>([]),[serverRun,setServerRun]=useState("");
 const sim=useStore(s=>s.simulation),setSim=useStore(s=>s.setSimulation),starScale=useStore(s=>s.starScale),setStarScale=useStore(s=>s.setStarScale),planetScale=useStore(s=>s.planetScale),setPlanetScale=useStore(s=>s.setPlanetScale),moonScale=useStore(s=>s.moonScale),setMoonScale=useStore(s=>s.setMoonScale),satelliteScale=useStore(s=>s.satelliteScale),setSatelliteScale=useStore(s=>s.setSatelliteScale),activePreset=useStore(s=>s.activePreset),setActivePreset=useStore(s=>s.setActivePreset),resetActivePreset=useStore(s=>s.resetActivePreset),distanceScaleMode=useStore(s=>s.distanceScaleMode),setDistanceScaleMode=useStore(s=>s.setDistanceScaleMode),texturesEnabled=useStore(s=>s.texturesEnabled),setTexturesEnabled=useStore(s=>s.setTexturesEnabled),orientationEnabled=useStore(s=>s.orientationEnabled),setOrientationEnabled=useStore(s=>s.setOrientationEnabled),historyFrames=useStore(s=>s.historyFrames),setHistoryFrames=useStore(s=>s.setHistoryFrames),futureFrames=useStore(s=>s.futureFrames),setFutureFrames=useStore(s=>s.setFutureFrames),frame=useStore(s=>s.frame),setFrame=useStore(s=>s.setFrame),selected=useStore(s=>s.selected),select=useStore(s=>s.select),playing=useStore(s=>s.playing),setPlaying=useStore(s=>s.setPlaying),speed=useStore(s=>s.speed),setSpeed=useStore(s=>s.setSpeed);
 const inputTrj=useRef<HTMLInputElement>(null),inputMeta=useRef<HTMLInputElement>(null),inputLedger=useRef<HTMLInputElement>(null);
 const particles=sim?.ledger.particles??EMPTY_PARTICLES;
 const hasStar=particles.some(p=>p.type==="Star");
 const hierarchy=useMemo(()=>{
  const byIndex=new Map<number,Particle>();
  const children=new Map<number,number[]>();
  const parents=new Map<number,number>();
  for(const p of particles)byIndex.set(p.index,p);
  for(const link of sim?.ledger.interaction_ledger?.satellite_parent_links??[]){
   const list=children.get(link.parent_index)??[];
   for(const child of link.satellite_indices){if(!parents.has(child)){parents.set(child,link.parent_index);list.push(child);}}
   children.set(link.parent_index,list);
  }
  const rows:Array<{particle:Particle;depth:number}>=[];
  const visited=new Set<number>();
  const visit=(id:number,depth:number)=>{
   if(visited.has(id))return;
   const particle=byIndex.get(id);if(!particle)return;
   visited.add(id);rows.push({particle,depth});
   for(const child of children.get(id)??[])visit(child,depth+1);
  };
  for(const particle of particles)if(!parents.has(particle.index))visit(particle.index,0);
  // Preserve objects whose parent is absent or whose input contains a cycle.
  for(const particle of particles)if(!visited.has(particle.index))visit(particle.index,0);
  return {rows,children,parents,byIndex};
 },[particles,sim]);
 const filtered=useMemo(()=>{
   const needle=query.trim().toLowerCase();
   if(!needle)return hierarchy.rows;
   return hierarchy.rows.filter(({particle:p})=>p.name.toLowerCase().includes(needle)||p.type.toLowerCase().includes(needle));
 },[query,hierarchy.rows]);
 const current=selected===null?null:hierarchy.byIndex.get(selected)??null;
 const childCount=(idx:number)=>hierarchy.children.get(idx)?.length??0;
 const parentIndex=(idx:number)=>hierarchy.parents.get(idx);
 const rowHeight=30;
 const firstVisible=Math.max(0,Math.floor(listScrollTop/rowHeight)-3);
 const visibleRows=filtered.slice(firstVisible,firstVisible+45);
 const listHeight=filtered.length*rowHeight;
 useEffect(()=>{setListScrollTop(0);},[query,sim]);
 async function refreshServer(){setError("");try{const r=await fetch("/api/simulations");if(!r.ok)throw new Error("Servern svarade inte.");setServerRuns(await r.json());}catch(e){setError(e instanceof Error?e.message:"Kunde inte nå lokal server.");}}
 async function openFiles(){setBusy(true);setError("");try{
   if(sourceMode==="browser"){if(!trj||!meta||!ledger)throw new Error("Välj .trj, .meta.json och .ledger.json.");setSim(await loadSimulation(trj,meta,ledger));}
   else {if(!serverRun)throw new Error("Välj en simulering från servern.");const run=serverRuns.find(x=>x.name===serverRun);if(!run)throw new Error("Simuleringen finns inte i serverlistan.");const [mb,lb]=await Promise.all([fetch(`/api/files/${encodeURIComponent(run.meta)}`),fetch(`/api/files/${encodeURIComponent(run.ledger)}`)]);if(!mb.ok||!lb.ok)throw new Error("Kunde inte läsa metadata och ledger från servern.");const [metaBlob,ledgerBlob]=await Promise.all([mb.blob(),lb.blob()]);setSim(await loadSimulation(`/api/files/${encodeURIComponent(run.name)}`,new File([metaBlob],run.meta),new File([ledgerBlob],run.ledger)));}
 }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}

 const playbackClock = useRef<{ last: number; simulationTime: number } | null>(null);
 useEffect(()=>{
  if(!playing||!sim){playbackClock.current=null;return;}
  playbackClock.current={last:0,simulationTime:sim.trajectory.timeAt(useStore.getState().frame)};
  let raf=0;
  const tick=(now:number)=>{
   const clock=playbackClock.current;if(!clock)return;
   if(clock.last===0)clock.last=now;
   const elapsed=Math.min(0.1,Math.max(0,(now-clock.last)/1000));clock.last=now;
   clock.simulationTime+=elapsed*(sim.trajectory.dt/0.08)*speed;
   const endTime=sim.trajectory.timeAt(sim.trajectory.frameCount-1);
   if(clock.simulationTime>=endTime){setFrame(sim.trajectory.frameCount-1);setPlaying(false);playbackClock.current=null;return;}
   setFrame(sim.trajectory.frameAtTime(clock.simulationTime));
   raf=requestAnimationFrame(tick);
  };
  raf=requestAnimationFrame(tick);
  return()=>{cancelAnimationFrame(raf);playbackClock.current=null;};
 },[playing,sim,speed,setFrame,setPlaying]);
 useEffect(()=>{if(recording&&sim&&frame>=sim.trajectory.frameCount-1){recordingActions?.stop();setRecording(false);setPlaying(false);}},[recording,sim,frame,recordingActions,setPlaying]);
 const startRecording=()=>{if(!sim||recording)return;const started=recordingActions?.start()??false;if(started){setRecording(true);setPlaying(true);}else setError("Video recording is not supported by this browser or graphics context.");};
 const stopRecording=()=>{recordingActions?.stop();setRecording(false);setPlaying(false);};
 const choose=(p:Particle)=>select(p.index);
 return <main className="app-shell">
  <header className="topbar"><div className="brand"><div className="brand-mark"><Atom size={21}/></div><div><strong>SATELLITIC</strong><span>TRAJECTORY EXPLORER</span></div></div><div className="top-status"><span className="status-dot"/>{sim?"SIMULATION LOADED":"AWAITING DATA"}<span className="version">v0.5.0 · MAIN SIMULATOR</span></div></header>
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
     <p className="microcopy">{sourceMode==="browser"?"Trajectory frames are decoded on demand in a Web Worker; files stay in the browser.":"Filerna läses från den konfigurerade lokala serverkatalogen."}</p>
    </section>
    <section className="panel-section object-section"><div className="section-title"><span>OBJECT HIERARCHY</span><span className="count">{particles.length||"—"}</span></div>
     <div className="searchbox"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search celestial bodies…"/></div>
     <div className="object-list" onScroll={e=>setListScrollTop(e.currentTarget.scrollTop)}>
      {particles.length>0&&<div className="virtual-list-spacer" style={{height:listHeight,position:"relative"}}>{visibleRows.map(({particle:p,depth},offset)=>{
       const rowIndex=firstVisible+offset;
       return <button key={p.index} className={`object-row virtual-object-row ${selected===p.index?"active":""}`} style={{position:"absolute",top:rowIndex*rowHeight,left:0,right:0,height:rowHeight,paddingLeft:7+Math.min(depth,12)*15}} onClick={()=>choose(p)}><span className={`object-dot ${p.type.toLowerCase()}`}/><span className="object-name">{p.name}</span><span className="object-type">{p.type}</span>{childCount(p.index)>0&&<span className="child-count">{childCount(p.index)}</span>}</button>;
      })}</div>}
      {!particles.length&&<div className="empty-list">Load a simulation to inspect its bodies.</div>}
     </div>
    </section>
    <section className="panel-section selected-panel"><div className="section-title"><span>OBJECT INSPECTOR</span><Info size={14}/></div>
     {current?<><h3>{current.name}</h3><div className="type-pill">{current.type}</div><div className="metric"><span>PARTICLE INDEX</span><b>{current.index}</b></div><div className="metric"><span>MASS</span><b>{current.mass_kg?`${current.mass_kg.toExponential(3)} kg`:"—"}</b></div><div className="metric"><span>CHILD SATELLITES</span><b>{childCount(current.index)}</b></div>{parentIndex(current.index)!==undefined&&<div className="metric"><span>PARENT</span><b>{hierarchy.byIndex.get(parentIndex(current.index)!)?.name??"—"}</b></div>}</>:<div className="empty-list">Select a body in the scene or hierarchy.</div>}
    </section>
   </aside>
   <section className="viewport"><div className="viewport-head"><div><div className="eyebrow">LIVE SIMULATION VIEW</div><h1>{current?.name??"Solar system"} <span>{current?" / FOCUSED OBJECT":" / OVERVIEW"}</span></h1></div><div className="view-chip"><Orbit size={14}/> 3D ORBITAL SPACE</div></div>
    <Scene onCameraActions={setCameraActions} onRecordingActions={setRecordingActions}/>
    <div className={`view-drawer ${controlsOpen?"open":""}`}>
     <button className="drawer-toggle" onClick={()=>setControlsOpen(v=>!v)} aria-label={controlsOpen?"Collapse view controls":"Expand view controls"} title={controlsOpen?"Collapse controls":"View and rendering controls"}>{controlsOpen?<ChevronRight size={19}/>:<ChevronLeft size={19}/>}</button>
     <div className="drawer-content"><div className="drawer-heading"><span>VIEW & RENDERING</span><small>SCENE CONTROLS</small></div>
      <div className="zoom-buttons"><button onClick={()=>cameraActions?.zoomIn()} disabled={!sim} title="Zoom in"><ZoomIn size={17}/><span>ZOOM IN</span></button><button onClick={()=>cameraActions?.zoomOut()} disabled={!sim} title="Zoom out"><ZoomOut size={17}/><span>ZOOM OUT</span></button><button onClick={()=>cameraActions?.reset()} disabled={!sim} title="Reset camera"><RotateCcw size={16}/><span>RESET VIEW</span></button></div>
      {sim?<><div className="drawer-divider"/><div className="scale-group-heading">SCENE PRESET <small>SAVED LOCALLY</small></div>
      <div className="preset-list" role="group" aria-label="Scene scaling preset">{(Object.keys(SCALE_PRESETS) as ScalePresetId[]).map(id=><button key={id} type="button" className={`preset-button ${activePreset===id?"active":""}`} aria-pressed={activePreset===id} title={SCALE_PRESETS[id].description} onClick={()=>setActivePreset(id)}>{SCALE_PRESETS[id].label}</button>)}</div>
      <div className="preset-caption">{SCALE_PRESETS[activePreset].description}</div>
      <div className="scale-group-heading">DISTANCE PROJECTION <small>VISUAL ONLY</small></div>
      <div className="distance-mode-toggle" role="group" aria-label="Distance scale mode">
       <button type="button" className={distanceScaleMode==="linear"?"active":""} aria-pressed={distanceScaleMode==="linear"} onClick={()=>setDistanceScaleMode("linear")}>LINEAR</button>
       <button type="button" disabled={!hasStar} className={distanceScaleMode==="logarithmic"?"active":""} aria-pressed={distanceScaleMode==="logarithmic"} onClick={()=>setDistanceScaleMode("logarithmic")}>LOGARITHMIC</button>
      </div>
      <div className="preset-caption">{distanceScaleMode==="logarithmic"?(hasStar?"Sun-centred logarithmic distances. 1 AU remains 1 AU; outer-system distances are compressed. Orbital geometry is visually distorted.":"Logarithmic mode requires a Star object in the loaded simulation."):"True linear distances. Use for geometrically proportional local views."}</div>
      <div className="scale-group-heading">PLANETARY APPEARANCE <small>OPTIONAL TEXTURES</small></div>
      <label className="render-toggle"><input type="checkbox" checked={texturesEnabled} onChange={e=>setTexturesEnabled(e.target.checked)}/><span>PLANETARY TEXTURES</span><small>Loads 2K maps from Solar System Scope; internet required</small></label>
      <label className="render-toggle"><input type="checkbox" checked={orientationEnabled} onChange={e=>setOrientationEnabled(e.target.checked)}/><span>IAU AXIAL ORIENTATION & ROTATION</span><small>IAU WGCCRE pole and meridian models; assumes simulation XYZ is ICRF/J2000</small></label>
      <div className="preset-caption">If start_time_utc is absent, rotation uses J2000.0 as the assumed frame-zero epoch. Earth's pole model is simplified; lunar spin is not yet modelled.</div>
      <div className="scale-group-heading">CELESTIAL BODY SCALE <small>INDEPENDENT · LOGARITHMIC · UP TO 1000×</small></div>
      <label className="drawer-slider">STARS <b>{formatScale(starScale)}×</b><input aria-label="Star size scale" type="range" min="0" max={BODY_SCALE_STEPS} step="1" value={scaleToSlider(starScale)} onChange={e=>setStarScale(sliderToScale(Number(e.target.value)))}/></label>
      <label className="drawer-slider">PLANETS <b>{formatScale(planetScale)}×</b><input aria-label="Planet size scale" type="range" min="0" max={BODY_SCALE_STEPS} step="1" value={scaleToSlider(planetScale)} onChange={e=>setPlanetScale(sliderToScale(Number(e.target.value)))}/></label>
      <label className="drawer-slider">MOONS <b>{formatScale(moonScale)}×</b><input aria-label="Moon size scale" type="range" min="0" max={BODY_SCALE_STEPS} step="1" value={scaleToSlider(moonScale)} onChange={e=>setMoonScale(sliderToScale(Number(e.target.value)))}/></label>
      <label className="drawer-slider">SATELLITES & DEBRIS <b>{formatScale(satelliteScale)}×</b><input aria-label="Satellite and debris point size scale" type="range" min="0" max={BODY_SCALE_STEPS} step="1" value={scaleToSlider(satelliteScale,POINT_SCALE_MIN,POINT_SCALE_MAX)} onChange={e=>setSatelliteScale(sliderToScale(Number(e.target.value),POINT_SCALE_MIN,POINT_SCALE_MAX))}/><small className="scale-range-hint">0.125× · 1× · 6× (0.5–24 px)</small></label>
      <button className="preset-reset-button" type="button" onClick={resetActivePreset}>RESET “{SCALE_PRESETS[activePreset].label.toUpperCase()}” PRESET</button>
      <label className="drawer-slider">ORBIT HISTORY <b>{historyFrames} frames</b><input type="range" min="0" max={Math.min(2000,sim.trajectory.frameCount-1)} step="10" value={Math.min(historyFrames,Math.min(2000,sim.trajectory.frameCount-1))} onChange={e=>setHistoryFrames(Number(e.target.value))}/></label><label className="drawer-slider">RECORDED FUTURE <b>{futureFrames} frames</b><input type="range" min="0" max={Math.min(2000,sim.trajectory.frameCount-1)} step="10" value={Math.min(futureFrames,Math.min(2000,sim.trajectory.frameCount-1))} onChange={e=>setFutureFrames(Number(e.target.value))}/></label>{selected!==null&&<button className="overview-button" onClick={()=>select(null)}>RETURN TO OVERVIEW</button>}</>:<p className="drawer-empty">Load a simulation to access view controls.</p>}
     </div>
    </div>
    <div className="scene-legend"><span><i className="legend-star"/> STAR</span><span><i className="legend-planet"/> PLANET</span><span><i className="legend-moon"/> MOON</span><span><i className="legend-sat"/> SATELLITE</span></div>
    <div className="timeline"><div className="timeline-top"><div className="time-label"><Activity size={15}/> TEMPORAL CONTROL <span>{sim?`FRAME ${String(Math.floor(frame)+1).padStart(5,"0")} / ${sim.trajectory.frameCount}`:"NO DATA"}</span></div><div className="time-value">{sim?`${sim.trajectory.timeAt(frame).toExponential(3)} s`:"— s"}</div></div>
     <input className="range" type="range" min={0} max={Math.max(1,(sim?.trajectory.frameCount??1)-1)} value={frame} step="any" disabled={!sim||recording} onChange={e=>setFrame(Number(e.target.value))}/>
     <div className="timeline-controls"><div className="transport"><button title="First frame" onClick={()=>setFrame(0)} disabled={!sim||recording}><SkipBack size={16}/></button><button className="play-button" title="Play/pause" onClick={()=>setPlaying(!playing)} disabled={!sim||recording}>{playing?<Pause size={17}/>:<Play size={17}/>}</button><button title="Next frame" onClick={()=>setFrame(Math.min((sim?.trajectory.frameCount??1)-1,frame+1))} disabled={!sim||recording}><SkipForward size={16}/></button></div><div className="record-controls">{recording?<button className="record-button recording" title="Stop recording and save WebM" onClick={stopRecording}><Square size={13}/> STOP</button>:<button className="record-button" title="Record the rendered view from the current frame" onClick={startRecording} disabled={!sim}><Circle size={13}/> RECORD</button>}{recording&&<span className="recording-label">REC</span>}</div><div className="speed-control"><span>PLAYBACK</span><select value={speed} onChange={e=>setSpeed(Number(e.target.value))}><option value={1}>1×</option><option value={2}>2×</option><option value={5}>5×</option><option value={10}>10×</option><option value={25}>25×</option></select></div><div className="frame-info">{sim?`${sim.trajectory.particleCount} bodies · TRJX v${sim.trajectory.version} · ${sim.trajectory.float64?"float64":"float32"} · Δt ${sim.trajectory.dt}s${sim.meta.frame_times_seconds ? " · VARIABLE DT" : " · CONSTANT DT"}`:"Waiting for trajectory"}</div></div>
    </div>
   </section>
  </div>
  <footer><span>© SATELLITIC VISUALIZER</span><span>COORDINATES: {sim?.ledger.units?.position??"—"} · TIME: {sim?.ledger.units?.time??"—"}</span><span>LOCAL ANALYSIS ENVIRONMENT</span></footer>
 </main>
}
