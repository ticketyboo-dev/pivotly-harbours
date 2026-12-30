import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { buildOrganicGrid } from '../sim/organicGrid.js';
import { TICKETYBOO_THEMES } from '../sim/palette.js';
import type { HarbourBlock, OrganicGrid } from '../sim/types.js';
import { buildHarbourGeometry, WATER_Y, type HarbourMaterials } from './geometry.js';
import { createCobbleTexture, createPlasterTexture, createRoofTileTexture, createSeawallTexture } from './textures.js';

export type OrbTheme = keyof typeof TICKETYBOO_THEMES;

export interface OrbRunInput {
  id: string;
  harbourName: string;
  modelName: string;
  modelId: string;
  modelVersion?: number;
  parentRunId?: string;
  passRate: number;
  totalUsd: number;
  mode: 'live-api' | 'local-sim';
  blocks: HarbourBlock[];
}

export interface MountWorldOrbOptions {
  gridSeed?: number;
  theme?: OrbTheme;
  onSelect?: (runId: string) => void;
  onHover?: (run: OrbRunInput | null, clientX: number, clientY: number) => void;
}

export interface WorldOrbController {
  setRuns: (runs: OrbRunInput[], selectedId?: string | null) => void;
  focusRun: (runId: string, hold?: boolean) => void;
  resetView: () => void;
  zoomBy: (factor: number) => void;
  highlightModel: (modelId: string | null) => void;
  setTheme: (theme: OrbTheme) => void;
  setPaused: (paused: boolean) => void;
  destroy: () => void;
}

export const MAX_ORB_ISLANDS = 30;

const MODEL_COLORS = [
  '#C4573D', // terracotta
  '#4D8065', // sage
  '#B8893A', // warm ochre
  '#5A7F96', // Nordic slate blue
  '#9E6B7B', // muted rose
  '#6E7F52', // moss
];

function colorForModel(modelId: string, allModelIds: string[]): string {
  const idx = allModelIds.indexOf(modelId);
  return MODEL_COLORS[(idx >= 0 ? idx : 0) % MODEL_COLORS.length];
}

const gridCache = new Map<number, OrganicGrid>();
function getGrid(seed: number): OrganicGrid {
  let g = gridCache.get(seed);
  if (!g) {
    g = buildOrganicGrid(seed);
    gridCache.set(seed, g);
  }
  return g;
}

/**
 * Phyllotaxis archipelago layout on the calm flat sea:
 * - Natural, organic island spacing with zero collisions
 * - Compact when 4 islands exist, gracefully expands as up to 30 islands settle
 */
function archipelagoPosition(index: number, total: number): [number, number] {
  if (total <= 1) return [0, 0];
  if (total <= 4) {
    // Cozy diamond-arc quartet framing when only 2-4 harbours are archived
    const angle = (index / total) * Math.PI * 2 + 0.45;
    const radius = 9.2;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius * 0.85];
  }
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const r = 8.4 * Math.sqrt(index + 0.75);
  const theta = index * goldenAngle + 0.4;
  return [Math.cos(theta) * r, Math.sin(theta) * r];
}

/** Cute wooden sailboat gliding on the calm sea between harbours */
function buildSailboat(hullMat: THREE.Material, sailMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.76), hullMat);
  hull.position.y = 0.08;
  hull.castShadow = true;
  g.add(hull);
  const sail = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.78, 3), sailMat);
  sail.position.set(0, 0.52, 0.04);
  sail.castShadow = true;
  g.add(sail);
  return g;
}

