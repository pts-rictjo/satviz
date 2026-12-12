import type { Particle } from '../types';

export const BODY_TEXTURE_FILES: Record<string, string> = {
  mercury: '2k_mercury.jpg', venus: '2k_venus_surface.jpg', earth: '2k_earth_daymap.jpg',
  mars: '2k_mars.jpg', jupiter: '2k_jupiter.jpg', saturn: '2k_saturn.jpg',
  uranus: '2k_uranus.jpg', neptune: '2k_neptune.jpg', moon: '2k_moon.jpg', sun: '2k_sun.jpg',
};

export function normalizeBodyName(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

const textureStems = Object.entries(BODY_TEXTURE_FILES).map(([key, file]) => ({
  key,
  stem: normalizeBodyName(file.replace(/^2k_/, '').replace(/\.(jpe?g|png|webp)$/i, '').replace(/_(daymap|surface)$/, '')),
})).sort((a, b) => b.stem.length - a.stem.length);

export function textureKeyFor(particle: Particle): string | null {
  const name = normalizeBodyName(particle.name);
  if (particle.type === 'Star') return name.includes('sun') || name.includes('sol') ? 'sun' : null;
  if (particle.type === 'Moon') return name.includes('moon') || name.includes('luna') ? 'moon' : null;
  if (particle.type !== 'Planet') return null;
  return textureStems.find(({ key, stem }) => key !== 'sun' && key !== 'moon' && name.includes(stem))?.key ?? null;
}
