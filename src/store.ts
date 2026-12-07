import { create } from 'zustand';
import type { Simulation } from './types';

export type ScalePresetId = 'solar-system' | 'earth-neighbourhood' | 'satellite-operations';
export type DistanceScaleMode = 'linear' | 'logarithmic';

export type ScaleConfig = {
  starScale: number;
  planetScale: number;
  moonScale: number;
  satelliteScale: number;
};

type PresetProfiles = Record<ScalePresetId, ScaleConfig>;

export const SCALE_PRESETS: Record<ScalePresetId, { label: string; description: string; scales: ScaleConfig }> = {
  'solar-system': {
    label: 'Solar System',
    description: 'Full heliocentric overview with deliberately exaggerated planets',
    scales: { starScale: 1, planetScale: 300, moonScale: 5, satelliteScale: 1 },
  },
  'earth-neighbourhood': {
    label: 'Earth neighbourhood',
    description: 'Emphasises Earth, nearby planets and natural satellites',
    scales: { starScale: 0.35, planetScale: 100, moonScale: 20, satelliteScale: 1.5 },
  },
  'satellite-operations': {
    label: 'Satellite operations',
    description: 'De-emphasises distant bodies and enlarges artificial objects',
    scales: { starScale: 0.15, planetScale: 50, moonScale: 10, satelliteScale: 4 },
  },
};

const PRESET_IDS = Object.keys(SCALE_PRESETS) as ScalePresetId[];
const STORAGE_KEY = 'satellitic-visualizer-view-presets-v1';
const BODY_MIN = 0.01;
const BODY_MAX = 1000;
const POINT_MIN = 0.125;
const POINT_MAX = 6;

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function cleanConfig(value: unknown, fallback: ScaleConfig): ScaleConfig {
  const candidate = value && typeof value === 'object' ? value as Partial<ScaleConfig> : {};
  return {
    starScale: clamp(candidate.starScale, BODY_MIN, BODY_MAX, fallback.starScale),
    planetScale: clamp(candidate.planetScale, BODY_MIN, BODY_MAX, fallback.planetScale),
    moonScale: clamp(candidate.moonScale, BODY_MIN, BODY_MAX, fallback.moonScale),
    // PointsMaterial uses pixel-sized points. Keep this range aligned with the renderer's 0.5–24 px clamp.
    satelliteScale: clamp(candidate.satelliteScale, POINT_MIN, POINT_MAX, fallback.satelliteScale),
  };
}

function readSavedProfiles(): { activePreset: ScalePresetId; presetScales: PresetProfiles; distanceScaleMode: DistanceScaleMode; texturesEnabled: boolean; orientationEnabled: boolean } {
  const defaults = Object.fromEntries(PRESET_IDS.map((id) => [id, { ...SCALE_PRESETS[id].scales }])) as PresetProfiles;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { activePreset: 'solar-system', presetScales: defaults, distanceScaleMode: 'linear', texturesEnabled: true, orientationEnabled: true };
    const saved = JSON.parse(raw) as { version?: number; activePreset?: unknown; presetScales?: unknown; distanceScaleMode?: unknown; texturesEnabled?: unknown; orientationEnabled?: unknown };
    if (saved.version !== 1 && saved.version !== 2 && saved.version !== 3 && saved.version !== 4) return { activePreset: 'solar-system', presetScales: defaults, distanceScaleMode: 'linear', texturesEnabled: true, orientationEnabled: true };
    const source = saved.presetScales && typeof saved.presetScales === 'object'
      ? saved.presetScales as Partial<Record<ScalePresetId, unknown>> : {};
    const presetScales = { ...defaults } as PresetProfiles;
    for (const id of PRESET_IDS) presetScales[id] = cleanConfig(source[id], defaults[id]);
    const activePreset = typeof saved.activePreset === 'string' && PRESET_IDS.includes(saved.activePreset as ScalePresetId)
      ? saved.activePreset as ScalePresetId : 'solar-system';
    const distanceScaleMode: DistanceScaleMode = saved.distanceScaleMode === 'logarithmic' ? 'logarithmic' : 'linear';
    return { activePreset, presetScales, distanceScaleMode, texturesEnabled: saved.texturesEnabled !== false, orientationEnabled: saved.orientationEnabled !== false };
  } catch {
    // Storage can be disabled or contain malformed JSON; defaults keep the viewer usable.
    return { activePreset: 'solar-system', presetScales: defaults, distanceScaleMode: 'linear', texturesEnabled: true, orientationEnabled: true };
  }
}

function saveProfiles(activePreset: ScalePresetId, presetScales: PresetProfiles, distanceScaleMode: DistanceScaleMode, texturesEnabled = true, orientationEnabled = true): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 4, activePreset, presetScales, distanceScaleMode, texturesEnabled, orientationEnabled }));
  } catch {
    // A full/blocked storage area must not prevent live scale changes.
  }
}

