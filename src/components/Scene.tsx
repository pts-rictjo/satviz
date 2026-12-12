import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { useStore } from '../store';
import type { Particle, Simulation } from '../types';
import { BODY_TEXTURE_FILES, textureKeyFor } from '../lib/textures';
import { interpolateLocalOrbits } from '../lib/orbitInterpolation';

export type CameraActions = { zoomIn: () => void; zoomOut: () => void; reset: () => void };
export type RecordingActions = { start: () => boolean; stop: () => void };

const colors: Record<string, number> = {
  Star: 0xffd58a,
  Planet: 0x5ba9ff,
  Moon: 0xb8c5d6,
  Satellite: 0x57e3d0,
  Debris: 0xff8a78,
  Other: 0x9ca3af,
};
const bodyTypes = new Set(['Star', 'Planet', 'Moon']);
const colorFor = (type: string) => new THREE.Color(colors[type] ?? colors.Other);

const TEXTURE_REMOTE_BASE = 'https://phet.solarsystemscope.com/textures/download/';
const TEXTURE_FILES = BODY_TEXTURE_FILES;
const TEXTURE_URLS = Object.fromEntries(Object.entries(TEXTURE_FILES).map(([key, file]) => [key, `/textures/${file}`])) as Record<string, string>;
const TEXTURE_REMOTE_URLS = Object.fromEntries(Object.entries(TEXTURE_FILES).map(([key, file]) => [key, TEXTURE_REMOTE_BASE + file])) as Record<string, string>;

function loadBodyTexture(key: string, onLoad: (texture: THREE.Texture) => void, onError: (error: unknown) => void): void {
  textureLoader.load(TEXTURE_URLS[key], onLoad, undefined, () => {
    textureLoader.load(TEXTURE_REMOTE_URLS[key], onLoad, undefined, onError);
  });
}
const textureLoader = new THREE.TextureLoader();
textureLoader.setCrossOrigin('anonymous');
const textureCache = new Map<string, THREE.Texture>();
const textureLoads = new Map<string, Promise<THREE.Texture>>();

function getBodyTexture(key: string): Promise<THREE.Texture> {
  const cached = textureCache.get(key);
  if (cached) return Promise.resolve(cached);
  const existing = textureLoads.get(key);
  if (existing) return existing;
  const loading = new Promise<THREE.Texture>((resolve, reject) => loadBodyTexture(key, resolve, reject))
    .then((texture) => { textureCache.set(key, texture); return texture; })
    .finally(() => textureLoads.delete(key));
  textureLoads.set(key, loading);
  return loading;
}

// IAU WGCCRE 2015 approximate pole and prime-meridian models.
// RA/Dec are ICRF/J2000 pole coordinates; W = W0 + Wdot * days from J2000.
// Earth's simplified pole is intentionally approximate; high-accuracy Earth
// orientation requires IERS Earth-orientation parameters.
const IAU_ROTATION: Record<string, { ra: number; dec: number; w0: number; rate: number }> = {
  sun:     { ra: 286.13, dec: 63.87, w0: 84.176, rate: 14.1844 },
  mercury: { ra: 281.0103, dec: 61.4155, w0: 329.5988, rate: 6.1385108 },
  venus:   { ra: 272.76, dec: 67.16, w0: 160.20, rate: -1.4813688 },
  earth:   { ra: 0.0, dec: 90.0, w0: 190.147, rate: 360.9856235 },
  mars:    { ra: 317.269202, dec: 54.432516, w0: 176.049863, rate: 350.891982443297 },
  jupiter: { ra: 268.056595, dec: 64.495303, w0: 284.95, rate: 870.536 },
  saturn:  { ra: 40.589, dec: 83.537, w0: 38.90, rate: 810.7939024 },
  uranus:  { ra: 257.311, dec: -15.175, w0: 203.81, rate: -501.1600928 },
  neptune: { ra: 299.36, dec: 43.46, w0: 249.978, rate: 541.1397757 },
};
const deg = Math.PI / 180;
function bodyRotationQuaternion(key: string, daysFromJ2000: number, target = new THREE.Quaternion()): THREE.Quaternion {
  const model = IAU_ROTATION[key];
  if (!model) return target.identity();
  const ra = model.ra * deg;
  const dec = model.dec * deg;
  const pole = new THREE.Vector3(Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)).normalize();
  const poleAlignment = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), pole);
  const meridian = ((model.w0 + model.rate * daysFromJ2000) % 360) * deg;
  const spin = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -meridian);
  return target.copy(poleAlignment).multiply(spin);
}

function epochDaysFromJ2000(startTimeUtc?: string | null): number {
  if (!startTimeUtc) return 0;
  const milliseconds = Date.parse(startTimeUtc);
  if (!Number.isFinite(milliseconds)) return 0;
  return (milliseconds - Date.UTC(2000, 0, 1, 12, 0, 0)) / 86_400_000;
}


type SceneApi = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  sunLight: THREE.PointLight;
  bodyMeshes: Map<number, THREE.Mesh>;
  pointSlots: Uint32Array;
  pointObject: THREE.Points;
  pointPositions: Float32Array;
  pointAttribute: THREE.BufferAttribute;
  orbitLine: THREE.Line;
  raycaster: THREE.Raycaster;
  pointer: THREE.Vector2;
  slotByIndex: Map<number, number>;
  parents: Map<number, number>;
  children: Map<number, number[]>;
  fit: boolean;
  fitKey: string | null;
  positionsReady: boolean;
  homePosition: THREE.Vector3 | null;
  homeTarget: THREE.Vector3 | null;
  cameraGoal: THREE.Vector3 | null;
  targetGoal: THREE.Vector3 | null;
  followedSelection: number | null;
  lastFollowPosition: THREE.Vector3 | null;
};

