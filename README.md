# Satellitic Trajectory Explorer

A first TypeScript/Three.js visualizer for `satellitic.main_simulator` output.

## Supported input

- `trajectory_*.trj` — TRJX v2, static particle count, positions required; optional velocities, masses and per-frame types.
- `trajectory_*.meta.json` — `TrajectoryManager` metadata sidecar.
- `trajectory_*.ledger.json` — `satellitic.ledger_topology` schema v1.

The parser follows `satellitic.iotools.TrajectoryManager.read_trj_memmap_v2`:
- 4-byte `TRJX` magic
- little-endian `int32 version, flags, N, Nt`, then `float64 dt_frame`
- static particle type bytes (`N` bytes)
- per frame: `float32[N,3]` positions, optional velocities, optional masses and optional `uint8[N]` frame types.

`FLAG_DYN` is intentionally rejected in this first release. The main simulator's normal fixed-topology output is supported.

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

This initial release exposes health, listing and upload endpoints. The UI currently uses browser file selection; server-side simulation browsing is the next integration step.

## Build

```bash
npm run build
npm run preview
```

## Current scope / limitations

- 3D overview, click-to-select, orbit controls, playback and timeline.
- Planet/body radii are read from `resolved_definition.celestial_constants` when present; otherwise conservative display defaults are used.
- Visual body sizes are deliberately exaggerated. Positions and trajectory data remain in metres.
- No interpolation between frames yet.
- No texture maps or physically accurate lighting yet.
- The initial renderer loads all frames into browser memory. For very large runs, the next step is a chunked range reader / Web Worker and GPU trail buffers.
- Parent links are available from `interaction_ledger.satellite_parent_links`; full camera focus/parent-relative scaling is planned for the next iteration.

## Important coordinate note

The main simulator documentation states that it subtracts the most massive particle's initial position and velocity from all particles once. It does not continuously recenter the system. The viewer preserves those stored coordinates. Camera scaling and visual radii are presentation-only.
