import type { Meta } from '../types';

/** Build and validate the authoritative frame-time axis. Legacy files use constant dt. */
export function createFrameTimeAxis(meta: Meta, frameCount: number, dt: number): Float64Array {
  const supplied = meta.frame_times_seconds;
  if (supplied === undefined) {
    const times = new Float64Array(frameCount);
    for (let i = 0; i < frameCount; i++) times[i] = i * dt;
    return times;
  }
  if (!Array.isArray(supplied) || supplied.length !== frameCount) {
    throw new Error(`frame_times_seconds must contain exactly ${frameCount} timestamps`);
  }
  const times = Float64Array.from(supplied);
  for (let i = 0; i < times.length; i++) {
    if (!Number.isFinite(times[i])) throw new Error(`frame_times_seconds[${i}] is not finite`);
    if (i > 0 && times[i] <= times[i - 1]) throw new Error(`frame_times_seconds must be strictly increasing (frame ${i})`);
  }
  return times;
}

/** Convert simulation seconds to a fractional frame index using binary search. */
export function frameIndexAtTime(times: ArrayLike<number>, timeSeconds: number): number {
  const count = times.length;
  if (!count) return 0;
  if (!Number.isFinite(timeSeconds) || timeSeconds <= times[0]) return 0;
  if (timeSeconds >= times[count - 1]) return count - 1;
  let low = 0;
  let high = count - 1;
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (times[mid] <= timeSeconds) low = mid;
    else high = mid;
  }
  const span = times[high] - times[low];
  return low + (span > 0 ? (timeSeconds - times[low]) / span : 0);
}
