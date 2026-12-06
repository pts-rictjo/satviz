/// <reference lib="webworker" />
type Init = { kind: 'init'; file?: File; url?: string; meta: any };
type Read = { kind: 'read'; start: number; end: number; requestId: number };
type ParticleRange = { kind: 'particle-range'; start: number; end: number; particleIndex: number; referenceIndex?: number; requestId: number };
type WorkerRequest = Init | Read | ParticleRange;

let file: File | undefined;
let url: string | undefined;
let fileSize = 0;
let n = 0;
let nt = 0;
let dt = 0;
let header = 0;
let stride = 0;
let posBytes = 0;
let velBytes = 0;
let massBytes = 0;
let typeBytes = 0;
let initialized = false;
const scope = self as DedicatedWorkerGlobalScope;

async function readSlice(start: number, end: number): Promise<ArrayBuffer> {
  if (file) return file.slice(start, end).arrayBuffer();
  const response = await fetch(url!, { headers: { Range: `bytes=${start}-${end - 1}` } });
  if (response.status !== 206) throw new Error(`Server did not honour HTTP byte-range requests (expected 206, got ${response.status})`);
  return response.arrayBuffer();
}

async function initialise(message: Init): Promise<void> {
  file = message.file;
  url = message.url;
  if (!file && !url) throw new Error('Missing trajectory source');
  if (file) fileSize = file.size;
  else {
    const response = await fetch(url!, { method: 'HEAD' });
    if (!response.ok) throw new Error(`Cannot inspect trajectory: HTTP ${response.status}`);
    fileSize = Number(response.headers.get('content-length') || 0);
  }
  const buffer = await readSlice(0, 28);
  const view = new DataView(buffer);
  const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  if (magic !== 'TRJX') throw new Error(`Expected TRJX, got ${magic}`);
  const version = view.getInt32(4, true);
  const flags = view.getInt32(8, true);
  n = view.getInt32(12, true);
  nt = view.getInt32(16, true);
  dt = view.getFloat64(20, true);
  if (version !== 2) throw new Error(`TRJX v2 required, got ${version}`);
  if (flags & 16) throw new Error('Dynamic particle counts are not supported');
  if (!(flags & 1) || n <= 0 || nt <= 0 || !Number.isFinite(dt) || dt <= 0) throw new Error('Invalid TRJX header');
  if (message.meta.particle_count != null && message.meta.particle_count !== n) throw new Error('Particle count differs from metadata');
  if (message.meta.frame_count != null && message.meta.frame_count !== nt) throw new Error('Frame count differs from metadata');

  // TRJX v2 always stores N global particle-type bytes after its 28-byte header.
  header = 28 + n;
  posBytes = n * 12;
  velBytes = flags & 2 ? n * 12 : 0;
  massBytes = flags & 4 ? n * 4 : 0;
  typeBytes = flags & 8 ? n : 0;
  stride = posBytes + velBytes + massBytes + typeBytes;
  if (fileSize < header + nt * stride) throw new Error('Trajectory file is truncated');
  initialized = true;
  scope.postMessage({ kind: 'ready', n, nt, dt, hasVelocities: !!velBytes, hasMasses: !!massBytes, bytesPerFrame: stride });
}

async function readFrames(message: Read): Promise<void> {
  if (!initialized) throw new Error('Worker is not initialised');
  const start = Math.max(0, Math.min(nt, message.start));
  const end = Math.max(start, Math.min(nt, message.end));
  const raw = await readSlice(header + start * stride, header + end * stride);
  const count = end - start;
  const positions = new Float32Array(count * n * 3);
  const view = new DataView(raw);
  let offset = 0;
  for (let frame = 0; frame < count; frame++) {
    for (let i = 0; i < n * 3; i++, offset += 4) positions[frame * n * 3 + i] = view.getFloat32(offset, true);
    offset += velBytes + massBytes + typeBytes;
  }
  scope.postMessage({ kind: 'chunk', requestId: message.requestId, start, end, positions: positions.buffer }, [positions.buffer]);
}

async function readParticleRange(message: ParticleRange): Promise<void> {
  if (!initialized) throw new Error('Worker is not initialised');
  if (message.particleIndex < 0 || message.particleIndex >= n) throw new Error('Particle index outside trajectory');
  if (message.referenceIndex !== undefined && (message.referenceIndex < 0 || message.referenceIndex >= n)) throw new Error('Reference particle index outside trajectory');
  const start = Math.max(0, Math.min(nt, message.start));
  const end = Math.max(start, Math.min(nt, message.end));
  const components = message.referenceIndex === undefined ? 3 : 6;
  const output = new Float32Array((end - start) * components);
  const bytesPerFrame = Math.max(1, stride);
  const framesPerRead = Math.max(1, Math.min(32, Math.floor((16 * 1024 * 1024) / bytesPerFrame)));
  const particleOffset = message.particleIndex * 12;
  const referenceOffset = message.referenceIndex === undefined ? -1 : message.referenceIndex * 12;

  for (let batchStart = start; batchStart < end; batchStart += framesPerRead) {
    const batchEnd = Math.min(end, batchStart + framesPerRead);
    const raw = await readSlice(header + batchStart * stride, header + batchEnd * stride);
    const view = new DataView(raw);
    for (let frame = batchStart; frame < batchEnd; frame++) {
      const frameOffset = (frame - batchStart) * stride + particleOffset;
      const outOffset = (frame - start) * components;
      output[outOffset] = view.getFloat32(frameOffset, true);
      output[outOffset + 1] = view.getFloat32(frameOffset + 4, true);
      output[outOffset + 2] = view.getFloat32(frameOffset + 8, true);
      if (referenceOffset >= 0) {
        const referenceFrameOffset = (frame - batchStart) * stride + referenceOffset;
        output[outOffset + 3] = view.getFloat32(referenceFrameOffset, true);
        output[outOffset + 4] = view.getFloat32(referenceFrameOffset + 4, true);
        output[outOffset + 5] = view.getFloat32(referenceFrameOffset + 8, true);
      }
    }
  }
  scope.postMessage({ kind: 'particle-range', requestId: message.requestId, positions: output.buffer }, [output.buffer]);
}

scope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const message = event.data;
  try {
    if (message.kind === 'init') await initialise(message);
    else if (message.kind === 'read') await readFrames(message);
    else await readParticleRange(message);
  } catch (error) {
    scope.postMessage({ kind: 'error', requestId: 'requestId' in message ? message.requestId : undefined, message: error instanceof Error ? error.message : String(error) });
  }
};
