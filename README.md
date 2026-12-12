# Satellitic Trajectory Explorer

A TypeScript/Three.js visualizer for `satellitic.main_simulator` output.

## Supported input

- `trajectory_*.trj` — TRJX v2 and v3, static particle count, positions required; optional velocities, masses and per-frame types.
- `trajectory_*.meta.json` — `TrajectoryManager` metadata sidecar.
- `trajectory_*.ledger.json` — `satellitic.ledger_topology` schema v1.

The parser follows `satellitic.iotools.TrajectoryManager`:
- 4-byte `TRJX` magic
- little-endian `int32 version, flags, N, Nt`, then `float64 dt_frame`
- static particle type bytes (`N` bytes)
- per frame: positions, optional velocities, masses and per-frame types.
- TRJX v2 floating-point fields are `float32`.
- TRJX v3 uses `float64` for positions, velocities and masses when `FLAG_FLOAT64` (bit 5) is set; otherwise it uses `float32`.

`FLAG_DYN` is intentionally rejected. Fixed-topology trajectories are supported. The Web Worker reads frame chunks on demand and retains v3 float64 values as JavaScript `Float64Array` data on the CPU (the worker posts raw `Float64Array` buffers when `FLAG_FLOAT64` is set; the main thread does not narrow them to float32 until the local-origin-subtracted positions are uploaded to the GPU). Scene coordinates are transformed relative to a local origin before being uploaded into Three.js float32 GPU buffers. This is important: the renderer uses float32 GPU attributes, but it does not first discard the precision of the original absolute coordinates.

## Run locally in browser mode

```bash
npm install
npm run dev
```

Open http://localhost:5173 and choose the matching `.trj`, `.meta.json`, and `.ledger.json` files. Files are read locally by the browser and are not uploaded.

## Run with local server mode

In one terminal:

```bash
npm run server
```

The API listens on port 4174. Set `SATELLITIC_DATA_DIR=/path/to/simulations` to change the server-side simulation directory. The UI's **LOCAL SERVER** tab lists `.trj` files and loads the matching metadata and ledger sidecars.

In another terminal:

```bash
npm run dev
```

The server-side trajectory reader uses HTTP byte-range requests; the API must return `206 Partial Content` for range reads.

## Planetary textures

The optional texture toggle loads 2K equirectangular maps from Solar System Scope's texture library at runtime. The maps are not bundled in this source archive. The loader checks `public/textures/` first and falls back to the Solar System Scope CDN, so an internet connection is required unless you first run `scripts/download-textures.sh` to install the maps locally. If a texture cannot be loaded, the existing material remains as a fallback.

Texture source: https://www.solarsystemscope.com/textures/  
License: Creative Commons Attribution 4.0 International. Credit: Solar System Scope (INOVE), based on NASA imagery and elevation data. The texture page notes that some maps contain filled gaps and enhanced colours and should not be used for scientific analysis.

Textures currently include the Sun, Mercury, Venus, Earth, Moon, Mars, Jupiter, Saturn, Uranus and Neptune.

## Planetary orientation

The optional orientation toggle applies approximate IAU WGCCRE 2015 pole and prime-meridian models for the Sun and major planets. The model assumes the trajectory's XYZ axes are aligned with ICRF/J2000. If `start_time_utc` is present in the metadata, it is used as the frame-zero epoch; otherwise J2000.0 is assumed. The simulation's elapsed time is added using `dt_frame_seconds`.

Important limitations:
- The source ledger currently does not declare a verified inertial coordinate-frame convention, so the ICRF/J2000 alignment is an explicit assumption, not something inferred from the trajectory.
- Earth's pole model is simplified. High-accuracy Earth orientation requires IERS Earth-orientation parameters.
- Mercury and Mars use simplified linear prime-meridian terms; small periodic terms in the full IAU models are omitted.
- The Moon's libration and synchronous rotation model is not implemented yet.
- Texture map prime-meridian conventions can differ; the current orientation is a useful visual/approximate alignment rather than a validated cartographic registration.

Orientation reference: Archinal et al., “Report of the IAU Working Group on Cartographic Coordinates and Rotational Elements: 2015”, *Celestial Mechanics and Dynamical Astronomy* 130:22 (2018), https://doi.org/10.1007/s10569-017-9805-5.

## Video recording

The **RECORD** control captures the 3D canvas from the current frame at 30 fps while simulation playback runs. Camera interaction remains available during recording. **STOP** pauses playback and finalises a WebM download. The recording contains the rendered scene only, not the surrounding application controls. Browser support depends on `HTMLCanvasElement.captureStream` and `MediaRecorder`.

## Current scope / limitations

- 3D overview, click-to-select, orbit controls, playback and timeline.
- Planet/body radii are read from `resolved_definition.celestial_constants` when present; otherwise conservative display defaults are used.
- Visual body sizes are deliberately exaggerated. Positions and trajectory data remain unchanged.
- No interpolation between frames yet.
- Textures are visual aids, not scientific cartographic products.
- Dynamic particle counts (`FLAG_DYN`) are not supported.
- Point-cloud rendering and chunked Web Worker reads are designed for large fixed-topology trajectories, but full million-object performance remains unverified.

## Coordinate note

The main simulator documentation states that it subtracts the most massive particle's initial position and velocity from all particles once. It does not continuously recenter the system. The viewer preserves those stored coordinates. Camera scaling and visual radii are presentation-only. The logarithmic distance projection is also a visual transform and distorts orbital geometry.

### Variable frame timing

Metadata may include `frame_times_seconds`, an array containing one finite, strictly increasing simulation timestamp (seconds) for every trajectory frame. When present, these timestamps are authoritative for playback, interpolation and body rotation; the TRJX header `dt` remains the nominal interval and is not used to reconstruct frame times. Older metadata without this field remains supported and uses `frame_index * dt_frame_seconds`. Example:

```json
{
  "format": "TRJX",
  "format_version": 3,
  "particle_count": 100,
  "frame_count": 4,
  "dt_frame_seconds": 10.0,
  "frame_times_seconds": [0.0, 10.0, 25.0, 60.0]
}
```

The playback multiplier preserves the previous nominal cadence: 1× advances one header-`dt` interval per 80 ms of wall-clock time. With variable timestamps, the actual elapsed simulation time between samples controls when each frame is crossed. Positions are linearly interpolated between adjacent samples using their actual timestamps. This is display interpolation, not a replacement for the simulator's numerical integration.
