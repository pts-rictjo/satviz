import type { Meta, Trajectory } from "../types";

// Mirrors satellitic.iotools.TrajectoryManager.read_trj_memmap_v2.
// TRJX header: magic[4], int32 version/flags/N/Nt, float64 dt; static type bytes;
// each frame: positions, optional velocities, masses, per-frame types.
const FLAG_VEL=1<<1, FLAG_MASS=1<<2, FLAG_TYPE=1<<3, FLAG_DYN=1<<4;
export function parseTrj(buffer:ArrayBuffer, meta:Meta):Trajectory {
  const view=new DataView(buffer);
  const magic=String.fromCharCode(...new Uint8Array(buffer,0,4));
  if(magic!=="TRJX") throw new Error(`Förväntade TRJX, fick ${magic}. Main simulator ska skriva format_version 2.`);
  const version=view.getInt32(4,true), flags=view.getInt32(8,true);
  const n=view.getInt32(12,true), nt=view.getInt32(16,true), dt=view.getFloat64(20,true);
  if(version!==2) throw new Error(`Stöder TRJX version 2, hittade ${version}.`);
  if(flags&FLAG_DYN) throw new Error("Dynamiskt partikelantal (FLAG_DYN) stöds inte i första versionen.");
  if(!(flags&1)) throw new Error("Trajectory saknar positionsfält (FLAG_POS).");
  if(n<=0||nt<=0||!Number.isFinite(dt)) throw new Error("Ogiltig TRJX-header.");
  if(meta.particle_count!=null&&meta.particle_count!==n) throw new Error(`Partikelantal skiljer: TRJX=${n}, metadata=${meta.particle_count}.`);
  if(meta.frame_count!=null&&meta.frame_count!==nt) throw new Error(`Frame-antal skiljer: TRJX=${nt}, metadata=${meta.frame_count}.`);
  const header=28+n; // 4 magic + 24-byte header + N static type bytes
  let offset=header;
  const posBytes=n*3*4, velBytes=(flags&FLAG_VEL)?posBytes:0;
  const massBytes=(flags&FLAG_MASS)?n*4:0, typeBytes=(flags&FLAG_TYPE)?n:0;
  const stride=posBytes+velBytes+massBytes+typeBytes;
  const expected=header+nt*stride;
  if(buffer.byteLength<expected) throw new Error(`TRJ-filen är avklippt: ${buffer.byteLength} bytes, minst ${expected} förväntades.`);
  const positions=new Float32Array(nt*n*3);
  const velocities=(flags&FLAG_VEL)?new Float32Array(nt*n*3):undefined;
  const masses=(flags&FLAG_MASS)?new Float32Array(nt*n):undefined;
  const types=(flags&FLAG_TYPE)?new Uint8Array(nt*n):undefined;
  const readF32=(target:Float32Array, count:number)=>{for(let i=0;i<count;i++,offset+=4) target[i]=view.getFloat32(offset,true);};
  for(let f=0;f<nt;f++){
    readF32(positions.subarray(f*n*3,(f+1)*n*3),n*3);
    if(velocities) readF32(velocities.subarray(f*n*3,(f+1)*n*3),n*3);
    if(masses) readF32(masses.subarray(f*n,(f+1)*n),n);
    if(types){types.set(new Uint8Array(buffer,offset,n),f*n);offset+=n;}
  }
  return {frameCount:nt,particleCount:n,dt,positions,velocities,masses,types,hasVelocities:!!velocities,hasMasses:!!masses};
}
