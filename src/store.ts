import { create } from 'zustand';
import type { Simulation } from './types';

type State = {
  simulation: Simulation | null;
  frame: number;
  selected: number | null;
  playing: boolean;
  speed: number;
  planetScale: number;
  historyFrames: number;
  futureFrames: number;
  setSimulation: (simulation: Simulation) => void;
  setFrame: (frame: number) => void;
  select: (selected: number | null) => void;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: number) => void;
  setPlanetScale: (scale: number) => void;
  setHistoryFrames: (frames: number) => void;
  setFutureFrames: (frames: number) => void;
};

export const useStore = create<State>((set, get) => ({
  simulation: null,
  frame: 0,
  selected: null,
  playing: false,
  speed: 1,
  planetScale: 1,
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
  setPlanetScale: (planetScale) => set({ planetScale }),
  setHistoryFrames: (historyFrames) => set({ historyFrames }),
  setFutureFrames: (futureFrames) => set({ futureFrames }),
}));
