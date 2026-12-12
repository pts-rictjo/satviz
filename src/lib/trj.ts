import type { FrameArray, Meta, Trajectory } from "../types";
import { createFrameTimeAxis, frameIndexAtTime } from "./frameTime";

const FLAG_POS = 1 << 0;
const FLAG_VEL = 1 << 1;
const FLAG_MASS = 1 << 2;
const FLAG_TYPE = 1 << 3;
const FLAG_DYN = 1 << 4;
const FLAG_FLOAT64 = 1 << 5;

/** Eager compatibility parser for small files; production loading uses the chunked worker. */
export function parseTrj(buffer: ArrayBuffer, meta: Meta): Trajectory {
  if (buffer.byteLength < 28) throw new Error("TRJX header is incomplete");
  const view = new DataView(buffer);
  const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  if (magic !== "TRJX") throw new Error(`Expected TRJX, got ${magic}`);
  const version = view.getInt32(4, true);
  const flags = view.getInt32(8, true);
  const n = view.getInt32(12, true);
  const nt = view.getInt32(16, true);
  const dt = view.getFloat64(20, true);
  if (version !== 2 && version !== 3) throw new Error(`Unsupported TRJX version ${version}`);
  if (version === 2 && (flags & FLAG_FLOAT64)) throw new Error("FLAG_FLOAT64 is only valid for TRJX v3");
  if (flags & FLAG_DYN) throw new Error("Dynamic particle counts are not supported");
  if (!(flags & FLAG_POS) || n <= 0 || nt <= 0 || !Number.isFinite(dt) || dt <= 0) throw new Error("Invalid TRJX header");
  if (meta.particle_count != null && meta.particle_count !== n) throw new Error("Particle count differs from metadata");
  if (meta.frame_count != null && meta.frame_count !== nt) throw new Error("Frame count differs from metadata");
  if (meta.format_version != null && meta.format_version !== version) throw new Error("Metadata and binary TRJX versions differ");
  if (!meta.frame_times_seconds && meta.dt_frame_seconds != null && Math.abs(meta.dt_frame_seconds - dt) > Math.max(1e-12, dt * 1e-9)) throw new Error("Metadata dt_frame_seconds does not match binary dt");

  const float64 = version >= 3 && !!(flags & FLAG_FLOAT64);
  const itemSize = float64 ? 8 : 4;
  const ArrayType = float64 ? Float64Array : Float32Array;
  const header = 28 + n;
  const posBytes = n * 3 * itemSize;
  const velBytes = flags & FLAG_VEL ? posBytes : 0;
  const massBytes = flags & FLAG_MASS ? n * itemSize : 0;
  const typeBytes = flags & FLAG_TYPE ? n : 0;
  const stride = posBytes + velBytes + massBytes + typeBytes;
  const expected = header + nt * stride;
  if (!Number.isSafeInteger(expected) || buffer.byteLength < expected) throw new Error("TRJX file is truncated");

  const positions = new ArrayType(nt * n * 3);
  const velocities = velBytes ? new ArrayType(nt * n * 3) : undefined;
  const masses = massBytes ? new ArrayType(nt * n) : undefined;
  const types = typeBytes ? new Uint8Array(nt * n) : undefined;
  let offset = header;
  const readValues = (target: FrameArray, count: number) => {
    for (let i = 0; i < count; i++, offset += itemSize) {
      target[i] = float64 ? view.getFloat64(offset, true) : view.getFloat32(offset, true);
    }
  };
  for (let f = 0; f < nt; f++) {
    readValues(positions.subarray(f * n * 3, (f + 1) * n * 3), n * 3);
    if (velocities) readValues(velocities.subarray(f * n * 3, (f + 1) * n * 3), n * 3);
    if (masses) readValues(masses.subarray(f * n, (f + 1) * n), n);
    if (types) { types.set(new Uint8Array(buffer, offset, n), f * n); offset += n; }
  }

  const frameTimesSeconds = createFrameTimeAxis(meta, nt, dt);
  return {
    frameCount: nt, particleCount: n, dt, frameTimesSeconds,
    timeAt: (frame) => { const f = Math.max(0, Math.min(nt - 1, frame)); const lo = Math.floor(f); const hi = Math.min(nt - 1, lo + 1); return frameTimesSeconds[lo] + (frameTimesSeconds[hi] - frameTimesSeconds[lo]) * (f - lo); },
    frameAtTime: (timeSeconds) => frameIndexAtTime(frameTimesSeconds, timeSeconds),
    sourceBytesPerFrame: stride, version, float64,
    hasVelocities: !!velocities, hasMasses: !!masses,
    frame: async (index) => {
      if (!Number.isInteger(index) || index < 0 || index >= nt) throw new RangeError("Frame outside trajectory");
      return positions.subarray(index * n * 3, (index + 1) * n * 3);
    },
    particleRange: async (start, end, particleIndex, referenceIndex) => {
      if (particleIndex < 0 || particleIndex >= n || (referenceIndex !== undefined && (referenceIndex < 0 || referenceIndex >= n))) throw new RangeError("Particle index outside trajectory");
      const components = referenceIndex === undefined ? 3 : 6;
      const out = new ArrayType(Math.max(0, end - start) * components);
      for (let f = start; f < end; f++) {
        const base = f * n * 3;
        const dst = (f - start) * components;
        out.set(positions.subarray(base + particleIndex * 3, base + particleIndex * 3 + 3), dst);
        if (referenceIndex !== undefined) out.set(positions.subarray(base + referenceIndex * 3, base + referenceIndex * 3 + 3), dst + 3);
      }
      return out;
    },
    range: async (start, end) => positions.slice(start * n * 3, end * n * 3),
    dispose: () => undefined,
  };
}
