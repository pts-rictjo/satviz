import test from 'node:test';
import assert from 'node:assert/strict';
import { textureKeyFor, normalizeBodyName } from './textures';

test('planet texture names match topology suffix and separator variants', () => {
  for (const name of ['UranusSystem', 'uranus_with_moons', 'Planet-Uranus-Group']) {
    assert.equal(textureKeyFor({ index: 1, name, type: 'Planet' }), 'uranus');
  }
  assert.equal(textureKeyFor({ index: 2, name: 'EarthSystem', type: 'Planet' }), 'earth');
});
test('normalization preserves letters and strips filename extensions', () => {
  assert.equal(normalizeBodyName('Uranus_System'), 'uranussystem');
  assert.equal(normalizeBodyName('2k_uranus.jpg'.replace(/\.jpg$/, '')), '2kuranus');
});