// Logarithmic display mapping: preserves direction and maps 1 AU to 1 AU.
// This is a visual projection only; trajectory data and orbital physics stay untouched.
const AU_METRES = 149_597_870_700;
function logDistanceVector(
  x: number, y: number, z: number, auInPositionUnits: number, target = new THREE.Vector3(),
): THREE.Vector3 {
  const radius = Math.hypot(x, y, z);
  if (!Number.isFinite(radius) || radius === 0) return target.set(x, y, z);
  const mappedRadius = auInPositionUnits * Math.log1p(radius / auInPositionUnits) / Math.LN2;
  const factor = mappedRadius / radius;
  return target.set(x * factor, y * factor, z * factor);
}

function astronomicalUnitInPositionUnits(unit?: string): number {
  const normalized = (unit ?? '').trim().toLowerCase().replaceAll(' ', '');
  if (normalized === 'au' || normalized === 'ua') return 1;
  if (normalized === 'km' || normalized === 'kilometer' || normalized === 'kilometers' || normalized === 'kilometre' || normalized === 'kilometres') return AU_METRES / 1000;
  // The simulator's physical radii and trajectory coordinates are SI metres by default.
  return AU_METRES;
}

function metresToPositionUnits(unit?: string): number {
  const normalized = (unit ?? '').trim().toLowerCase().replaceAll(' ', '');
  if (normalized === 'au' || normalized === 'ua' || normalized === 'astronomicalunit' || normalized === 'astronomicalunits') return 1 / AU_METRES;
  if (normalized === 'km' || normalized === 'kilometer' || normalized === 'kilometers' || normalized === 'kilometre' || normalized === 'kilometres') return 1 / 1000;
  // SI metres are the default coordinate unit.
  return 1;
}

function particleSlotMap(particles: Particle[]): Map<number, number> {
  return new Map(particles.map((particle, slot) => [particle.index, slot]));
}

function fitScene(state: SceneApi, selected: number | null, heliocentricOverview: boolean): void {
  const bounds = new THREE.Box3();
  const addBodyBounds = (mesh: THREE.Mesh) => {
    const base = mesh.geometry.boundingSphere?.radius ?? 0;
    const visualRadius = base * Math.max(mesh.scale.x, mesh.scale.y, mesh.scale.z);
    bounds.expandByPoint(mesh.position.clone().addScalar(visualRadius));
    bounds.expandByPoint(mesh.position.clone().addScalar(-visualRadius));
  };

  // A selected object always takes precedence over the overview mode. In
  // logarithmic mode the coordinates remain heliocentric, but the camera
  // should still fit the selected object's hierarchy rather than the whole
  // Solar System.
  let focusedSlots: Set<number> | null = null;
  if (selected !== null) {
    focusedSlots = new Set<number>();
    const visited = new Set<number>();
    const visit = (id: number) => {
      if (visited.has(id)) return;
      visited.add(id);
      const slot = state.slotByIndex.get(id);
      if (slot !== undefined) focusedSlots!.add(slot);
      for (const child of state.children.get(id) ?? []) visit(child);
    };
    visit(selected);
  }

  if (selected !== null || !heliocentricOverview) {
    for (let point = 0; point < state.pointSlots.length; point++) {
      const slot = state.pointSlots[point];
      if (focusedSlots && !focusedSlots.has(slot)) continue;
      const offset = point * 3;
      bounds.expandByPoint(new THREE.Vector3(
        state.pointPositions[offset],
        state.pointPositions[offset + 1],
        state.pointPositions[offset + 2],
      ));
    }
    for (const [id, mesh] of state.bodyMeshes) {
      const slot = state.slotByIndex.get(id);
      if (focusedSlots && (slot === undefined || !focusedSlots.has(slot))) continue;
      addBodyBounds(mesh);
    }
  } else {
    // For an unselected logarithmic overview, celestial bodies define the
    // extent; distant debris outliers should not dominate the camera fit.
    for (const mesh of state.bodyMeshes.values()) addBodyBounds(mesh);
  }

  if (bounds.isEmpty()) bounds.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(2e6, 2e6, 2e6));
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());

  // Focus the selected body/particle itself. The hierarchy bounds determine
  // the required distance, not the camera's aim point.
  const target = sphere.center.clone();
  if (selected !== null) {
    const selectedMesh = state.bodyMeshes.get(selected);
    if (selectedMesh) {
      target.copy(selectedMesh.position);
    } else {
      const selectedSlot = state.slotByIndex.get(selected);
      if (selectedSlot !== undefined) {
        for (let point = 0; point < state.pointSlots.length; point++) {
          if (state.pointSlots[point] !== selectedSlot) continue;
          const offset = point * 3;
          target.set(
            state.pointPositions[offset],
            state.pointPositions[offset + 1],
            state.pointPositions[offset + 2],
          );
          break;
        }
      }
    }
  } else if (heliocentricOverview) {
    target.set(0, 0, 0);
  }

  // Account for an off-centre selected object when fitting its descendants.
  const extentFromTarget = sphere.radius + sphere.center.distanceTo(target);
  const distance = Math.max(1e6, extentFromTarget * 2.7);
  const direction = new THREE.Vector3(0.8, 0.55, 1).normalize();
  state.cameraGoal = target.clone().addScaledVector(direction, distance);
  state.homePosition = state.cameraGoal.clone();
  state.homeTarget = target.clone();
  state.targetGoal = target.clone();
  state.controls.minDistance = Math.max(1, distance * 1e-5);
  state.controls.maxDistance = Math.max(distance * 100, 1e9);
  state.fit = false;
}

