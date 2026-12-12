import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpolateLocalOrbits } from './orbitInterpolation';
import type { Particle } from '../types';

test('local satellite interpolation preserves orbital radius between frames', () => {
  const particles: Particle[] = [
    { index: 10, name: 'Earth', type: 'Planet' },
    { index: 11, name: 'Satellite', type: 'Satellite', parent_index: 10 },
  ];
  const lower = new Float64Array([1e11, 0, 0, 1e11 + 1000, 0, 0]);
  const upper = new Float64Array([1e11, 0, 0, 1e11, 1000, 0]);
  const output = new Float64Array(6);
  for (let i = 0; i < 6; i++) output[i] = lower[i] + (upper[i] - lower[i]) * 0.5;
  interpolateLocalOrbits(lower, upper, output, particles, new Map([[10, 0], [11, 1]]), new Map(), 0.5);
  const radius = Math.hypot(output[3] - output[0], output[4] - output[1], output[5] - output[2]);
  assert.ok(Math.abs(radius - 1000) < 1e-9);
  assert.ok(Math.abs(output[3] - output[0] - Math.SQRT1_2 * 1000) < 1e-8);
});
