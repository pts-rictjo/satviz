export type Particle = {
  index: number;
  name: string;
  type: string;
  type_id?: number;
  mass_kg?: number;
  radius_m?: number;
  parent_index?: number | null;
};

export type Ledger = {
  schema?: string;
  schema_version?: number;
  coordinate_frame?: unknown;
  units?: { position?: string; velocity?: string; mass?: string; time?: string };
  particles: Particle[];
  interaction_ledger?: {
    satellite_parent_links?: Array<{
      parent_name: string;
      parent_index: number;
      satellite_indices: number[];
    }>;
  };
  celestial_constants?: Record<string, { mass_kg?: number; radius_m?: number; mu_m3_s2?: number }>;
  resolved_definition?: { celestial_constants?: Record<string, { mass_kg?: number; radius_m?: number }> };
};

export type Meta = {
  format: string;
  format_version: number;
  particle_count: number;
  frame_count: number;
  dt_frame_seconds: number;
  flags: string[];
  dynamic?: boolean;
  coordinate_frame?: string;
  position_unit?: string;
  particles?: Array<{ index: number; id?: string; type?: string; type_id?: number }>;
  /** Optional simulation epoch for IAU body rotation, ISO-8601 UTC. */
  start_time_utc?: string | null;
  /** Optional absolute simulation time for each frame, in seconds from frame zero. */
  frame_times_seconds?: number[];
};

export type FrameArray = Float32Array | Float64Array;

export type Trajectory = {
  frameCount: number;
  particleCount: number;
  dt: number;
  /** Authoritative per-frame times; falls back to index * dt when absent. */
  frameTimesSeconds: Float64Array;
  timeAt: (frame: number) => number;
  frameAtTime: (timeSeconds: number) => number;
  hasVelocities: boolean;
  hasMasses: boolean;
  sourceBytesPerFrame: number;
  version: number;
  float64: boolean;
  /** Returns a view into a cached chunk. Treat it as read-only. */
  frame: (index: number) => Promise<FrameArray>;
  /** Extracts one particle's XYZ samples without materialising all particles in the requested interval. */
  particleRange: (start: number, end: number, particleIndex: number, referenceIndex?: number) => Promise<FrameArray>;
  /** Compatibility helper. Large requests are rejected to protect browser memory. */
  range: (start: number, end: number) => Promise<FrameArray>;
  dispose: () => void;
};

export type Simulation = { meta: Meta; ledger: Ledger; trajectory: Trajectory };