/** Clean 2D nautical chart fallback when WebGL is disabled */
function mount2DArchipelagoFallback(
  canvas: HTMLCanvasElement,
  options: MountWorldOrbOptions,
): WorldOrbController {
  let runs: OrbRunInput[] = [];
  let selectedId: string | null = null;
  let highlightedModel: string | null = null;
  let theme: OrbTheme = options.theme || 'light';
  const hitPoints: { run: OrbRunInput; x: number; y: number }[] = [];

  const draw = () => {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width || 640));
    const h = Math.max(1, Math.round(rect.height || 420));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    const th = TICKETYBOO_THEMES[theme];
    ctx.fillStyle = th.skyHorizon;
    ctx.fillRect(0, 0, w, h);

    // Soft sea-glass vignette
    const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, 24, w * 0.5, h * 0.5, Math.max(w, h) * 0.52);
    grad.addColorStop(0, th.water);
    grad.addColorStop(1, th.skyHorizon);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const visibleRuns = runs.slice(0, MAX_ORB_ISLANDS);
    const allModels = [...new Set(visibleRuns.map(r => r.modelId))];
    const coords = visibleRuns.map((_, i) => archipelagoPosition(i, visibleRuns.length));
    let maxExtent = 14;
    for (const [x, z] of coords) maxExtent = Math.max(maxExtent, Math.abs(x) + 6, Math.abs(z) + 6);
    const scale = (Math.min(w, h) * 0.42) / maxExtent;

    const toScreen = (x: number, z: number): [number, number] => [w * 0.5 + x * scale, h * 0.5 + z * scale];

    // Draw nautical lineage lines
    const byModel = new Map<string, { run: OrbRunInput; pos: [number, number] }[]>();
    visibleRuns.forEach((run, i) => {
      const list = byModel.get(run.modelId) || [];
      list.push({ run, pos: toScreen(coords[i][0], coords[i][1]) });
      byModel.set(run.modelId, list);
    });
    for (const [mid, list] of byModel.entries()) {
      if (list.length < 2) continue;
      list.sort((a, b) => (a.run.modelVersion || 1) - (b.run.modelVersion || 1));
      ctx.strokeStyle = colorForModel(mid, allModels);
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = highlightedModel === mid ? 2.2 : 1.2;
      ctx.globalAlpha = highlightedModel === mid ? 0.9 : 0.45;
      ctx.beginPath();
      list.forEach((pt, idx) => idx === 0 ? ctx.moveTo(pt.pos[0], pt.pos[1]) : ctx.lineTo(pt.pos[0], pt.pos[1]));
      ctx.stroke();
      ctx.setLineDash([]);
    }

    hitPoints.length = 0;
    visibleRuns.forEach((run, i) => {
      const [sx, sy] = toScreen(coords[i][0], coords[i][1]);
      const isSel = run.id === selectedId;
      const isHl = highlightedModel === run.modelId;
      const col = colorForModel(run.modelId, allModels);
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(sx, sy, isSel ? 9 : isHl ? 7.5 : 6, 0, Math.PI * 2);
      ctx.fill();
      if (isSel) {
        ctx.strokeStyle = theme === 'light' ? '#1E242B' : '#F4EFE4';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.fillStyle = theme === 'light' ? '#1E242B' : '#E9EEF2';
      ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(run.harbourName, sx + 12, sy + 4);
      hitPoints.push({ run, x: sx, y: sy });
    });

    ctx.restore();
  };

  const ro = new ResizeObserver(draw);
  ro.observe(canvas);
  const onClick = (ev: MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    let best: { run: OrbRunInput; d: number } | null = null;
    for (const pt of hitPoints) {
      const d = Math.hypot(pt.x - x, pt.y - y);
      if (d < 20 && (!best || d < best.d)) best = { run: pt.run, d };
    }
    if (best) {
      selectedId = best.run.id;
      draw();
      options.onSelect?.(best.run.id);
    }
  };
  canvas.addEventListener('click', onClick);
  draw();

  return {
    setRuns(next, sel) {
      runs = next;
      if (sel !== undefined) selectedId = sel;
      draw();
    },
    focusRun(id) {
      selectedId = id;
      draw();
    },
    resetView() {},
    zoomBy() {},
    highlightModel(m) {
      highlightedModel = m;
      draw();
    },
    setTheme(t) {
      theme = t;
      draw();
    },
    setPaused() {},
    destroy() {
      ro.disconnect();
      canvas.removeEventListener('click', onClick);
    },
  };
}

/**
 * The Living Archipelago:
 * Uses the exact same planar Reflector water, warm Scandinavian matte plaster/terracotta
 * materials, soft shadows, and parchment fog blend as the main harbours.
 */
