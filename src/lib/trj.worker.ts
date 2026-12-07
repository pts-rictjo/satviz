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
let itemSize = 4;
let float64 = false;
let initialized = false;
const scope = self as DedicatedWorkerGlobalScope;

async function readSlice(start: number, end: number): Promise<ArrayBuffer> {
  if (file) return file.slice(start, end).arrayBuffer();
  const response = await fetch(url!, { headers: { Range: `bytes=${start}-${end - 1}` } });
  if (response.status !== 206) throw new Error(`Server did not honour HTTP byte-range requests (expected 206, got ${response.status})`);
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength !== end - start) throw new Error(`Range read returned ${buffer.byteLength} bytes, expected ${end - start}`);
  return buffer;
}

function readFloat(view: DataView, offset: number): number {
  return float64 ? view.getFloat64(offset, true) : view.getFloat32(offset, true);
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
    if (!Number.isFinite(fileSize) || fileSize <= 0) throw new Error('Server did not report a usable Content-Length for the trajectory');
  }
  const buffer = await readSlice(0, 28);
  if (buffer.byteLength !== 28) throw new Error('Trajectory header is incomplete');
  const view = new DataView(buffer);
  const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  if (magic !== 'TRJX') throw new Error(`Expected TRJX, got ${magic}`);
  const version = view.getInt32(4, true);
  const flags = view.getInt32(8, true);
  n = view.getInt32(12, true);
  nt = view.getInt32(16, true);
  dt = view.getFloat64(20, true);
  if (version !== 2 && version !== 3) throw new Error(`TRJX v2 or v3 required, got ${version}`);
  if (flags & (1 << 4)) throw new Error('Dynamic particle counts are not supported');
  if (!(flags & 1) || n <= 0 || nt <= 0 || !Number.isFinite(dt) || dt <= 0) throw new Error('Invalid TRJX header');
  if (version === 2 && (flags & (1 << 5))) throw new Error('FLAG_FLOAT64 is only valid for TRJX v3');
  float64 = version >= 3 && !!(flags & (1 << 5));
  itemSize = float64 ? 8 : 4;
  if (message.meta.particle_count != null && message.meta.particle_count !== n) throw new Error('Particle count differs from metadata');
  if (message.meta.frame_count != null && message.meta.frame_count !== nt) throw new Error('Frame count differs from metadata');
  if (message.meta.format_version != null && message.meta.format_version !== version) throw new Error(`Metadata says TRJX v${message.meta.format_version}, binary header is v${version}`);

  // Static particle type bytes follow the 28-byte TRJX header in both v2 and v3.
  header = 28 + n;
  posBytes = n * 3 * itemSize;
  velBytes = flags & (1 << 1) ? posBytes : 0;
  massBytes = flags & (1 << 2) ? n * itemSize : 0;
  typeBytes = flags & (1 << 3) ? n : 0;
  stride = posBytes + velBytes + massBytes + typeBytes;
  const expected = header + nt * stride;
  if (!Number.isSafeInteger(expected) || fileSize < expected) throw new Error('Trajectory file is truncated or exceeds safe byte-offset range');
  initialized = true;
  scope.postMessage({
    kind: 'ready', n, nt, dt, version, float64,
    hasVelocities: !!velBytes, hasMasses: !!massBytes, bytesPerFrame: stride,
  });
}

async function readFrames(message: Read): Promise<void> {
  if (!initialized) throw new Error('Worker is not initialised');
  const start = Math.max(0, Math.min(nt, message.start));
  const end = Math.max(start, Math.min(nt, message.end));
  if (end === start) {
    const empty = float64 ? new Float64Array(0) : new Float32Array(0);
    scope.postMessage({ kind: 'chunk', requestId: message.requestId, start, end, positions: empty.buffer, float64 }, [empty.buffer]);
    return;
  }
  const raw = await readSlice(header + start * stride, header + end * stride);
  const count = end - start;
  const positions = float64 ? new Float64Array(count * n * 3) : new Float32Array(count * n * 3);
  const view = new DataView(raw);
  let offset = 0;
  for (let frame = 0; frame < count; frame++) {
    for (let i = 0; i < n * 3; i++, offset += itemSize) positions[frame * n * 3 + i] = readFloat(view, offset);
    offset += velBytes + massBytes + typeBytes;
  }
  scope.postMessage({ kind: 'chunk', requestId: message.requestId, start, end, positions: positions.buffer, float64 }, [positions.buffer]);
}

async function readParticleRange(message: ParticleRange): Promise<void> {
  if (!initialized) throw new Error('Worker is not initialised');
  if (message.particleIndex < 0 || message.particleIndex >= n) throw new Error('Particle index outside trajectory');
  if (message.referenceIndex !== undefined && (message.referenceIndex < 0 || message.referenceIndex >= n)) throw new Error('Reference particle index outside trajectory');
  const start = Math.max(0, Math.min(nt, message.start));
  const end = Math.max(start, Math.min(nt, message.end));
  const components = message.referenceIndex === undefined ? 3 : 6;
  if (end === start) {
    const empty = float64 ? new Float64Array(0) : new Float32Array(0);
    scope.postMessage({ kind: 'particle-range', requestId: message.requestId, positions: empty.buffer, float64 }, [empty.buffer]);
    return;
  }
  const output = float64 ? new Float64Array((end - start) * components) : new Float32Array((end - start) * components);
  const bytesPerFrame = Math.max(1, stride);
  const framesPerRead = Math.max(1, Math.min(32, Math.floor((16 * 1024 * 1024) / bytesPerFrame)));
  const particleOffset = message.particleIndex * 3 * itemSize;
  const referenceOffset = message.referenceIndex === undefined ? -1 : message.referenceIndex * 3 * itemSize;

  for (let batchStart = start; batchStart < end; batchStart += framesPerRead) {
    const batchEnd = Math.min(end, batchStart + framesPerRead);
    const raw = await readSlice(header + batchStart * stride, header + batchEnd * stride);
    const view = new DataView(raw);
    for (let frame = batchStart; frame < batchEnd; frame++) {
      const frameOffset = (frame - batchStart) * stride + particleOffset;
      const outOffset = (frame - start) * components;
      output[outOffset] = readFloat(view, frameOffset);
      output[outOffset + 1] = readFloat(view, frameOffset + itemSize);
      output[outOffset + 2] = readFloat(view, frameOffset + 2 * itemSize);
      if (referenceOffset >= 0) {
        const referenceFrameOffset = (frame - batchStart) * stride + referenceOffset;
        output[outOffset + 3] = readFloat(view, referenceFrameOffset);
        output[outOffset + 4] = readFloat(view, referenceFrameOffset + itemSize);
        output[outOffset + 5] = readFloat(view, referenceFrameOffset + 2 * itemSize);
      }
    }
  }
  scope.postMessage({ kind: 'particle-range', requestId: message.requestId, positions: output.buffer, float64 }, [output.buffer]);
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
