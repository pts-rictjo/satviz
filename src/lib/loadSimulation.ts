import type { FrameArray, Ledger, Meta, Simulation, Trajectory } from '../types';
import { createFrameTimeAxis, frameIndexAtTime } from './frameTime';

type WorkerReply =
  | { kind: 'chunk'; requestId: number; start: number; end: number; positions: ArrayBuffer; float64?: boolean }
  | { kind: 'particle-range'; requestId: number; positions: ArrayBuffer; float64?: boolean }
  | { kind: 'error'; requestId?: number; message: string };
type WorkerInfo = { nt: number; n: number; dt: number; version: number; float64: boolean; hasVelocities: boolean; hasMasses: boolean; bytesPerFrame: number };

type Pending = { resolve: (value: FrameArray) => void; reject: (error: Error) => void };

/**
 * Memory-bounded TRJX v2/v3 reader. Float64 v3 coordinates stay Float64 on the CPU;
 * and the LRU cache is limited by bytes rather than a fixed number of chunks.
 */
export class ChunkedTrajectoryReader implements Trajectory {
  readonly frameCount: number;
  readonly particleCount: number;
  readonly dt: number;
  readonly frameTimesSeconds: Float64Array;
  timeAt(frame: number): number {
    const f = Math.max(0, Math.min(this.frameCount - 1, frame));
    const lo = Math.floor(f), hi = Math.min(this.frameCount - 1, lo + 1);
    return this.frameTimesSeconds[lo] + (this.frameTimesSeconds[hi] - this.frameTimesSeconds[lo]) * (f - lo);
  }
  frameAtTime(timeSeconds: number): number { return frameIndexAtTime(this.frameTimesSeconds, timeSeconds); }
  readonly hasVelocities: boolean;
  readonly hasMasses: boolean;
  readonly sourceBytesPerFrame: number;
  readonly version: number;
  readonly float64: boolean;

  private readonly worker: Worker;
  private readonly chunkSize: number;
  private readonly maxCacheBytes = 96 * 1024 * 1024;
  private readonly maxRangeBytes = 64 * 1024 * 1024;
  private readonly cache = new Map<number, FrameArray>();
  private readonly pending = new Map<number, Pending>();
  private readonly loadingChunks = new Map<number, Promise<FrameArray>>();
  private nextId = 1;
  private cacheBytes = 0;
  private disposed = false;

