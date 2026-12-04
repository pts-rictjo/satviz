export type Particle = {
  index: number; name: string; type: string; type_id?: number; mass_kg?: number;
  radius_m?: number; parent_index?: number | null;
};
export type Ledger = {
  schema?: string; schema_version?: number; coordinate_frame?: unknown;
  units?: { position?: string; velocity?: string; mass?: string; time?: string };
  particles: Particle[];
  interaction_ledger?: { satellite_parent_links?: Array<{parent_name:string; parent_index:number; satellite_indices:number[]}> };
  celestial_constants?: Record<string, {mass_kg?:number; radius_m?:number; mu_m3_s2?:number}>;
  resolved_definition?: {celestial_constants?: Record<string, {mass_kg?:number; radius_m?:number}>};
};
export type Meta = {
  format: string; format_version: number; particle_count: number; frame_count: number;
  dt_frame_seconds: number; flags: string[]; dynamic?: boolean; coordinate_frame?: string;
  position_unit?: string; particles?: Array<{index:number; id?:string; type?:string; type_id?:number}>;
};
export type Trajectory = {
  frameCount:number; particleCount:number; dt:number; positions:Float32Array;
  velocities?:Float32Array; masses?:Float32Array; types?:Uint8Array;
  hasVelocities:boolean; hasMasses:boolean;
};
export type Simulation = { meta:Meta; ledger:Ledger; trajectory:Trajectory; };