export default function Scene({ onCameraActions, onRecordingActions }: { onCameraActions?: (actions: CameraActions) => void; onRecordingActions?: (actions: RecordingActions) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<SceneApi | null>(null);
  const simulation = useStore((state) => state.simulation);
  const frame = useStore((state) => state.frame);
  const selected = useStore((state) => state.selected);
  const select = useStore((state) => state.select);
  const starScale = useStore((state) => state.starScale);
  const planetScale = useStore((state) => state.planetScale);
  const moonScale = useStore((state) => state.moonScale);
  const satelliteScale = useStore((state) => state.satelliteScale);
  const distanceScaleMode = useStore((state) => state.distanceScaleMode);
  const texturesEnabled = useStore((state) => state.texturesEnabled);
  const orientationEnabled = useStore((state) => state.orientationEnabled);
  const history = useStore((state) => state.historyFrames);
  const future = useStore((state) => state.futureFrames);
  const playing = useStore((state) => state.playing);
  const simulationRef = useRef<Simulation | null>(simulation);
  simulationRef.current = simulation;

  useEffect(() => {
    if (!host.current) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#070b14');
    const camera = new THREE.PerspectiveCamera(48, 1, 0.001, 1e16);
    camera.position.set(0, 0, 1e9);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    host.current.appendChild(renderer.domElement);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    scene.add(new THREE.AmbientLight(0xffffff, 1.4));
    // Keep the solar light in the scene API so it can follow the Sun's
    // rendered (origin-relative / projected) position on each frame.
    const sunLight = new THREE.PointLight(0xffffff, 2);
    scene.add(sunLight);

    const emptyGeometry = new THREE.BufferGeometry();
    emptyGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
    emptyGeometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(0), 3));
    const pointMaterial = new THREE.PointsMaterial({
      color: 0xffffff,
      size: Math.max(0.5, Math.min(24, 4 * satelliteScale)),
      sizeAttenuation: false,
      vertexColors: true,
      transparent: false,
    });
    const pointObject = new THREE.Points(emptyGeometry, pointMaterial);
    pointObject.frustumCulled = false;
    scene.add(pointObject);

    const orbitGeometry = new THREE.BufferGeometry();
    orbitGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3).setUsage(THREE.DynamicDrawUsage));
    const orbitLine = new THREE.Line(
      orbitGeometry,
      new THREE.LineBasicMaterial({ color: 0x75d8dc, transparent: true, opacity: 0.72 }),
    );
    orbitLine.visible = false;
    scene.add(orbitLine);

    const state: SceneApi = {
      scene,
      camera,
      renderer,
      controls,
      sunLight,
      bodyMeshes: new Map(),
      pointSlots: new Uint32Array(0),
      pointObject,
      pointPositions: new Float32Array(0),
      pointAttribute: emptyGeometry.getAttribute('position') as THREE.BufferAttribute,
      orbitLine,
      raycaster: new THREE.Raycaster(),
      pointer: new THREE.Vector2(),
      slotByIndex: new Map(),
      parents: new Map(),
      children: new Map(),
      fit: true,
      fitKey: null,
      positionsReady: false,
      homePosition: null,
      homeTarget: null,
      cameraGoal: null,
      targetGoal: null,
      followedSelection: null,
      lastFollowPosition: null,
    };
    api.current = state;

    // There must be only one owner of camera motion at a time. Any direct
    // user manipulation cancels pending automatic camera interpolation and
    // also cancels a not-yet-completed fit waiting for asynchronous frame data.
    const cancelAutomaticCameraMotion = () => {
      const current = api.current;
      if (!current) return;
      current.cameraGoal = null;
      current.targetGoal = null;
      current.fit = false;
    };
    controls.addEventListener('start', cancelAutomaticCameraMotion);
    renderer.domElement.addEventListener('pointerdown', cancelAutomaticCameraMotion);
    renderer.domElement.addEventListener('wheel', cancelAutomaticCameraMotion, { passive: true });

    onCameraActions?.({
      zoomIn: () => {
        const current = api.current;
        if (!current) return;
        // A manual zoom supersedes any in-progress automatic fit/focus.
        current.cameraGoal = null;
        current.targetGoal = null;
        current.fit = false;
        const offset = current.camera.position.clone().sub(current.controls.target).multiplyScalar(0.78);
        if (offset.length() < Math.max(1, current.controls.minDistance || 1)) offset.setLength(Math.max(1, current.controls.minDistance || 1));
        current.camera.position.copy(current.controls.target).add(offset);
        current.controls.update();
      },
      zoomOut: () => {
        const current = api.current;
        if (!current) return;
        // A manual zoom supersedes any in-progress automatic fit/focus.
        current.cameraGoal = null;
        current.targetGoal = null;
        current.fit = false;
        const offset = current.camera.position.clone().sub(current.controls.target).multiplyScalar(1.28);
        if (offset.length() > current.controls.maxDistance) offset.setLength(current.controls.maxDistance);
        current.camera.position.copy(current.controls.target).add(offset);
        current.controls.update();
      },
      reset: () => {
        const current = api.current;
        if (!current) return;
        if (current.homePosition) {
          current.cameraGoal = current.homePosition.clone();
          current.targetGoal = current.homeTarget?.clone() ?? new THREE.Vector3(0, 0, 0);
        } else current.fit = true;
      },
    });

    let activeRecorder: MediaRecorder | null = null;
    let activeStream: MediaStream | null = null;
    let recordingChunks: BlobPart[] = [];
    onRecordingActions?.({
      start: () => {
        if (activeRecorder?.state === 'recording') return false;
        const canvas = renderer.domElement as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream };
        if (!canvas.captureStream || typeof MediaRecorder === 'undefined') return false;
        try {
          activeStream = canvas.captureStream(30);
          const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((type) => MediaRecorder.isTypeSupported(type));
          activeRecorder = new MediaRecorder(activeStream, mimeType ? { mimeType } : undefined);
          recordingChunks = [];
          activeRecorder.ondataavailable = (event) => { if (event.data.size > 0) recordingChunks.push(event.data); };
          activeRecorder.onstop = () => {
            const blob = new Blob(recordingChunks, { type: activeRecorder?.mimeType || 'video/webm' });
            activeStream?.getTracks().forEach((track) => track.stop());
            activeStream = null;
            activeRecorder = null;
            recordingChunks = [];
            if (blob.size > 0) {
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = `satviz-recording-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`;
              document.body.appendChild(link);
              link.click();
              link.remove();
              window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
            }
          };
          activeRecorder.start(250);
          return true;
        } catch (error) {
          console.error('Could not start video recording', error);
          activeStream?.getTracks().forEach((track) => track.stop());
          activeStream = null;
          activeRecorder = null;
          return false;
        }
      },
      stop: () => {
        if (activeRecorder && activeRecorder.state !== 'inactive') activeRecorder.stop();
      },
    });

    const resize = () => {
      if (!host.current) return;
      camera.aspect = host.current.clientWidth / Math.max(1, host.current.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(host.current.clientWidth, host.current.clientHeight);
    };
    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(host.current);

    let animationFrame = 0;
    let previousRenderTime = 0;
    const animate = (now = performance.now()) => {
      animationFrame = requestAnimationFrame(animate);
      const deltaSeconds = previousRenderTime ? Math.min(0.1, Math.max(0, (now - previousRenderTime) / 1000)) : 1 / 60;
      previousRenderTime = now;
      const current = api.current;
      if (current?.cameraGoal) {
        camera.position.lerp(current.cameraGoal, 1 - Math.exp(-5.7 * deltaSeconds));
        if (camera.position.distanceTo(current.cameraGoal) < Math.max(1e-6, camera.position.length() * 1e-9)) current.cameraGoal = null;
      }
      if (current?.targetGoal) {
        controls.target.lerp(current.targetGoal, 1 - Math.exp(-7.5 * deltaSeconds));
        if (controls.target.distanceTo(current.targetGoal) < Math.max(1e-6, controls.target.length() * 1e-9)) current.targetGoal = null;
      }
      controls.update();

      // Keep the perspective depth range matched to the current viewing scale.
      // A fixed 0.001 .. 1e16 range wastes almost all 24-bit depth-buffer
      // precision at ordinary viewing distances. That can make a body mesh
      // incorrectly win the depth test against nearby satellite points even
      // when those points are geometrically in front of the body.
      const cameraDistance = Math.max(1, camera.position.distanceTo(controls.target));
      const near = Math.max(1e-3, cameraDistance * 1e-4);
      const far = Math.max(1e3, cameraDistance * 1e3, near * 1e7);
      if (Math.abs(camera.near / near - 1) > 1e-4 || Math.abs(camera.far / far - 1) > 1e-4) {
        camera.near = near;
        camera.far = far;
        camera.updateProjectionMatrix();
      }

      renderer.render(scene, camera);
    };
    animate();

    let pointerDown: { x: number; y: number } | null = null;
    const onPointerDown = (event: PointerEvent) => { pointerDown = { x: event.clientX, y: event.clientY }; };
    const onPointerUp = (event: PointerEvent) => {
      if (!pointerDown) return;
      const moved = Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y);
      pointerDown = null;
      if (moved > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      state.pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
      state.raycaster.setFromCamera(state.pointer, camera);
      const bodyHits = state.raycaster.intersectObjects([...state.bodyMeshes.values()], false);
      if (bodyHits.length) {
        const id = bodyHits[0].object.userData.particleIndex as number | undefined;
        if (id !== undefined) select(id);
        return;
      }

      // Point selection is a click-time O(N) projection pass, not a per-frame raycast
      // over tens or hundreds of thousands of individual scene objects.
      const positions = state.pointPositions;
      const width = rect.width;
      const height = rect.height;
      const projected = new THREE.Vector3();
      let bestId: number | null = null;
      let bestDistance = 11 * 11;
      for (let point = 0; point < state.pointSlots.length; point++) {
        const offset = point * 3;
        projected.set(positions[offset], positions[offset + 1], positions[offset + 2]).project(camera);
        if (projected.z < -1 || projected.z > 1) continue;
        const px = (projected.x * 0.5 + 0.5) * width;
        const py = (-projected.y * 0.5 + 0.5) * height;
        const dx = px - (event.clientX - rect.left);
        const dy = py - (event.clientY - rect.top);
        const distance = dx * dx + dy * dy;
        if (distance < bestDistance) {
          bestDistance = distance;
          const slot = state.pointSlots[point];
          bestId = simulationRef.current?.ledger.particles[slot]?.index ?? null;
        }
      }
      if (bestId !== null) select(bestId);
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    return () => {
      if (activeRecorder && activeRecorder.state !== 'inactive') activeRecorder.stop();
      else activeStream?.getTracks().forEach((track) => track.stop());
      cancelAnimationFrame(animationFrame);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerdown', cancelAutomaticCameraMotion);
      renderer.domElement.removeEventListener('wheel', cancelAutomaticCameraMotion);
      controls.removeEventListener('start', cancelAutomaticCameraMotion);
      controls.dispose();
      for (const mesh of state.bodyMeshes.values()) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      state.bodyMeshes.clear();
      pointObject.geometry.dispose();
      pointMaterial.dispose();
      (orbitLine.material as THREE.Material).dispose();
      state.orbitLine.geometry.dispose();
      renderer.dispose();
      host.current?.removeChild(renderer.domElement);
      api.current = null;
    };
  // The scene is created once. Zustand actions and the simulation ref are stable.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [select, onCameraActions, onRecordingActions]);

  useEffect(() => {
    const state = api.current;
    if (!state || !simulation) return;
    for (const mesh of state.bodyMeshes.values()) {
      state.scene.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    state.bodyMeshes.clear();

    const particles = simulation.ledger.particles;
    state.slotByIndex = particleSlotMap(particles);
    state.positionsReady = false;
    state.parents = new Map();
    state.children = new Map();
    for (const link of simulation.ledger.interaction_ledger?.satellite_parent_links ?? []) {
      for (const child of link.satellite_indices) {
        state.parents.set(child, link.parent_index);
        const siblings = state.children.get(link.parent_index) ?? [];
        siblings.push(child);
        state.children.set(link.parent_index, siblings);
      }
    }

    const constants = simulation.ledger.resolved_definition?.celestial_constants
      ?? simulation.ledger.celestial_constants ?? {};
    const positionUnit = simulation.ledger.units?.position ?? simulation.meta.position_unit;
    const radiusUnitFactor = metresToPositionUnits(positionUnit);
    const auInPositionUnits = astronomicalUnitInPositionUnits(positionUnit);
    const pointSlots: number[] = [];
    const pointColors: number[] = [];
    for (let slot = 0; slot < particles.length; slot++) {
      const particle = particles[slot];
      if (!bodyTypes.has(particle.type)) {
        pointSlots.push(slot);
        const color = colorFor(particle.type);
        pointColors.push(color.r, color.g, color.b);
        continue;
      }
      const radiusMetres = constants[particle.name]?.radius_m
        ?? particle.radius_m
        ?? (particle.type === 'Star' ? 7e8 : particle.type === 'Planet' ? 6e6 : 1.7e6);
      // Ledger radii are in metres, whereas trajectory coordinates may be m, km or AU.
      // Convert them before constructing meshes so their visual size shares the scene's units.
      const radiusInPositionUnits = radiusMetres * radiusUnitFactor;
      const baseRadius = Math.max(auInPositionUnits * 1e-12, Math.min(auInPositionUnits * 0.5, radiusInPositionUnits));
      const color = colors[particle.type] ?? colors.Other;
      const bodyGeometry = new THREE.SphereGeometry(baseRadius, 20, 12);
      bodyGeometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(
        bodyGeometry,
        new THREE.MeshStandardMaterial({ color, roughness: 0.7, emissive: color, emissiveIntensity: particle.type === 'Star' ? 0.2 : 0.02 }),
      );
      mesh.userData.particleIndex = particle.index;
      mesh.userData.particleSlot = slot;
      state.scene.add(mesh);
      state.bodyMeshes.set(particle.index, mesh);
    }

    state.pointSlots = Uint32Array.from(pointSlots);
    state.pointPositions = new Float32Array(pointSlots.length * 3);
    const geometry = new THREE.BufferGeometry();
    const positionAttribute = new THREE.BufferAttribute(state.pointPositions, 3).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', positionAttribute);
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(pointColors, 3));
    state.pointObject.geometry.dispose();
    state.pointObject.geometry = geometry;
    state.pointAttribute = positionAttribute;
    state.fit = true;
    state.orbitLine.visible = false;
  }, [simulation]);


  useEffect(() => {
    const state = api.current;
    if (!state || !simulation) return;
    for (const [id, mesh] of state.bodyMeshes) {
      const particle = simulation.ledger.particles[state.slotByIndex.get(id) ?? -1];
      const key = particle ? textureKeyFor(particle) : null;
      const material = mesh.material as THREE.MeshStandardMaterial;
      if (!texturesEnabled || !key || !TEXTURE_URLS[key]) {
        material.map = null;
        material.color.setHex(colors[particle?.type ?? 'Other'] ?? colors.Other);
        material.needsUpdate = true;
        continue;
      }
      void getBodyTexture(key).then((texture) => {
        if (api.current !== state || !useStore.getState().texturesEnabled) return;
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = Math.min(8, state.renderer.capabilities.getMaxAnisotropy());
        const liveMesh = state.bodyMeshes.get(id);
        if (liveMesh) {
          const liveMaterial = liveMesh.material as THREE.MeshStandardMaterial;
          liveMaterial.map = texture;
          liveMaterial.color.setHex(0xffffff);
          liveMaterial.needsUpdate = true;
        }
      }).catch((error) => console.warn(`Texture unavailable for ${key}; retaining procedural body material.`, error));
    }
  }, [simulation, texturesEnabled]);

  useEffect(() => {
    const state = api.current;
    if (!state || !simulation) return;
    const fitKey = `${selected === null ? 'overview' : selected}:${distanceScaleMode}`;
    if (state.fitKey !== fitKey) {
      state.fit = true;
      state.fitKey = fitKey;
    }
    let cancelled = false;
    const lowerFrame = Math.max(0, Math.min(simulation.trajectory.frameCount - 1, Math.floor(frame)));
    const upperFrame = Math.min(simulation.trajectory.frameCount - 1, lowerFrame + 1);
    const fraction = Math.max(0, Math.min(1, frame - lowerFrame));
    Promise.all([simulation.trajectory.frame(lowerFrame), upperFrame === lowerFrame ? Promise.resolve(null) : simulation.trajectory.frame(upperFrame)]).then(([lowerData, upperData]) => {
      if (cancelled || api.current !== state) return;
      const data = upperData && fraction > 0
        ? (simulation.trajectory.float64 ? new Float64Array(lowerData.length) : new Float32Array(lowerData.length))
        : lowerData;
      if (upperData && fraction > 0) {
        for (let i = 0; i < data.length; i++) data[i] = lowerData[i] + (upperData[i] - lowerData[i]) * fraction;
        // Cartesian interpolation cuts across curved local orbits and makes
        // satellite radii shrink at intermediate frames. Preserve each local
        // orbital radius while interpolating its direction around its parent.
        interpolateLocalOrbits(lowerData, upperData, data, simulation.ledger.particles, state.slotByIndex, state.parents, fraction);
      }
      const selectedSlot = selected === null ? undefined : state.slotByIndex.get(selected);
      const sunParticle = simulation.ledger.particles.find((particle) => particle.type === 'Star');
      const sunSlot = sunParticle ? state.slotByIndex.get(sunParticle.index) : undefined;
      const useLogDistance = distanceScaleMode === 'logarithmic' && sunSlot !== undefined;
      const sunOffset = useLogDistance ? sunSlot! * 3 : -1;
      const sunX = sunOffset >= 0 ? data[sunOffset] : 0;
      const sunY = sunOffset >= 0 ? data[sunOffset + 1] : 0;
      const sunZ = sunOffset >= 0 ? data[sunOffset + 2] : 0;
      const au = astronomicalUnitInPositionUnits(simulation.ledger.units?.position ?? simulation.meta.position_unit);
      const selectedOffset = selectedSlot === undefined ? -1 : selectedSlot * 3;
      // Use a nearby origin before converting to GPU float32 attributes. When
      // nothing is selected, the Sun is the natural origin for a Solar System view.
      const originOffset = selectedOffset >= 0 ? selectedOffset : (sunSlot !== undefined ? sunSlot * 3 : -1);
      const originX = originOffset >= 0 ? data[originOffset] : 0;
      const originY = originOffset >= 0 ? data[originOffset + 1] : 0;
      const originZ = originOffset >= 0 ? data[originOffset + 2] : 0;
      // Logarithmic mode is heliocentric; linear mode is local-origin-relative.
      // Both subtract in JS float64 before coordinates reach the GPU.
      const mappedScratch = new THREE.Vector3();
      const mapPosition = (x: number, y: number, z: number) => {
        if (!useLogDistance) return mappedScratch.set(x - originX, y - originY, z - originZ);
        return logDistanceVector(x - sunX, y - sunY, z - sunZ, au, mappedScratch);
      };

      const nextBodyPositions = new Map<number, THREE.Vector3>();
      const rawBodyPositions = new Map<number, THREE.Vector3>();
      for (const [id] of state.bodyMeshes) {
        const slot = state.slotByIndex.get(id);
        if (slot === undefined) continue;
        const offset = slot * 3;
        rawBodyPositions.set(id, new THREE.Vector3(data[offset], data[offset + 1], data[offset + 2]));
        nextBodyPositions.set(id, mapPosition(data[offset], data[offset + 1], data[offset + 2]).clone());
      }

      // The heliocentric logarithmic projection is intentionally applied to
      // planets, but not to local satellite orbits. Applying the nonlinear
      // radial map to a satellite's absolute position changes its offset from
      // its parent as the satellite moves around that parent (visible as radial
      // pulsation). Reconstruct local children as mapped-parent + raw offset.
      const nearestLocalParent = (particleIndex: number): number | undefined => {
        const visited = new Set<number>([particleIndex]);
        let parentIndex = state.parents.get(particleIndex)
          ?? simulation.ledger.particles[state.slotByIndex.get(particleIndex) ?? -1]?.parent_index
          ?? undefined;
        while (parentIndex !== undefined && parentIndex !== null && !visited.has(parentIndex)) {
          visited.add(parentIndex);
          const parentSlot = state.slotByIndex.get(parentIndex);
          if (parentSlot === undefined) return undefined;
          const parentParticle = simulation.ledger.particles[parentSlot];
          if (parentParticle.type === 'Planet' || parentParticle.type === 'Moon') return parentIndex;
          parentIndex = state.parents.get(parentIndex) ?? parentParticle.parent_index ?? undefined;
        }
        return undefined;
      };
      for (const [id, mesh] of state.bodyMeshes) {
        const slot = state.slotByIndex.get(id);
        if (slot === undefined) continue;
        const particle = simulation.ledger.particles[slot];
        if (particle.type !== 'Moon') continue;
        const parentId = nearestLocalParent(id);
        const parentRaw = parentId === undefined ? undefined : rawBodyPositions.get(parentId);
        const parentMapped = parentId === undefined ? undefined : nextBodyPositions.get(parentId);
        const childRaw = rawBodyPositions.get(id);
        if (parentRaw && parentMapped && childRaw) {
          nextBodyPositions.set(id, parentMapped.clone().add(childRaw.clone().sub(parentRaw)));
        }
      }
      // Follow is applied atomically with the frame update, never inferred from
      // render-loop timing. This also handles frame skips and nonuniform dt.
      const nextFollowPosition = selected === null ? undefined : nextBodyPositions.get(selected);
      if (selected !== state.followedSelection) {
        state.followedSelection = selected;
        state.lastFollowPosition = nextFollowPosition?.clone() ?? null;
        if (selected !== null) state.fit = true;
      } else if (nextFollowPosition && state.lastFollowPosition) {
        const delta = nextFollowPosition.clone().sub(state.lastFollowPosition);
        if (delta.lengthSq() > 0) {
          state.camera.position.add(delta);
          state.controls.target.add(delta);
          state.cameraGoal?.add(delta);
          state.targetGoal?.add(delta);
          state.homePosition?.add(delta);
          state.homeTarget?.add(delta);
        }
        state.lastFollowPosition.copy(nextFollowPosition);
      } else if (nextFollowPosition) state.lastFollowPosition = nextFollowPosition.clone();
      for (const [id, mesh] of state.bodyMeshes) {
        const position = nextBodyPositions.get(id);
        if (position) mesh.position.copy(position);
      }
      if (sunSlot !== undefined) {
        const sunMesh = state.bodyMeshes.get(sunParticle!.index);
        if (sunMesh) state.sunLight.position.copy(sunMesh.position);
      }
      const epochDays = epochDaysFromJ2000(simulation.meta.start_time_utc);
      const elapsedDays = simulation.trajectory.timeAt(frame) / 86400;
      for (const [id, mesh] of state.bodyMeshes) {
        const particle = simulation.ledger.particles[state.slotByIndex.get(id) ?? -1];
        const key = particle ? textureKeyFor(particle) : null;
        if (orientationEnabled && key && IAU_ROTATION[key]) {
          mesh.quaternion.copy(bodyRotationQuaternion(key, epochDays + elapsedDays));
        } else mesh.quaternion.identity();
      }
      for (let point = 0; point < state.pointSlots.length; point++) {
        const sourceOffset = state.pointSlots[point] * 3;
        const targetOffset = point * 3;
        const particle = simulation.ledger.particles[state.pointSlots[point]];
        let mapped = mapPosition(data[sourceOffset], data[sourceOffset + 1], data[sourceOffset + 2]);
        const parentId = nearestLocalParent(particle.index);
        const parentSlot = parentId === undefined ? undefined : state.slotByIndex.get(parentId);
        const parentMapped = parentId === undefined ? undefined : nextBodyPositions.get(parentId);
        if (parentSlot !== undefined && parentMapped) {
          const parentOffset = parentSlot * 3;
          mapped = mapped.copy(parentMapped).add(new THREE.Vector3(
            data[sourceOffset] - data[parentOffset],
            data[sourceOffset + 1] - data[parentOffset + 1],
            data[sourceOffset + 2] - data[parentOffset + 2],
          ));
        }
        state.pointPositions[targetOffset] = mapped.x;
        state.pointPositions[targetOffset + 1] = mapped.y;
        state.pointPositions[targetOffset + 2] = mapped.z;
      }
      state.pointAttribute.needsUpdate = true;
      state.positionsReady = true;
      if (state.fit) fitScene(state, selected, useLogDistance);
    }).catch((error: unknown) => {
      if (!cancelled) console.error('Frame load failed', error);
    });
    return () => { cancelled = true; };
  }, [simulation, frame, selected, distanceScaleMode, orientationEnabled]);

  useEffect(() => {
    const state = api.current;
    if (!state) return;
    for (const [id, mesh] of state.bodyMeshes) {
      const particle = simulation?.ledger.particles[state.slotByIndex.get(id) ?? -1];
      const factor = !particle ? 1 : particle.type === 'Star' ? starScale : particle.type === 'Planet' ? planetScale : particle.type === 'Moon' ? moonScale : 1;
      mesh.scale.setScalar(factor);
    }
    const points = state.pointObject.material as THREE.PointsMaterial;
    points.size = Math.max(0.5, Math.min(24, 4 * satelliteScale));
    // Fit is consumed by the frame effect once new positions are available; calling
    // fitScene here as well produces a second camera snap on slider changes.
    if (state.positionsReady) state.fit = true;
  }, [simulation, starScale, planetScale, moonScale, satelliteScale]);


  const orbitFrame = playing ? -1 : frame;
  useEffect(() => {
    const state = api.current;
    if (!state || !simulation || selected === null) {
      if (state) state.orbitLine.visible = false;
      return;
    }
    const selectedSlot = state.slotByIndex.get(selected);
    if (selectedSlot === undefined) return;
    const parentId = state.parents.get(selected);
    const parentSlot = parentId === undefined ? undefined : state.slotByIndex.get(parentId);
    const star = simulation.ledger.particles.find((particle) => particle.type === 'Star');
    const useLogDistance = distanceScaleMode === 'logarithmic' && !!star && star.index !== selected;
    const referenceId = useLogDistance ? star!.index : (parentSlot !== undefined ? parentId : (star && star.index !== selected ? star.index : undefined));
    const referenceSlot = referenceId === undefined ? undefined : state.slotByIndex.get(referenceId);

    // TRJX v2 is frame-major. Reading one particle's orbit still requires reading
    // the frame blocks, so bound the orbit window to ~48 MiB of source position data.
    const orbitCenterFrame = Math.floor(frame);
    const desiredStart = Math.max(0, orbitCenterFrame - history);
    const desiredEnd = Math.min(simulation.trajectory.frameCount, orbitCenterFrame + future + 2);
    const desiredCount = Math.max(1, desiredEnd - desiredStart);
    const maxOrbitFrames = Math.max(1, Math.floor((128 * 1024 * 1024) / Math.max(1, simulation.trajectory.sourceBytesPerFrame)));
    const actualCount = Math.min(desiredCount, maxOrbitFrames);
    const historyShare = history + future > 0 ? history / (history + future) : 0.5;
    let actualStart = Math.max(desiredStart, orbitCenterFrame - Math.floor((actualCount - 1) * historyShare));
    let actualEnd = Math.min(desiredEnd, actualStart + actualCount);
    if (actualEnd - actualStart < actualCount) actualStart = Math.max(desiredStart, actualEnd - actualCount);

    let cancelled = false;
    simulation.trajectory.particleRange(actualStart, actualEnd, selectedSlot, referenceSlot).then((pathData) => {
      if (cancelled || api.current !== state) return;
      const currentLower = Math.floor(frame);
      const currentUpper = Math.min(simulation.trajectory.frameCount - 1, currentLower + 1);
      const currentFraction = Math.max(0, Math.min(1, frame - currentLower));
      return Promise.all([
        simulation.trajectory.frame(currentLower),
        currentUpper === currentLower ? Promise.resolve(null) : simulation.trajectory.frame(currentUpper),
      ]).then(([lower, upper]) => {
        if (cancelled) return;
        const currentData = upper && currentFraction > 0
          ? (simulation.trajectory.float64 ? new Float64Array(lower.length) : new Float32Array(lower.length))
          : lower;
        if (upper && currentFraction > 0) {
          for (let i = 0; i < currentData.length; i++) currentData[i] = lower[i] + (upper[i] - lower[i]) * currentFraction;
        }
        const hasReference = referenceSlot !== undefined;
        const components = hasReference ? 6 : 3;
        const selectedCurrentOffset = selectedSlot * 3;
        const referenceCurrentOffset = hasReference ? referenceSlot * 3 : -1;
        const selectedNowX = currentData[selectedCurrentOffset];
        const selectedNowY = currentData[selectedCurrentOffset + 1];
        const selectedNowZ = currentData[selectedCurrentOffset + 2];
        const referenceNowX = referenceCurrentOffset >= 0 ? currentData[referenceCurrentOffset] : 0;
        const referenceNowY = referenceCurrentOffset >= 0 ? currentData[referenceCurrentOffset + 1] : 0;
        const referenceNowZ = referenceCurrentOffset >= 0 ? currentData[referenceCurrentOffset + 2] : 0;
        const positions = new Float32Array((pathData.length / components) * 3);
        for (let i = 0; i < pathData.length / components; i++) {
          const sourceOffset = i * components;
          const targetOffset = i * 3;
          const referenceX = hasReference ? pathData[sourceOffset + 3] : 0;
          const referenceY = hasReference ? pathData[sourceOffset + 4] : 0;
          const referenceZ = hasReference ? pathData[sourceOffset + 5] : 0;
          if (useLogDistance && hasReference) {
            const au = astronomicalUnitInPositionUnits(simulation.ledger.units?.position ?? simulation.meta.position_unit);
            // Keep the selected orbit in the same Sun-centred coordinates as the scene.
            const mapped = logDistanceVector(
              pathData[sourceOffset] - referenceX,
              pathData[sourceOffset + 1] - referenceY,
              pathData[sourceOffset + 2] - referenceZ,
              au,
            );
            positions[targetOffset] = mapped.x;
            positions[targetOffset + 1] = mapped.y;
            positions[targetOffset + 2] = mapped.z;
          } else {
            positions[targetOffset] = pathData[sourceOffset] - referenceX + referenceNowX - selectedNowX;
            positions[targetOffset + 1] = pathData[sourceOffset + 1] - referenceY + referenceNowY - selectedNowY;
            positions[targetOffset + 2] = pathData[sourceOffset + 2] - referenceZ + referenceNowZ - selectedNowZ;
          }
        }
        const oldAttribute = state.orbitLine.geometry.getAttribute('position') as THREE.BufferAttribute;
        if (oldAttribute && oldAttribute.count === positions.length / 3) {
          (oldAttribute.array as Float32Array).set(positions);
          oldAttribute.needsUpdate = true;
        } else {
          // Dispose the previous GPU buffer before replacing an attribute of a different length.
          state.orbitLine.geometry.dispose();
          state.orbitLine.geometry = new THREE.BufferGeometry();
          state.orbitLine.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
        }
        state.orbitLine.geometry.setDrawRange(0, positions.length / 3);
        state.orbitLine.geometry.computeBoundingSphere();
        const particle = simulation.ledger.particles[selectedSlot];
        (state.orbitLine.material as THREE.LineBasicMaterial).color.setHex(colors[particle.type] ?? colors.Other);
        state.orbitLine.visible = positions.length >= 6;
      });
    }).catch((error: unknown) => {
      if (!cancelled) console.error('Orbit load failed', error);
    });
    return () => { cancelled = true; };
  }, [simulation, selected, orbitFrame, history, future, distanceScaleMode]);


  return (
    <div className="scene-wrap" ref={host}>
      <div className="scene-hint">Drag to rotate · scroll to zoom · click a body or satellite point to focus · selected orbit only</div>
    </div>
  );
}