  private constructor(worker: Worker, info: WorkerInfo, meta: Meta) {
    this.worker = worker;
    this.frameCount = info.nt;
    this.particleCount = info.n;
    this.dt = info.dt;
    this.frameTimesSeconds = createFrameTimeAxis(meta, info.nt, info.dt);
    this.hasVelocities = info.hasVelocities;
    this.hasMasses = info.hasMasses;
    this.sourceBytesPerFrame = info.bytesPerFrame;
    this.version = info.version;
    this.float64 = info.float64;
    const targetChunkBytes = 16 * 1024 * 1024;
    this.chunkSize = Math.max(1, Math.min(128, Math.floor(targetChunkBytes / Math.max(1, this.sourceBytesPerFrame))));

    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const message = event.data;
      if (message.kind === 'error') {
        if (message.requestId !== undefined) {
          const pending = this.pending.get(message.requestId);
          if (pending) {
            this.pending.delete(message.requestId);
            pending.reject(new Error(message.message));
          }
        }
        return;
      }
      const pending = this.pending.get(message.requestId);
      if (!pending) return;
      this.pending.delete(message.requestId);
      const asFloat64 = message.kind === 'chunk' ? message.float64 === true : message.float64 === true;
      pending.resolve(asFloat64 ? new Float64Array(message.positions) : new Float32Array(message.positions));
    };
    worker.onerror = (event) => {
      const error = new Error(event.message || 'Trajectory worker failed');
      for (const pending of this.pending.values()) pending.reject(error);
      this.pending.clear();
      this.loadingChunks.clear();
    };
  }

  static async create(source: File | string, meta: Meta): Promise<ChunkedTrajectoryReader> {
    const worker = new Worker(new URL('./trj.worker.ts', import.meta.url), { type: 'module' });
    try {
      const info = await new Promise<WorkerInfo>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error('Trajectory worker timed out')), 15000);
        worker.onmessage = (event: MessageEvent<any>) => {
          if (event.data.kind === 'ready') {
            window.clearTimeout(timeout);
            resolve(event.data);
          } else if (event.data.kind === 'error') {
            window.clearTimeout(timeout);
            reject(new Error(event.data.message));
          }
        };
        worker.onerror = (event) => {
          window.clearTimeout(timeout);
          reject(new Error(event.message || 'Trajectory worker failed to initialise'));
        };
        worker.postMessage({ kind: 'init', ...(typeof source === 'string' ? { url: source } : { file: source }), meta });
      });
      return new ChunkedTrajectoryReader(worker, info, meta);
    } catch (error) {
      worker.terminate();
      throw error;
    }
  }

  private request(kind: 'read' | 'particle-range', args: Record<string, number>): Promise<FrameArray> {
    if (this.disposed) return Promise.reject(new Error('Trajectory reader has been disposed'));
    const requestId = this.nextId++;
    const promise = new Promise<FrameArray>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      this.worker.postMessage({ kind, ...args, requestId });
    });
    return promise;
  }

  private async loadChunk(chunk: number): Promise<FrameArray> {
    const cached = this.cache.get(chunk);
    if (cached) {
      this.cache.delete(chunk);
      this.cache.set(chunk, cached);
      return cached;
    }
    const existing = this.loadingChunks.get(chunk);
    if (existing) return existing;

    const start = chunk * this.chunkSize;
    const end = Math.min(this.frameCount, start + this.chunkSize);
    const loading = this.request('read', { start, end }).then((data) => {
      if (this.disposed) return data;
      this.cache.set(chunk, data);
      this.cacheBytes += data.byteLength;
      while (this.cacheBytes > this.maxCacheBytes && this.cache.size > 1) {
        const oldestKey = this.cache.keys().next().value as number | undefined;
        if (oldestKey === undefined) break;
        const oldest = this.cache.get(oldestKey);
        this.cache.delete(oldestKey);
        this.cacheBytes -= oldest?.byteLength ?? 0;
      }
      return data;
    }).finally(() => this.loadingChunks.delete(chunk));
    this.loadingChunks.set(chunk, loading);
    return loading;
  }

  async frame(index: number): Promise<FrameArray> {
    if (!Number.isInteger(index) || index < 0 || index >= this.frameCount) throw new RangeError(`Frame ${index} is outside 0..${this.frameCount - 1}`);
    const chunk = Math.floor(index / this.chunkSize);
    const start = chunk * this.chunkSize;
    const data = await this.loadChunk(chunk);
    const offset = (index - start) * this.particleCount * 3;
    return data.subarray(offset, offset + this.particleCount * 3);
  }

  async particleRange(start: number, end: number, particleIndex: number, referenceIndex?: number): Promise<FrameArray> {
    const safeStart = Math.max(0, Math.min(this.frameCount, Math.floor(start)));
    const safeEnd = Math.max(safeStart, Math.min(this.frameCount, Math.floor(end)));
    if (!Number.isInteger(particleIndex) || particleIndex < 0 || particleIndex >= this.particleCount) throw new RangeError('Particle index is outside the trajectory');
    if (referenceIndex !== undefined && (!Number.isInteger(referenceIndex) || referenceIndex < 0 || referenceIndex >= this.particleCount)) throw new RangeError('Reference particle index is outside the trajectory');
    return this.request('particle-range', { start: safeStart, end: safeEnd, particleIndex, ...(referenceIndex === undefined ? {} : { referenceIndex }) });
  }

  async range(start: number, end: number): Promise<FrameArray> {
    const safeStart = Math.max(0, Math.min(this.frameCount, Math.floor(start)));
    const safeEnd = Math.max(safeStart, Math.min(this.frameCount, Math.floor(end)));
    const bytes = (safeEnd - safeStart) * this.particleCount * 3 * (this.float64 ? Float64Array.BYTES_PER_ELEMENT : Float32Array.BYTES_PER_ELEMENT);
    if (bytes > this.maxRangeBytes) {
      throw new Error(`Requested trajectory range is ${(bytes / 1024 / 1024).toFixed(1)} MB; use particleRange() or request a shorter interval (limit ${this.maxRangeBytes / 1024 / 1024} MB).`);
    }
    const output = this.float64 ? new Float64Array((safeEnd - safeStart) * this.particleCount * 3) : new Float32Array((safeEnd - safeStart) * this.particleCount * 3);
    for (let frame = safeStart; frame < safeEnd; frame++) {
      output.set(await this.frame(frame), (frame - safeStart) * this.particleCount * 3);
    }
    return output;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.worker.terminate();
    const error = new Error('Trajectory reader disposed');
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
    this.loadingChunks.clear();
    this.cache.clear();
    this.cacheBytes = 0;
  }
}

async function readJson<T>(file: File): Promise<T> {
  return JSON.parse(await file.text()) as T;
}

export async function loadSimulation(trj: File | string, metaFile: File, ledgerFile: File): Promise<Simulation> {
  const [meta, ledger] = await Promise.all([readJson<Meta>(metaFile), readJson<Ledger>(ledgerFile)]);
  if (meta.format !== 'TRJX') throw new Error(`Metadata says ${meta.format}; TRJX required`);
  if (ledger.schema !== 'satellitic.ledger_topology' || !Array.isArray(ledger.particles)) throw new Error('Unrecognised topology ledger');
  const trajectory = await ChunkedTrajectoryReader.create(trj, meta);
  if (ledger.particles.length !== trajectory.particleCount) {
    trajectory.dispose();
    throw new Error('Ledger and trajectory particle counts differ');
  }
  if (!meta.frame_times_seconds && meta.dt_frame_seconds != null && Math.abs(meta.dt_frame_seconds - trajectory.dt) > Math.max(1e-12, trajectory.dt * 1e-9)) {
    trajectory.dispose();
    throw new Error(`Metadata dt_frame_seconds (${meta.dt_frame_seconds}) does not match binary dt (${trajectory.dt})`);
  }
  return { meta, ledger, trajectory };
}