const saved = readSavedProfiles();
const activeScales = saved.presetScales[saved.activePreset];

type State = ScaleConfig & {
  simulation: Simulation | null;
  frame: number;
  selected: number | null;
  playing: boolean;
  speed: number;
  activePreset: ScalePresetId;
  presetScales: PresetProfiles;
  distanceScaleMode: DistanceScaleMode;
  texturesEnabled: boolean;
  orientationEnabled: boolean;
  historyFrames: number;
  futureFrames: number;
  setSimulation: (simulation: Simulation) => void;
  setFrame: (frame: number) => void;
  select: (selected: number | null) => void;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: number) => void;
  setStarScale: (scale: number) => void;
  setPlanetScale: (scale: number) => void;
  setMoonScale: (scale: number) => void;
  setSatelliteScale: (scale: number) => void;
  setActivePreset: (preset: ScalePresetId) => void;
  setDistanceScaleMode: (mode: DistanceScaleMode) => void;
  setTexturesEnabled: (enabled: boolean) => void;
  setOrientationEnabled: (enabled: boolean) => void;
  resetActivePreset: () => void;
  setHistoryFrames: (frames: number) => void;
  setFutureFrames: (frames: number) => void;
};

function updateScale<K extends keyof ScaleConfig>(
  set: (partial: Partial<State> | ((state: State) => Partial<State>)) => void,
  get: () => State,
  key: K,
  value: number,
): void {
  const state = get();
  const min = key === 'satelliteScale' ? POINT_MIN : BODY_MIN;
  const max = key === 'satelliteScale' ? POINT_MAX : BODY_MAX;
  const nextValue = clamp(value, min, max, state[key]);
  const config = { ...state.presetScales[state.activePreset], [key]: nextValue };
  const presetScales = { ...state.presetScales, [state.activePreset]: config };
  saveProfiles(state.activePreset, presetScales, state.distanceScaleMode, state.texturesEnabled, state.orientationEnabled);
  set({ [key]: nextValue, presetScales } as Partial<State>);
}

export const useStore = create<State>((set, get) => ({
  simulation: null,
  frame: 0,
  selected: null,
  playing: false,
  speed: 1,
  ...activeScales,
  activePreset: saved.activePreset,
  presetScales: saved.presetScales,
  distanceScaleMode: saved.distanceScaleMode,
  texturesEnabled: saved.texturesEnabled,
  orientationEnabled: saved.orientationEnabled,
  historyFrames: 180,
  futureFrames: 80,
  setSimulation: (simulation) => {
    const previous = get().simulation;
    if (previous && previous !== simulation) previous.trajectory.dispose();
    set({ simulation, frame: 0, selected: null, playing: false });
  },
  setFrame: (frame) => set({ frame }),
  select: (selected) => set({ selected }),
  setPlaying: (playing) => set({ playing }),
  setSpeed: (speed) => set({ speed }),
  setStarScale: (scale) => updateScale(set, get, 'starScale', scale),
  setPlanetScale: (scale) => updateScale(set, get, 'planetScale', scale),
  setMoonScale: (scale) => updateScale(set, get, 'moonScale', scale),
  setSatelliteScale: (scale) => updateScale(set, get, 'satelliteScale', scale),
  setActivePreset: (activePreset) => {
    const presetScales = get().presetScales;
    const scales = presetScales[activePreset];
    saveProfiles(activePreset, presetScales, get().distanceScaleMode, get().texturesEnabled, get().orientationEnabled);
    set({ activePreset, ...scales });
  },
  setDistanceScaleMode: (distanceScaleMode) => {
    const { activePreset, presetScales } = get();
    saveProfiles(activePreset, presetScales, distanceScaleMode, get().texturesEnabled, get().orientationEnabled);
    set({ distanceScaleMode });
  },
  setTexturesEnabled: (texturesEnabled) => {
    const state = get();
    saveProfiles(state.activePreset, state.presetScales, state.distanceScaleMode, texturesEnabled, state.orientationEnabled);
    set({ texturesEnabled });
  },
  setOrientationEnabled: (orientationEnabled) => {
    const state = get();
    saveProfiles(state.activePreset, state.presetScales, state.distanceScaleMode, state.texturesEnabled, orientationEnabled);
    set({ orientationEnabled });
  },
  resetActivePreset: () => {
    const { activePreset, presetScales } = get();
    const reset = { ...SCALE_PRESETS[activePreset].scales };
    const nextProfiles = { ...presetScales, [activePreset]: reset };
    saveProfiles(activePreset, nextProfiles, get().distanceScaleMode, get().texturesEnabled, get().orientationEnabled);
    set({ ...reset, presetScales: nextProfiles });
  },
  setHistoryFrames: (historyFrames) => set({ historyFrames: Math.max(0, Math.floor(historyFrames)) }),
  setFutureFrames: (futureFrames) => set({ futureFrames: Math.max(0, Math.floor(futureFrames)) }),
}));
