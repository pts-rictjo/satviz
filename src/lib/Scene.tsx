import {useEffect,useRef} from "react";
import * as THREE from "three";
import {OrbitControls} from "three/examples/jsm/controls/OrbitControls.js";
import {useStore} from "../store";
import type {Particle} from "../types";

const typeColor:Record<string,number>={Star:0xffd58a,Planet:0x5ba9ff,Moon:0xb8c5d6,Satellite:0x57e3d0,Debris:0xff8a78,Other:0x9ca3af};
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));
export default function Scene(){
 const host=useRef<HTMLDivElement>(null), api=useRef<{scene:THREE.Scene;camera:THREE.PerspectiveCamera;renderer:THREE.WebGLRenderer;controls:OrbitControls;meshes:THREE.Mesh[];trails:THREE.Line[];ray:THREE.Raycaster;pointer:THREE.Vector2}|null>(null);
 const sim=useStore(s=>s.simulation),frame=useStore(s=>s.frame),selected=useStore(s=>s.selected),select=useStore(s=>s.select);
 useEffect(()=>{
  if(!host.current)return;
  const scene=new THREE.Scene();scene.background=new THREE.Color("#070b14");scene.fog=new THREE.FogExp2("#070b14",0.00000000000000002);
  const camera=new THREE.PerspectiveCamera(48,1,0.01,1e16);camera.position.set(0,0,5e11);
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.outputColorSpace=THREE.SRGBColorSpace;host.current.appendChild(renderer.domElement);
  const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.dampingFactor=.07;controls.minDistance=.01;controls.maxDistance=1e15;
  scene.add(new THREE.AmbientLight(0xffffff,1.3));const light=new THREE.PointLight(0xffffff,2);scene.add(light);
  const starGeo=new THREE.BufferGeometry(),starPos=[] as number[];for(let i=0;i<1400;i++){const r=8e11*Math.random(),a=Math.random()*Math.PI*2,b=Math.acos(2*Math.random()-1);starPos.push(r*Math.sin(b)*Math.cos(a),r*Math.sin(b)*Math.sin(a),r*Math.cos(b));}starGeo.setAttribute("position",new THREE.Float32BufferAttribute(starPos,3));scene.add(new THREE.Points(starGeo,new THREE.PointsMaterial({color:0x8394b2,size:1.3,sizeAttenuation:false,transparent:true,opacity:.65})));
  const meshes:THREE.Mesh[]=[],trails:THREE.Line[]=[];
  api.current={scene,camera,renderer,controls,meshes,trails,ray:new THREE.Raycaster(),pointer:new THREE.Vector2()};
  const resize=()=>{if(!host.current)return;const w=host.current.clientWidth,h=host.current.clientHeight;camera.aspect=w/Math.max(1,h);camera.updateProjectionMatrix();renderer.setSize(w,h);};resize();const ro=new ResizeObserver(resize);ro.observe(host.current);
  let raf=0;const animate=()=>{raf=requestAnimationFrame(animate);controls.update();renderer.render(scene,camera);};animate();
  const onClick=(e:PointerEvent)=>{const a=api.current;if(!a)return;const rect=renderer.domElement.getBoundingClientRect();a.pointer.set((e.clientX-rect.left)/rect.width*2-1,-((e.clientY-rect.top)/rect.height)*2+1);a.ray.setFromCamera(a.pointer,camera);const hits=a.ray.intersectObjects(a.meshes);if(hits.length)select(Number(hits[0].object.userData.index));};renderer.domElement.addEventListener("pointerdown",onClick);
  return()=>{cancelAnimationFrame(raf);ro.disconnect();renderer.domElement.removeEventListener("pointerdown",onClick);controls.dispose();renderer.dispose();host.current?.removeChild(renderer.domElement);api.current=null;};
 },[select]);
 useEffect(()=>{
  const a=api.current;if(!a||!sim)return;
  for(const m of a.meshes){a.scene.remove(m);m.geometry.dispose();(m.material as THREE.Material).dispose();}for(const l of a.trails){a.scene.remove(l);l.geometry.dispose();(l.material as THREE.Material).dispose();}a.meshes.length=0;a.trails.length=0;
  const {ledger,trajectory}=sim;
  const constants=ledger.resolved_definition?.celestial_constants??ledger.celestial_constants??{};
  const maxRadius=Math.max(1,...Object.values(constants).map(v=>v.radius_m??0));
  const scale=1; // SI metres; camera fitting below is based on actual system extent.
  const frame0=trajectory.positions;
  let extent=0;for(let i=0;i<trajectory.particleCount;i++){const k=i*3;extent=Math.max(extent,Math.hypot(frame0[k],frame0[k+1],frame0[k+2]));}
  const cameraDistance=Math.max(2e7,extent*2.7);a.camera.position.set(cameraDistance*.65,cameraDistance*.45,cameraDistance);a.controls.target.set(0,0,0);a.controls.update();a.controls.maxDistance=Math.max(cameraDistance*100,1e9);
  const parentOf=new Map<number,number>();for(const link of ledger.interaction_ledger?.satellite_parent_links??[])for(const ix of link.satellite_indices)parentOf.set(ix,link.parent_index);
  const getRadius=(p:Particle)=>constants[p.name]?.radius_m??(p.type==="Star"?7e8:p.type==="Planet"?6e6:p.type==="Moon"?1.7e6:2e5);
  ledger.particles.forEach((p,i)=>{
    const radius=getRadius(p),visual=clamp(radius*.035,Math.max(extent*0.000003,2e4),Math.max(extent*.012,5e4));
    const geometry=new THREE.SphereGeometry(visual,24,16),material=new THREE.MeshStandardMaterial({color:typeColor[p.type]??0xaab4c3,roughness:.72,metalness:p.type==="Satellite"?.35:.05,emissive:typeColor[p.type]??0,emissiveIntensity:p.type==="Star"?.2:.025});
    const mesh=new THREE.Mesh(geometry,material);mesh.userData.index=i;mesh.name=p.name;a.scene.add(mesh);a.meshes.push(mesh);
    // Trail from first to current frame, sampled to a maximum of ~350 points.
    const count=Math.max(2,Math.min(350,trajectory.frameCount));const pts:THREE.Vector3[]=[];
    for(let j=0;j<count;j++){const f=Math.round(j*(Math.max(0,frame-1))/Math.max(1,count-1));const k=(f*trajectory.particleCount+i)*3;pts.push(new THREE.Vector3(trajectory.positions[k],trajectory.positions[k+1],trajectory.positions[k+2]));}
    const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),new THREE.LineBasicMaterial({color:typeColor[p.type]??0x8795a8,transparent:true,opacity:.35}));a.scene.add(line);a.trails.push(line);
  });
  (a as any).parentOf=parentOf;(a as any).maxRadius=maxRadius;
 },[sim]);
 useEffect(()=>{
  const a=api.current;if(!a||!sim)return;const {trajectory,ledger}=sim;
  for(let i=0;i<trajectory.particleCount;i++){const k=(frame*trajectory.particleCount+i)*3,m=a.meshes[i];m.position.set(trajectory.positions[k],trajectory.positions[k+1],trajectory.positions[k+2]);}
  a.trails.forEach((line,i)=>{const count=Math.max(2,Math.min(350,frame+1)),pts:THREE.Vector3[]=[];for(let j=0;j<count;j++){const f=Math.round(j*(frame)/Math.max(1,count-1));const k=(f*trajectory.particleCount+i)*3;pts.push(new THREE.Vector3(trajectory.positions[k],trajectory.positions[k+1],trajectory.positions[k+2]));}line.geometry.dispose();line.geometry=new THREE.BufferGeometry().setFromPoints(pts);});
  if(selected!==null&&a.meshes[selected]){const mesh=a.meshes[selected],target=mesh.position.clone();a.controls.target.lerp(target,.22);const distance=Math.max(mesh.geometry.boundingSphere?.radius??1,1)*18;const offset=a.camera.position.clone().sub(a.controls.target);if(offset.length()>distance*30){offset.setLength(distance*5);a.camera.position.copy(target.clone().add(offset));}a.controls.update();}
 },[sim,frame,selected]);
 return <div className="scene-wrap" ref={host}><div className="scene-hint">Dra för att rotera · scrolla för zoom · klicka på en kropp</div></div>;
}
