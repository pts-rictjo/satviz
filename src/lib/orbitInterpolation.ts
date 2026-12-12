import type { Particle } from '../types';

/**
 * Interpolate local child orbits without the chord-shortening artefact of a
 * Cartesian lerp. Radius is interpolated linearly and direction spherically.
 * This is a display interpolation only; source trajectory samples are intact.
 */
export function interpolateLocalOrbits(
  lower: ArrayLike<number>,
  upper: ArrayLike<number>,
  output: { [n: number]: number; length: number },
  particles: Particle[],
  slotByIndex: Map<number, number>,
  parents: Map<number, number>,
  fraction: number,
): void {
  const f = Math.max(0, Math.min(1, fraction));
  if (f <= 0 || f >= 1) return;
  const parentOf = (particle: Particle): number | undefined => {
    let id = parents.get(particle.index) ?? particle.parent_index ?? undefined;
    const seen = new Set<number>([particle.index]);
    while (id !== undefined && id !== null && !seen.has(id)) {
      seen.add(id);
      const slot = slotByIndex.get(id);
      if (slot === undefined) return undefined;
      const ancestor = particles[slot];
      if (ancestor.type === 'Planet' || ancestor.type === 'Moon') return id;
      id = parents.get(id) ?? ancestor.parent_index ?? undefined;
    }
    return undefined;
  };
  for (const particle of particles) {
    if (particle.type === 'Star' || particle.type === 'Planet') continue;
    const childSlot = slotByIndex.get(particle.index);
    const parentId = parentOf(particle);
    const parentSlot = parentId === undefined ? undefined : slotByIndex.get(parentId);
    if (childSlot === undefined || parentSlot === undefined) continue;
    const c = childSlot * 3;
    const p = parentSlot * 3;
    const ax = lower[c] - lower[p], ay = lower[c + 1] - lower[p + 1], az = lower[c + 2] - lower[p + 2];
    const bx = upper[c] - upper[p], by = upper[c + 1] - upper[p + 1], bz = upper[c + 2] - upper[p + 2];
    const ra = Math.hypot(ax, ay, az), rb = Math.hypot(bx, by, bz);
    if (!(ra > 0) || !(rb > 0) || !Number.isFinite(ra + rb)) continue;
    const ux = ax / ra, uy = ay / ra, uz = az / ra;
    const vx = bx / rb, vy = by / rb, vz = bz / rb;
    const dot = Math.max(-1, Math.min(1, ux * vx + uy * vy + uz * vz));
    const angle = Math.acos(dot);
    let dx: number, dy: number, dz: number;
    if (angle < 1e-6) {
      dx = ux + (vx - ux) * f; dy = uy + (vy - uy) * f; dz = uz + (vz - uz) * f;
    } else if (Math.PI - angle < 1e-6) {
      // Deterministic perpendicular for the rare near-antipodal case.
      const rx = Math.abs(ux) < 0.8 ? 1 : 0, ry = rx ? 0 : 1, rz = 0;
      let px = uy * rz - uz * ry, py = uz * rx - ux * rz, pz = ux * ry - uy * rx;
      const plen = Math.hypot(px, py, pz) || 1; px /= plen; py /= plen; pz /= plen;
      const a = Math.PI * f; dx = ux * Math.cos(a) + px * Math.sin(a); dy = uy * Math.cos(a) + py * Math.sin(a); dz = uz * Math.cos(a) + pz * Math.sin(a);
    } else {
      const sin = Math.sin(angle), wa = Math.sin((1 - f) * angle) / sin, wb = Math.sin(f * angle) / sin;
      dx = wa * ux + wb * vx; dy = wa * uy + wb * vy; dz = wa * uz + wb * vz;
    }
    const dlen = Math.hypot(dx, dy, dz) || 1; dx /= dlen; dy /= dlen; dz /= dlen;
    const radius = ra + (rb - ra) * f;
    const parentX = lower[p] + (upper[p] - lower[p]) * f;
    const parentY = lower[p + 1] + (upper[p + 1] - lower[p + 1]) * f;
    const parentZ = lower[p + 2] + (upper[p + 2] - lower[p + 2]) * f;
    output[c] = parentX + dx * radius;
    output[c + 1] = parentY + dy * radius;
    output[c + 2] = parentZ + dz * radius;
  }
}
