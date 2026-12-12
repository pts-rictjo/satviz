import test from 'node:test';
import assert from 'node:assert/strict';
import { createFrameTimeAxis, frameIndexAtTime } from './frameTime';
import type { Meta } from '../types';

const base: Meta = { format: 'TRJX', format_version: 3, particle_count: 1, frame_count: 4, dt_frame_seconds: 10, flags: [] };
test('legacy constant-dt metadata generates a uniform time axis', () => {
  const times = createFrameTimeAxis(base, 4, 10);
  assert.deepEqual([...times], [0, 10, 20, 30]);
});
test('variable frame times map time to fractional frame index', () => {
  const times = createFrameTimeAxis({ ...base, frame_times_seconds: [0, 10, 25, 50] }, 4, 10);
  assert.equal(frameIndexAtTime(times, 17.5), 1.5);
  assert.equal(frameIndexAtTime(times, -5), 0);
  assert.equal(frameIndexAtTime(times, 80), 3);
});
test('invalid timestamp axes are rejected', () => {
  assert.throws(() => createFrameTimeAxis({ ...base, frame_times_seconds: [0, 10, 10, 30] }, 4, 10), /strictly increasing/);
  assert.throws(() => createFrameTimeAxis({ ...base, frame_times_seconds: [0, 10] }, 4, 10), /exactly 4/);
});