export function mountWorldOrb(
  canvas: HTMLCanvasElement,
  options: MountWorldOrbOptions = {},
): WorldOrbController {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'low-power',
    });
  } catch {
    return mount2DArchipelagoFallback(canvas, options);
  }

  let theme: OrbTheme = options.theme || 'light';
  const grid = getGrid(options.gridSeed ?? 1337);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.16;

  const scene = new THREE.Scene();
  const fog = new THREE.Fog('#FFFDF8', 48, 128);
  scene.fog = fog;

  const camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.3, 360);
  camera.position.set(22, 13.5, 28);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.enableZoom = false; // Avoid scroll-wheel trapping page scroll; zoom via UI buttons
  controls.maxPolarAngle = 1.36; // Keep gracefully above the water surface
  controls.minPolarAngle = 0.28;
  controls.minDistance = 10;
  controls.maxDistance = 78;
  controls.target.set(0, 0.8, 0);

  // Exact Ticketyboo warm Scandinavian lighting
  const hemi = new THREE.HemisphereLight('#FFF9EE', '#DDD0BC', 2.1);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight('#FFF2DA', 3.1);
  sun.position.set(24, 34, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: 4, far: 110 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.035;
  scene.add(sun, sun.target);

  // Soft Scandinavian sky dome
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color('#FAF6EC') },
      uHorizon: { value: new THREE.Color('#FFFDF8') },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uTop; uniform vec3 uHorizon; varying vec3 vDir;
      void main(){ float h = clamp(vDir.y, 0.0, 1.0); gl_FragColor = vec4(mix(uHorizon, uTop, pow(h, 0.55)), 1.0); }`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(220, 24, 14), skyMat));

  // Soft sea floor underneath translucent reflective sea
  const seaFloorMat = new THREE.MeshStandardMaterial({ color: '#8BA8A0', roughness: 1 });
  const seaFloor = new THREE.Mesh(new THREE.PlaneGeometry(340, 340).rotateX(-Math.PI / 2), seaFloorMat);
  seaFloor.position.y = WATER_Y - 1.0;
  seaFloor.receiveShadow = true;
  scene.add(seaFloor);

  // Exact planar Reflector water shader from harbourStage.ts, widened for the archipelago
  const waterShader = {
    uniforms: {
      color: { value: null },
      tDiffuse: { value: null },
      textureMatrix: { value: null },
      uTime: { value: 0 },
      uWater: { value: new THREE.Color('#B4CCC5') },
      uFog: { value: new THREE.Color('#FFFDF8') },
      uCenter: { value: new THREE.Vector2(0, 0) },
      uMistNear: { value: 22.0 },
      uMistFar: { value: 68.0 },
    },
    vertexShader: `
      uniform mat4 textureMatrix;
      varying vec4 vUv;
      varying vec3 vWp;
      void main() {
        vUv = textureMatrix * vec4(position, 1.0);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWp = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform vec3 uWater;
      uniform vec3 uFog;
      uniform float uTime;
      uniform vec2 uCenter;
      uniform float uMistNear;
      uniform float uMistFar;
      varying vec4 vUv;
      varying vec3 vWp;
      void main() {
        float rad = length(vWp.xz - uCenter);
        float nearArch = 1.0 - smoothstep(10.0, 52.0, rad);
        vec2 wave = vec2(
          sin(vWp.x * 0.95 + uTime * 0.85) + cos(vWp.z * 1.25 - uTime * 0.6),
          cos(vWp.z * 1.05 + uTime * 0.7) + sin(vWp.x * 0.8 - uTime * 0.5)
        ) * 0.0038 * (0.35 + 0.65 * nearArch);
        vec4 uv = vUv;
        uv.xy += wave * uv.w;
        vec3 refl = texture2DProj(tDiffuse, uv).rgb;
        vec3 col = mix(uWater, refl, 0.32 * nearArch + 0.08);
        float glint = sin(vWp.x * 1.4 + uTime * 0.9) * cos(vWp.z * 1.6 - uTime * 0.75);
        col += uWater * (0.04 * glint * nearArch);
        float mist = smoothstep(uMistNear, uMistFar, rad);
        gl_FragColor = vec4(mix(col, uFog, mist), mix(0.94, 1.0, mist));
      }`,
  };

  const water = new Reflector(new THREE.PlaneGeometry(340, 340), {
    shader: waterShader,
    textureWidth: 512,
    textureHeight: 512,
    clipBias: 0.003,
  });
  water.rotation.x = -Math.PI / 2;
  water.position.y = WATER_Y;
  (water.material as THREE.ShaderMaterial).transparent = true;
  (water.material as THREE.ShaderMaterial).depthWrite = false;
  scene.add(water);

  // Tiny wooden sailboats cruising peacefully between islands
  const boatHullMat = new THREE.MeshStandardMaterial({ color: '#8F4E3A', roughness: 0.88 });
  const boatSailMat = new THREE.MeshStandardMaterial({ color: '#FAF6EC', roughness: 0.92 });
  const boats: { mesh: THREE.Group; radius: number; phase: number; speed: number; cx: number; cz: number }[] = [];
  const boatDefs: [number, number, number, number, number][] = [
    [0, 0, 5.2, 0.0, 0.14],
    [3, -2, 13.8, 2.1, -0.09],
    [-4, 3, 17.5, 4.2, 0.075],
  ];
  for (const [cx, cz, radius, phase, speed] of boatDefs) {
    const b = buildSailboat(boatHullMat, boatSailMat);
    scene.add(b);
    boats.push({ mesh: b, cx, cz, radius, phase, speed });
  }

  // Exact Ticketyboo harbour materials
  const mats: HarbourMaterials = {
    plaster: new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: createPlasterTexture(),
      roughness: 0.9,
      metalness: 0.0,
    }),
    roof: new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: createRoofTileTexture(),
      roughness: 0.82,
      metalness: 0.02,
    }),
    cobble: new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: createCobbleTexture(),
      roughness: 0.94,
      metalness: 0.0,
    }),
    seawall: new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: createSeawallTexture(),
      roughness: 0.92,
      metalness: 0.02,
    }),
    trim: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.85,
      metalness: 0.04,
    }),
    windowLit: new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: new THREE.Color(0xFFD78E),
      emissiveIntensity: 0.06,
      roughness: 0.45,
    }),
    foliage: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
    }),
    foam: new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    }),
  };

  const islandsGroup = new THREE.Group();
  const routesGroup = new THREE.Group();
  scene.add(islandsGroup);
  scene.add(routesGroup);

  interface IslandRecord {
    run: OrbRunInput;
    pos: THREE.Vector3;
    holder: THREE.Group;
    hitMesh: THREE.Mesh;
    haloMat: THREE.MeshBasicMaterial;
  }
  interface RouteRecord {
    modelId: string;
    mat: THREE.LineDashedMaterial;
    chevronMat: THREE.MeshBasicMaterial;
  }

  let islandRecords: IslandRecord[] = [];
  let routeRecords: RouteRecord[] = [];
  let selectedId: string | null = null;
  let hoveredId: string | null = null;
  let highlightedModel: string | null = null;
  let focusLocked = false;
  let paused = false;
  let destroyed = false;

  // Gentle low-arc cruise state + smooth camera glide on island selection
  let cruiseAngle = 0.65;
  let cruiseRadius = 29;
  let cruiseHeight = 12.2;
  let userInteracting = false;
  let idleResumeAt = 0;
  let glideTarget: THREE.Vector3 | null = null;
  let glideCamPos: THREE.Vector3 | null = null;

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let pointerDownPos: [number, number] | null = null;

  function applyTheme(next: OrbTheme) {
    theme = next;
    const th = TICKETYBOO_THEMES[next];
    fog.color.set(th.skyHorizon);
    skyMat.uniforms.uTop.value.set(th.skyTop);
    skyMat.uniforms.uHorizon.value.set(th.skyHorizon);
    seaFloorMat.color.set(th.seaFloor);
    const wu = (water.material as THREE.ShaderMaterial).uniforms;
    wu.uWater.value.set(th.water);
    wu.uFog.value.set(th.skyHorizon);
    sun.color.set(th.sun);
    sun.intensity = th.sunIntensity;
    hemi.color.set(th.hemiSky);
    hemi.groundColor.set(th.hemiGround);
    hemi.intensity = th.hemiIntensity;
    mats.windowLit.emissiveIntensity = th.windowGlow;
  }

  function updateHighlights() {
    const maxVerByModel = new Map<string, number>();
    for (const rec of islandRecords) {
      const v = rec.run.modelVersion || 1;
      maxVerByModel.set(rec.run.modelId, Math.max(maxVerByModel.get(rec.run.modelId) || 1, v));
    }
    for (const rec of islandRecords) {
      const isSel = rec.run.id === selectedId;
      const isHov = rec.run.id === hoveredId;
      const isModelMatch = Boolean(highlightedModel && rec.run.modelId === highlightedModel);
      if (isSel) {
        rec.haloMat.opacity = 0.78;
      } else if (isHov) {
        rec.haloMat.opacity = 0.58;
      } else if (isModelMatch) {
        const maxV = maxVerByModel.get(rec.run.modelId) || 1;
        const v = rec.run.modelVersion || 1;
        const recency = maxV > 1 ? (v - 1) / (maxV - 1) : 1;
        rec.haloMat.opacity = 0.22 + recency * 0.28;
      } else {
        rec.haloMat.opacity = 0.0;
      }
    }
    for (const rt of routeRecords) {
      const active = Boolean(
        (highlightedModel && rt.modelId === highlightedModel) ||
        (selectedId && islandRecords.find(r => r.run.id === selectedId)?.run.modelId === rt.modelId),
      );
      rt.mat.opacity = active ? 0.9 : 0.35;
      rt.chevronMat.opacity = active ? 0.92 : 0.34;
    }
  }

  function clearArchipelago() {
    while (islandsGroup.children.length) {
      const child = islandsGroup.children[0];
      islandsGroup.remove(child);
      child.traverse(obj => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
    }
    while (routesGroup.children.length) {
      const child = routesGroup.children[0];
      routesGroup.remove(child);
      if (child instanceof THREE.Line) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
    islandRecords = [];
    routeRecords = [];
  }

  function buildArchipelago(runs: OrbRunInput[], selId?: string | null) {
    clearArchipelago();
    const visibleRuns = runs.slice(0, MAX_ORB_ISLANDS);
    const allModels = [...new Set(visibleRuns.map(r => r.modelId))];
    const posById = new Map<string, THREE.Vector3>();
    let maxRadius = 14;

    visibleRuns.forEach((run, i) => {
      const [ix, iz] = archipelagoPosition(i, visibleRuns.length);
      const pos = new THREE.Vector3(ix, 0, iz);
      posById.set(run.id, pos);
      maxRadius = Math.max(maxRadius, Math.hypot(ix, iz) + 7);

      const accent = colorForModel(run.modelId, allModels);
      const holder = new THREE.Group();
      holder.position.set(ix, WATER_Y, iz);
      holder.rotation.y = (i * 0.95) % (Math.PI * 2);

      const built = buildHarbourGeometry(grid, run.blocks, mats);
      const scale = 0.62;
      built.group.scale.setScalar(scale);
      built.group.position.set(-built.boundsCenter.x * scale, 0, -built.boundsCenter.z * scale);
      holder.add(built.group);

      // Subtle selection ring flush with the water surface (hidden at rest)
      const ringR = Math.max(3.6, built.boundsRadius * scale * 1.06);
      const haloMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(accent),
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const halo = new THREE.Mesh(new THREE.RingGeometry(ringR, ringR + 0.24, 40), haloMat);
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.06;
      holder.add(halo);

      // Invisible hit cylinder for crisp click/hover
      const hitMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(ringR * 0.95, ringR * 0.95, 3.8, 12),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hitMesh.position.y = 1.6;
      hitMesh.userData.runId = run.id;
      holder.add(hitMesh);

      islandsGroup.add(holder);
      islandRecords.push({ run, pos, holder, hitMesh, haloMat });
    });

    // Update water mist & cruise distance to frame the whole archipelago cleanly
    const wu = (water.material as THREE.ShaderMaterial).uniforms;
    wu.uMistNear.value = Math.max(20, maxRadius * 1.15);
    wu.uMistFar.value = Math.max(58, maxRadius * 2.55);
    fog.near = Math.max(42, maxRadius * 1.9);
    fog.far = Math.max(115, maxRadius * 4.4);
    cruiseRadius = Math.max(24, Math.min(54, maxRadius * 1.65));
    cruiseHeight = Math.max(9.5, Math.min(20, cruiseRadius * 0.42));

    // Nautical chart sea lanes connecting v1 -> v2 -> v3 of the same LLM
    const byModel = new Map<string, OrbRunInput[]>();
    for (const r of visibleRuns) {
      const list = byModel.get(r.modelId) || [];
      list.push(r);
      byModel.set(r.modelId, list);
    }
    for (const [modelId, list] of byModel.entries()) {
      if (list.length < 2) continue;
      const ordered = [...list].sort((a, b) => (a.modelVersion || 1) - (b.modelVersion || 1));
      const accent = colorForModel(modelId, allModels);
      for (let k = 0; k < ordered.length - 1; k++) {
        const pA = posById.get(ordered[k].id);
        const pB = posById.get(ordered[k + 1].id);
        if (!pA || !pB) continue;
        // Gentle curved nautical sea-route right on the water surface
        const mid = pA.clone().add(pB).multiplyScalar(0.5);
        const perp = new THREE.Vector3(-(pB.z - pA.z), 0, pB.x - pA.x).normalize();
        mid.addScaledVector(perp, pA.distanceTo(pB) * 0.16);
        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(pA.x, 0.07, pA.z),
          new THREE.Vector3(mid.x, 0.07, mid.z),
          new THREE.Vector3(pB.x, 0.07, pB.z),
        );
        const geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(36));
        const mat = new THREE.LineDashedMaterial({
          color: new THREE.Color(accent),
          dashSize: 0.7,
          gapSize: 0.45,
          transparent: true,
          opacity: 0.4,
        });
        const line = new THREE.Line(geo, mat);
        line.computeLineDistances();
        routesGroup.add(line);

        // Subtle forward chevron on the water showing older -> newer direction
        const midPt = curve.getPoint(0.5);
        const tangent = curve.getTangent(0.5).setY(0).normalize();
        const chevGeo = new THREE.BufferGeometry();
        // Flat arrowhead in local XZ pointing along +Z
        chevGeo.setAttribute(
          'position',
          new THREE.Float32BufferAttribute(
            [
              0, 0, 0.42,
              -0.30, 0, -0.24,
              0, 0, -0.06,
              0, 0, 0.42,
              0, 0, -0.06,
              0.30, 0, -0.24,
            ],
            3,
          ),
        );
        const chevronMat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(accent),
          transparent: true,
          opacity: 0.34,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const chevron = new THREE.Mesh(chevGeo, chevronMat);
        chevron.position.set(midPt.x, 0.08, midPt.z);
        chevron.rotation.y = Math.atan2(tangent.x, tangent.z);
        routesGroup.add(chevron);

        routeRecords.push({ modelId, mat, chevronMat });
      }
    }

    if (selId !== undefined) selectedId = selId;
    else if (!selectedId && visibleRuns[0]) selectedId = visibleRuns[0].id;
    updateHighlights();
  }

  function focusRun(runId: string, hold = false) {
    selectedId = runId;
    focusLocked = Boolean(hold);
    const rec = islandRecords.find(r => r.run.id === runId);
    if (rec) {
      glideTarget = new THREE.Vector3(rec.pos.x, 1.0, rec.pos.z);
      // Glide to a warm, low scenic angle overlooking the selected harbour
      const dir = new THREE.Vector3(rec.pos.x, 0, rec.pos.z);
      if (dir.lengthSq() < 0.01) dir.set(1, 0, 1);
      dir.normalize();
      glideCamPos = new THREE.Vector3(
        rec.pos.x + dir.x * 11.5 + 5.5,
        7.6,
        rec.pos.z + dir.z * 11.5 + 8.5,
      );
      idleResumeAt = performance.now() + 6500;
    }
    updateHighlights();
  }

  function pickAtEvent(ev: PointerEvent): IslandRecord | null {
    const rect = canvas.getBoundingClientRect();
    pointerNdc.x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    pointerNdc.y = -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);
    const hits = raycaster.intersectObjects(islandRecords.map(r => r.hitMesh), false);
    if (!hits.length) return null;
    const hitId = hits[0].object.userData.runId as string;
    return islandRecords.find(r => r.run.id === hitId) || null;
  }

  controls.addEventListener('start', () => {
    userInteracting = true;
    glideTarget = null;
    glideCamPos = null;
  });
  controls.addEventListener('end', () => {
    userInteracting = false;
    idleResumeAt = performance.now() + 4500;
  });

  const onPointerDown = (ev: PointerEvent) => {
    pointerDownPos = [ev.clientX, ev.clientY];
  };
  const onPointerMove = (ev: PointerEvent) => {
    if (userInteracting) return;
    const hit = pickAtEvent(ev);
    const nextHover = hit ? hit.run.id : null;
    if (nextHover !== hoveredId) {
      hoveredId = nextHover;
      canvas.style.cursor = hit ? 'pointer' : 'grab';
      updateHighlights();
    }
    options.onHover?.(hit ? hit.run : null, ev.clientX, ev.clientY);
  };
  const onPointerUp = (ev: PointerEvent) => {
    if (pointerDownPos) {
      const dist = Math.hypot(ev.clientX - pointerDownPos[0], ev.clientY - pointerDownPos[1]);
      if (dist < 5) {
        const hit = pickAtEvent(ev);
        if (hit) {
          focusRun(hit.run.id, Boolean(highlightedModel));
          options.onSelect?.(hit.run.id);
        }
      }
    }
    pointerDownPos = null;
  };
  const onPointerLeave = () => {
    if (hoveredId) {
      hoveredId = null;
      updateHighlights();
      options.onHover?.(null, 0, 0);
    }
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointerleave', onPointerLeave);

  function syncSize() {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width || 640));
    const h = Math.max(1, Math.round(rect.height || 420));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(syncSize);
  ro.observe(canvas);
  syncSize();
  applyTheme(theme);

  let raf = 0;
  let lastT = performance.now();
  let elapsed = 0;

  function tick(now: number) {
    if (destroyed) return;
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;

    if (!paused) {
      elapsed += dt;
      (water.material as THREE.ShaderMaterial).uniforms.uTime.value = elapsed;

      // Sailboats gliding calmly between harbours
      for (const b of boats) {
        const a = b.phase + elapsed * b.speed;
        const nx = b.cx + Math.cos(a) * b.radius;
        const nz = b.cz + Math.sin(a) * b.radius;
        const dir = b.speed >= 0 ? 1 : -1;
        b.mesh.position.set(nx, WATER_Y, nz);
        b.mesh.rotation.y = -a + (dir > 0 ? 0 : Math.PI);
      }

      if (glideTarget && glideCamPos) {
        const k = Math.min(1, dt * 3.6);
        controls.target.lerp(glideTarget, k);
        camera.position.lerp(glideCamPos, k);
        if (controls.target.distanceTo(glideTarget) < 0.08 && camera.position.distanceTo(glideCamPos) < 0.12) {
          glideTarget = null;
          glideCamPos = null;
        }
      } else if (!userInteracting && !focusLocked && now > idleResumeAt) {
        // Gentle, serene low-arc cruise around the archipelago
        cruiseAngle += dt * 0.042;
        const wantPos = new THREE.Vector3(
          Math.cos(cruiseAngle) * cruiseRadius,
          cruiseHeight,
          Math.sin(cruiseAngle) * cruiseRadius,
        );
        camera.position.lerp(wantPos, Math.min(1, dt * 0.65));
        controls.target.lerp(new THREE.Vector3(0, 0.8, 0), Math.min(1, dt * 0.65));
      }

      controls.update();
      renderer.render(scene, camera);
    }
    raf = requestAnimationFrame(tick);
  }
  raf = requestAnimationFrame(tick);

  return {
    setRuns(runs, sel) {
      buildArchipelago(runs, sel);
    },
    focusRun,
    resetView() {
      focusLocked = false;
      glideTarget = new THREE.Vector3(0, 0.8, 0);
      glideCamPos = new THREE.Vector3(
        Math.cos(cruiseAngle) * cruiseRadius,
        cruiseHeight,
        Math.sin(cruiseAngle) * cruiseRadius,
      );
      idleResumeAt = performance.now() + 2500;
    },
    zoomBy(factor: number) {
      glideTarget = null;
      glideCamPos = null;
      const offset = camera.position.clone().sub(controls.target);
      const nextLen = Math.max(controls.minDistance, Math.min(controls.maxDistance, offset.length() * factor));
      offset.setLength(nextLen);
      camera.position.copy(controls.target).add(offset);
      idleResumeAt = performance.now() + 5000;
      if (paused) {
        controls.update();
        renderer.render(scene, camera);
      }
    },
    highlightModel(modelId) {
      highlightedModel = modelId;
      if (!modelId) focusLocked = false;
      updateHighlights();
    },
    setTheme(next) {
      applyTheme(next);
      if (paused) renderer.render(scene, camera);
    },
    setPaused(next) {
      paused = next;
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      clearArchipelago();
      renderer.dispose();
    },
  };
}
