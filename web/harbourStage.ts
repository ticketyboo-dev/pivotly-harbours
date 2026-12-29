import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildOrganicGrid } from '../sim/organicGrid.js';
import { TICKETYBOO_THEMES } from '../sim/palette.js';
import { createStarterHarbour } from '../sim/economy.js';
import type { HarbourBlock, OrganicGrid } from '../sim/types.js';
import { buildHarbourGeometry, HarbourMaterials, WATER_Y } from './geometry.js';
import { HarbourLife } from './life.js';
import { createCobbleTexture, createPlasterTexture, createRoofTileTexture, createSeawallTexture } from './textures.js';

export type ThemeKey = keyof typeof TICKETYBOO_THEMES;

export interface MountHarbourOptions {
  side: 'left' | 'right';
  gridSeed?: number;
  theme?: ThemeKey;
  staticMode?: boolean;
  initialBlocks?: HarbourBlock[];
}

export interface HarbourController {
  loadBlocks: (blocks: HarbourBlock[], instant?: boolean) => void;
  applyDelta: (added: HarbourBlock[], shipped?: boolean) => void;
  setTheme: (theme: ThemeKey) => void;
  setSide: (side: 'left' | 'right') => void;
  setPlaying: (playing: boolean) => void;
  setPaused: (paused: boolean) => void;
  renderImmediate: (width: number, height: number) => void;
  destroy: () => void;
}

// Cache organic grid per seed so multiple canvases on one page share the exact same mesh math
const gridCache = new Map<number, OrganicGrid>();
function getCachedGrid(seed: number): OrganicGrid {
  let g = gridCache.get(seed);
  if (!g) {
    g = buildOrganicGrid(seed);
    gridCache.set(seed, g);
  }
  return g;
}

function shadeHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean, 16);
  if (!Number.isFinite(n)) return hex;
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * factor)));
  return `rgb(${r},${g},${b})`;
}

/**
 * Clean 2D isometric fallback renderer when WebGL is disabled or unavailable
 * (e.g. locked-down corporate laptops or headless environments).
 */
function paint2DIsometricHarbour(
  canvas: HTMLCanvasElement,
  grid: OrganicGrid,
  blocks: HarbourBlock[],
  side: 'left' | 'right',
  themeKey: ThemeKey,
  width: number,
  height: number,
): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  const th = TICKETYBOO_THEMES[themeKey];
  ctx.fillStyle = th.skyHorizon;
  ctx.fillRect(0, 0, w, h);

  // Soft Nordic sea mist ellipse
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.56, Math.min(w, h) * 0.08, w * 0.5, h * 0.56, Math.max(w, h) * 0.46);
  grad.addColorStop(0, th.water);
  grad.addColorStop(1, th.skyHorizon);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const flip = side === 'right' ? -1 : 1;
  const angle = flip * 0.62;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);

  const pts = blocks.map(b => {
    const cell = grid.cells[b.cellId];
    const cx = cell ? cell.center[0] : 0;
    const cz = cell ? cell.center[1] : 0;
    const rx = cx * ca - cz * sa;
    const rz = cx * sa + cz * ca;
    return { b, rx, rz, depth: rz + b.level * 0.02 };
  });

  // Auto-fit bounds cleanly inside the canvas
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    const px = p.rx;
    const py = p.rz * 0.52 - p.b.level * 0.85;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  const spanX = Math.max(4.2, maxX - minX + 2.4);
  const spanY = Math.max(3.6, maxY - minY + 2.6);
  const scale = Math.min((w * 0.72) / spanX, (h * 0.68) / spanY);
  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;

  const topByCell = new Map<number, number>();
  for (const b of blocks) {
    topByCell.set(b.cellId, Math.max(topByCell.get(b.cellId) ?? -1, b.level));
  }

  pts.sort((a, b) => a.depth - b.depth || a.b.level - b.b.level);

  const bw = scale * 0.72;
  const bh = scale * 0.82;
  const isoY = bw * 0.48;
  const ink = th.ink;

  for (const { b, rx, rz } of pts) {
    const sx = w * 0.5 + (rx - midX) * scale;
    const baseY = h * 0.56 + (rz * 0.52 - b.level * 0.85 - midY) * scale;

    if (b.level === 0) {
      const qh = scale * 0.34;
      const isGreen = b.kind === 'green';
      // Stone quay prism (or coastal green park)
      ctx.fillStyle = shadeHex('#C9C0B0', 0.92);
      ctx.beginPath();
      ctx.moveTo(sx, baseY + isoY);
      ctx.lineTo(sx - bw, baseY);
      ctx.lineTo(sx - bw, baseY + qh);
      ctx.lineTo(sx, baseY + isoY + qh);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = shadeHex('#B6AC9B', 0.86);
      ctx.beginPath();
      ctx.moveTo(sx, baseY + isoY);
      ctx.lineTo(sx + bw, baseY);
      ctx.lineTo(sx + bw, baseY + qh);
      ctx.lineTo(sx, baseY + isoY + qh);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = isGreen ? '#82A16B' : '#DDD5C7';
      ctx.beginPath();
      ctx.moveTo(sx, baseY - isoY);
      ctx.lineTo(sx + bw, baseY);
      ctx.lineTo(sx, baseY + isoY);
      ctx.lineTo(sx - bw, baseY);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.globalAlpha = 0.25;
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (isGreen) {
        ctx.fillStyle = '#5D8A55';
        ctx.beginPath();
        ctx.arc(sx - bw * 0.2, baseY - isoY * 0.25, Math.max(2, bw * 0.28), 0, Math.PI * 2);
        ctx.arc(sx + bw * 0.22, baseY + isoY * 0.05, Math.max(1.8, bw * 0.22), 0, Math.PI * 2);
        ctx.fill();
      }
      continue;
    }

    const wallCol = b.kind === 'lighthouse' ? '#F4EFE4' : (b.color || '#F4EFE4');
    const hw = bw * 0.82;
    const hIso = hw * 0.48;
    const yTop = baseY - bh;

    // Left sunlit wall
    ctx.fillStyle = shadeHex(wallCol, 1.0);
    ctx.beginPath();
    ctx.moveTo(sx, baseY + hIso);
    ctx.lineTo(sx - hw, baseY);
    ctx.lineTo(sx - hw, yTop);
    ctx.lineTo(sx, yTop + hIso);
    ctx.closePath();
    ctx.fill();

    // Right shaded wall
    ctx.fillStyle = shadeHex(wallCol, 0.84);
    ctx.beginPath();
    ctx.moveTo(sx, baseY + hIso);
    ctx.lineTo(sx + hw, baseY);
    ctx.lineTo(sx + hw, yTop);
    ctx.lineTo(sx, yTop + hIso);
    ctx.closePath();
    ctx.fill();

    // Crisp ink edge
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.32;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Warm window accent
    const winCol = th.windowGlow > 0.2 ? '#FFD78E' : '#4E616C';
    ctx.fillStyle = winCol;
    ctx.fillRect(sx - hw * 0.58, yTop + bh * 0.34, Math.max(2, hw * 0.24), Math.max(2.5, bh * 0.3));
    ctx.fillRect(sx + hw * 0.32, yTop + bh * 0.34, Math.max(2, hw * 0.24), Math.max(2.5, bh * 0.3));

    // Roof on top story
    if (topByCell.get(b.cellId) === b.level) {
      const roofCol = b.kind === 'lighthouse' ? '#C8553D' : (b.kind === 'workshop' ? '#637682' : '#CE6D4E');
      const peakY = yTop - bh * (b.kind === 'lighthouse' ? 0.65 : 0.48);
      ctx.fillStyle = roofCol;
      ctx.beginPath();
      ctx.moveTo(sx, peakY);
      ctx.lineTo(sx - hw * 1.08, yTop);
      ctx.lineTo(sx, yTop + hIso * 1.08);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = shadeHex(roofCol, 0.82);
      ctx.beginPath();
      ctx.moveTo(sx, peakY);
      ctx.lineTo(sx + hw * 1.08, yTop);
      ctx.lineTo(sx, yTop + hIso * 1.08);
      ctx.closePath();
      ctx.fill();
    }
  }

  ctx.restore();
}

function create2DFallbackController(
  canvas: HTMLCanvasElement,
  grid: OrganicGrid,
  opts: MountHarbourOptions,
): HarbourController {
  let side = opts.side;
  let theme: ThemeKey = opts.theme || 'dusk';
  let blocks: HarbourBlock[] = opts.initialBlocks || createStarterHarbour(grid);

  const paint = (wOverride?: number, hOverride?: number) => {
    const w = wOverride || canvas.clientWidth || canvas.parentElement?.clientWidth || 300;
    const h = hOverride || canvas.clientHeight || canvas.parentElement?.clientHeight || 200;
    paint2DIsometricHarbour(canvas, grid, blocks, side, theme, w, h);
  };

  const ro = new ResizeObserver(() => paint());
  ro.observe(canvas.parentElement || canvas);
  paint();

  return {
    loadBlocks(nextBlocks) {
      blocks = nextBlocks;
      paint();
    },
    applyDelta(added) {
      blocks = [...blocks, ...added];
      paint();
    },
    setTheme(nextTheme) {
      theme = nextTheme;
      paint();
    },
    setSide(nextSide) {
      side = nextSide;
      paint();
    },
    setPlaying() {},
    setPaused() {},
    renderImmediate(w, h) {
      paint(w, h);
    },
    destroy() {
      ro.disconnect();
    },
  };
}

export function mountHarbour(canvas: HTMLCanvasElement, opts: MountHarbourOptions): HarbourController {
  let side = opts.side;
  const gridSeed = opts.gridSeed ?? 1337;
  const staticMode = !!opts.staticMode;
  const grid = getCachedGrid(gridSeed);

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'low-power',
      preserveDrawingBuffer: staticMode,
    });
  } catch {
    return create2DFallbackController(canvas, grid, opts);
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.18;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#FFFDF8', 90, 210);

  const camera = new THREE.PerspectiveCamera(32, 1, 0.2, 420);
  camera.position.set(side === 'right' ? -13.5 : 13.5, 9.2, 16.0);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = 1.38;
  controls.minDistance = 6;
  controls.maxDistance = 65;
  controls.target.set(0, 1.3, 0);
  if (staticMode) {
    controls.enabled = false;
    canvas.style.cursor = 'default';
  }

  const hemi = new THREE.HemisphereLight('#FFF9EE', '#DDD0BC', 2.15);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight('#FFF2DA', 3.3);
  sun.position.set(side === 'right' ? -16 : 16, 24, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18, near: 2, far: 80 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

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
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(240, 24, 14), skyMat));

  const seaFloorMat = new THREE.MeshStandardMaterial({ color: '#8BA8A0', roughness: 1 });
  const seaFloor = new THREE.Mesh(new THREE.PlaneGeometry(320, 320).rotateX(-Math.PI / 2), seaFloorMat);
  seaFloor.position.y = WATER_Y - 0.95;
  seaFloor.receiveShadow = true;
  scene.add(seaFloor);

  const waterShader = {
    uniforms: {
      color: { value: null },
      tDiffuse: { value: null },
      textureMatrix: { value: null },
      uTime: { value: 0 },
      uWater: { value: new THREE.Color('#B4CCC5') },
      uFog: { value: new THREE.Color('#FFFDF8') },
      uCenter: { value: new THREE.Vector2(0, 0) },
      uMistNear: { value: 7.5 },
      uMistFar: { value: 22.0 },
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
        float nearShore = 1.0 - smoothstep(3.0, 16.0, rad);
        vec2 wave = vec2(
          sin(vWp.x * 1.15 + uTime * 0.9) + cos(vWp.z * 1.55 - uTime * 0.65),
          cos(vWp.z * 1.25 + uTime * 0.75) + sin(vWp.x * 0.95 - uTime * 0.55)
        ) * 0.0042 * (0.35 + 0.65 * nearShore);
        vec4 uv = vUv;
        uv.xy += wave * uv.w;
        vec3 refl = texture2DProj(tDiffuse, uv).rgb;
        vec3 col = mix(uWater, refl, 0.30 * nearShore + 0.08);
        float glint = sin(vWp.x * 1.7 + uTime * 0.95) * cos(vWp.z * 1.9 - uTime * 0.8);
        col += uWater * (0.045 * glint * nearShore);
        float mist = smoothstep(uMistNear, uMistFar, rad);
        gl_FragColor = vec4(mix(col, uFog, mist), mix(0.94, 1.0, mist));
      }`,
  };

  const water = new Reflector(new THREE.PlaneGeometry(320, 320), {
    shader: waterShader,
    textureWidth: 256,
    textureHeight: 256,
    clipBias: 0.003,
  });
  water.rotation.x = -Math.PI / 2;
  water.position.y = WATER_Y;
  (water.material as THREE.ShaderMaterial).transparent = true;
  (water.material as THREE.ShaderMaterial).depthWrite = false;
  scene.add(water);

  const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));

  const gtao = new GTAOPass(scene, camera, 1, 1);
  gtao.blendIntensity = 0.45;
  gtao.updateGtaoMaterial({ radius: 0.55, distanceExponent: 1.3, thickness: 1.1, scale: 1.0, samples: 4 });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 2, rings: 1, samples: 4 });
  composer.addPass(gtao);

  const inkPass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      tNormal: { value: gtao.normalTexture },
      tDepth: { value: gtao.depthTexture },
      resolution: { value: new THREE.Vector2(1, 1) },
      cameraNear: { value: camera.near },
      cameraFar: { value: camera.far },
      uInk: { value: new THREE.Color('#382C24') },
      uStrength: { value: 0.46 },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      #include <packing>
      uniform sampler2D tDiffuse;
      uniform sampler2D tNormal;
      uniform sampler2D tDepth;
      uniform vec2 resolution;
      uniform float cameraNear;
      uniform float cameraFar;
      uniform vec3 uInk;
      uniform float uStrength;
      varying vec2 vUv;
      float vd(vec2 u) { return -perspectiveDepthToViewZ(texture2D(tDepth, u).x, cameraNear, cameraFar); }
      void main() {
        vec4 c = texture2D(tDiffuse, vUv);
        vec2 px = 1.0 / resolution;
        float d0 = vd(vUv);
        vec3 n0 = texture2D(tNormal, vUv).xyz * 2.0 - 1.0;
        float edge = 0.0;
        vec2 offs[4];
        offs[0] = vec2(px.x, 0.0);
        offs[1] = vec2(-px.x, 0.0);
        offs[2] = vec2(0.0, px.y);
        offs[3] = vec2(0.0, -px.y);
        for (int i = 0; i < 4; i++) {
          float d = vd(vUv + offs[i]);
          vec3 n = texture2D(tNormal, vUv + offs[i]).xyz * 2.0 - 1.0;
          edge = max(edge, smoothstep(0.025, 0.085, (d - d0) / max(d0, 0.1)));
          edge = max(edge, smoothstep(0.40, 0.72, 1.0 - dot(n, n0)));
        }
        float fade = 1.0 - smoothstep(32.0, 95.0, d0);
        float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
        c.rgb = max(mix(vec3(lum), c.rgb, 1.24), 0.0);
        c.rgb = mix(c.rgb, c.rgb * 0.44 + uInk * 0.14, edge * uStrength * fade);
        gl_FragColor = c;
      }`,
  });
  composer.addPass(inkPass);

  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0, 0.45, 0.85);
  bloom.enabled = false;
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const plasterTex = createPlasterTexture();
  const roofTex = createRoofTileTexture();
  const cobbleTex = createCobbleTexture();
  const seawallTex = createSeawallTexture();

  const mats: HarbourMaterials = {
    plaster: new THREE.MeshStandardMaterial({
      map: plasterTex,
      bumpMap: plasterTex,
      bumpScale: 0.024,
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.02,
    }),
    roof: new THREE.MeshStandardMaterial({
      map: roofTex,
      bumpMap: roofTex,
      bumpScale: 0.052,
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.04,
    }),
    cobble: new THREE.MeshStandardMaterial({
      map: cobbleTex,
      bumpMap: cobbleTex,
      bumpScale: 0.032,
      vertexColors: true,
      roughness: 0.88,
    }),
    seawall: new THREE.MeshStandardMaterial({
      map: seawallTex,
      bumpMap: seawallTex,
      bumpScale: 0.038,
      vertexColors: true,
      roughness: 0.90,
    }),
    trim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.74 }),
    windowLit: new THREE.MeshStandardMaterial({
      color: '#465A64',
      emissive: new THREE.Color('#FFCB7A'),
      emissiveIntensity: 0,
      roughness: 0.22,
      metalness: 0.12,
    }),
    foliage: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 }),
    foam: new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.65, depthWrite: false }),
  };

  const townPivot = new THREE.Group();
  const baseGroup = new THREE.Group();
  const deltaGroup = new THREE.Group();
  townPivot.add(baseGroup, deltaGroup);
  scene.add(townPivot);

  const beaconLights: THREE.PointLight[] = [];
  const life = new HarbourLife();
  scene.add(life.group);

  let currentBlocks: HarbourBlock[] = opts.initialBlocks || createStarterHarbour(grid);
  let currentTheme: ThemeKey = opts.theme || 'dusk';
  let deltaAnim = 1;
  let paused = false;
  let isPlaying = false;
  let destroyed = false;
  let dirtyFrames = staticMode ? 2 : 0;

  const desiredTarget = new THREE.Vector3(0, 1.3, 0);
  let desiredDist = 20;
  let hasCameraTarget = false;
  let lastCenter = new THREE.Vector3(0, 1.3, 0);
  let lastRadius = 4.5;

  function requestStaticPaint() {
    if (staticMode) dirtyFrames = Math.max(dirtyFrames, 2);
  }

  function disposeGroup(g: THREE.Group) {
    while (g.children.length) {
      const child = g.children[0];
      g.remove(child);
      child.traverse(obj => {
        if ((obj as THREE.Mesh).isMesh) (obj as THREE.Mesh).geometry?.dispose();
      });
    }
  }

  function frameCurrentTown(center: THREE.Vector3, radius: number, instant = false) {
    lastCenter.copy(center);
    lastRadius = radius;
    const w = Math.max(1, canvas.clientWidth || canvas.parentElement?.clientWidth || 300);
    const h = Math.max(1, canvas.clientHeight || canvas.parentElement?.clientHeight || 250);
    const aspect = Math.max(0.4, w / h);
    const vFov = THREE.MathUtils.degToRad(camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
    const minFov = Math.min(vFov, hFov);
    desiredDist = THREE.MathUtils.clamp((radius * 0.98) / Math.sin(minFov / 2), 8.2, 34);
    desiredTarget.copy(center);
    hasCameraTarget = true;

    if (instant) {
      const dir = camera.position.clone().sub(controls.target).normalize();
      controls.target.copy(desiredTarget);
      camera.position.copy(desiredTarget).addScaledVector(dir, desiredDist);
    }

    const wu = (water.material as THREE.ShaderMaterial).uniforms;
    wu.uCenter.value.set(center.x, center.z);
    wu.uMistNear.value = Math.max(5.5, radius * 1.05);
    wu.uMistFar.value = Math.max(13.5, radius * 2.35);
  }

  function syncBeacons(positions: THREE.Vector3[]) {
    const th = TICKETYBOO_THEMES[currentTheme];
    const intensity = th.windowGlow > 0.2 ? 3.2 : 0;
    while (beaconLights.length > positions.length) scene.remove(beaconLights.pop()!);
    while (beaconLights.length < positions.length) {
      const pl = new THREE.PointLight('#FFD284', intensity, 8, 1.5);
      scene.add(pl);
      beaconLights.push(pl);
    }
    for (let i = 0; i < positions.length; i++) {
      beaconLights[i].position.copy(positions[i]);
      beaconLights[i].intensity = intensity;
    }
  }

  function rebuildTown(blocks: HarbourBlock[], addedBlocks: HarbourBlock[] | null = null, refitInstant = false) {
    currentBlocks = blocks;
    disposeGroup(baseGroup);
    disposeGroup(deltaGroup);

    if (addedBlocks && addedBlocks.length > 0) {
      const addedSet = new Set(addedBlocks.map(b => `${b.cellId}:${b.level}`));
      const existing = blocks.filter(b => !addedSet.has(`${b.cellId}:${b.level}`));
      const builtBase = buildHarbourGeometry(grid, existing, mats);
      const builtDelta = buildHarbourGeometry(grid, addedBlocks, mats);
      baseGroup.add(builtBase.group);
      deltaGroup.add(builtDelta.group);
      deltaGroup.scale.set(1, 0.02, 1);
      deltaAnim = 0;

      const fullBox = new THREE.Box3().setFromObject(baseGroup).union(new THREE.Box3().setFromObject(deltaGroup));
      const sphere = new THREE.Sphere();
      fullBox.getBoundingSphere(sphere);
      life.syncTownsfolk(builtBase.openWalkSpots);
      syncBeacons([...builtBase.lighthouseBeacons, ...builtDelta.lighthouseBeacons]);
      frameCurrentTown(sphere.center, Math.max(4.0, sphere.radius), false);
    } else {
      const built = buildHarbourGeometry(grid, blocks, mats);
      baseGroup.add(built.group);
      deltaGroup.scale.set(1, 1, 1);
      deltaAnim = 1;
      life.syncTownsfolk(built.openWalkSpots);
      syncBeacons(built.lighthouseBeacons);
      frameCurrentTown(built.boundsCenter, built.boundsRadius, refitInstant);
    }
    requestStaticPaint();
  }

  function applyTheme(key: ThemeKey) {
    currentTheme = key;
    const th = TICKETYBOO_THEMES[key];
    skyMat.uniforms.uTop.value.set(th.skyTop);
    skyMat.uniforms.uHorizon.value.set(th.skyHorizon);
    (scene.fog as THREE.Fog).color.set(th.skyHorizon);
    sun.color.set(th.sun);
    sun.intensity = th.sunIntensity;
    hemi.color.set(th.hemiSky);
    hemi.groundColor.set(th.hemiGround);
    hemi.intensity = th.hemiIntensity;
    seaFloorMat.color.set(th.seaFloor);
    (water.material as THREE.ShaderMaterial).uniforms.uWater.value.set(th.water);
    (water.material as THREE.ShaderMaterial).uniforms.uFog.value.set(th.skyHorizon);
    inkPass.uniforms.uInk.value.set(th.ink);
    mats.foam.color.set(th.foam);
    mats.windowLit.emissiveIntensity = th.windowGlow;
    mats.windowLit.color.set(th.windowGlow > 0.2 ? '#FFD78E' : '#465A64');
    bloom.strength = th.windowGlow > 1.0 ? 0.36 : th.windowGlow > 0.2 ? 0.20 : 0;
    bloom.enabled = bloom.strength > 0.01;
    renderer.toneMappingExposure = key === 'light' ? 1.18 : key === 'dusk' ? 1.10 : 1.04;
    for (const pl of beaconLights) pl.intensity = th.windowGlow > 0.2 ? 3.2 : 0;
    requestStaticPaint();
  }

  function resize() {
    const w = Math.max(1, canvas.clientWidth || canvas.parentElement?.clientWidth || 300);
    const h = Math.max(1, canvas.clientHeight || canvas.parentElement?.clientHeight || 250);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(w, h);
    inkPass.uniforms.resolution.value.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    frameCurrentTown(lastCenter, lastRadius, true);
    requestStaticPaint();
  }

  const ro = new ResizeObserver(() => resize());
  ro.observe(canvas.parentElement || canvas);

  let visObs: IntersectionObserver | null = null;
  if (staticMode) {
    visObs = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) requestStaticPaint();
    }, { threshold: 0.01 });
    visObs.observe(canvas);
  }

  resize();
  rebuildTown(currentBlocks, null, true);
  applyTheme(currentTheme);

  let lastRender = 0;
  let lastFrame = 0;
  let userOrbiting = false;
  let rafId = 0;
  controls.addEventListener('start', () => { userOrbiting = true; });
  controls.addEventListener('end', () => { userOrbiting = false; });

  function loop(now: number) {
    if (destroyed) return;
    rafId = requestAnimationFrame(loop);
    if (document.hidden || paused) return;

    if (staticMode) {
      if (dirtyFrames <= 0) return;
      dirtyFrames -= 1;
      (water.material as THREE.ShaderMaterial).uniforms.uTime.value = 1.2;
      controls.update();
      inkPass.uniforms.cameraNear.value = camera.near;
      inkPass.uniforms.cameraFar.value = camera.far;
      composer.render();
      return;
    }

    const activeAnim = isPlaying || deltaAnim < 0.999 || userOrbiting;
    const minInterval = activeAnim ? 15 : 41;
    if (now - lastRender < minInterval) return;
    const dt = Math.min(0.06, (now - (lastFrame || now)) / 1000);
    lastRender = now;
    lastFrame = now;

    const t = now / 1000;
    (water.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
    life.update(t, dt);

    if (deltaAnim < 1) {
      deltaAnim = Math.min(1, deltaAnim + dt * 2.8);
      const ease = 1 - Math.pow(1 - deltaAnim, 3);
      deltaGroup.scale.set(1, 0.02 + 0.98 * ease, 1);
    }

    if (hasCameraTarget && !userOrbiting) {
      const k = 1 - Math.exp(-3.4 * dt);
      controls.target.lerp(desiredTarget, k);
      const offset = camera.position.clone().sub(controls.target);
      const curDist = offset.length();
      if (curDist > 0.01 && Math.abs(curDist - desiredDist) > 0.01) {
        offset.setLength(curDist + (desiredDist - curDist) * k);
        camera.position.copy(controls.target).add(offset);
      }
    }

    controls.update();
    inkPass.uniforms.cameraNear.value = camera.near;
    inkPass.uniforms.cameraFar.value = camera.far;
    composer.render();
  }
  rafId = requestAnimationFrame(loop);

  return {
    loadBlocks(blocks, instant = true) {
      rebuildTown(blocks, null, instant || staticMode);
    },
    applyDelta(added, shipped = false) {
      const merged = [...currentBlocks, ...added];
      rebuildTown(merged, added, false);
      if (shipped) life.triggerDeliverySkiff(side);
    },
    setTheme(theme) {
      applyTheme(theme);
    },
    setSide(nextSide) {
      side = nextSide;
      sun.position.set(side === 'right' ? -16 : 16, 24, 12);
      controls.target.set(0, 1.3, 0);
      camera.position.set(side === 'right' ? -13.5 : 13.5, 9.2, 16.0);
      frameCurrentTown(lastCenter, lastRadius, true);
      requestStaticPaint();
    },
    setPlaying(playing) {
      isPlaying = playing;
    },
    setPaused(p) {
      paused = p;
    },
    renderImmediate(width, height) {
      const w = Math.max(1, Math.round(width));
      const h = Math.max(1, Math.round(height));
      renderer.setSize(w, h, false);
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(w, h);
      inkPass.uniforms.resolution.value.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      frameCurrentTown(lastCenter, lastRadius, true);
      (water.material as THREE.ShaderMaterial).uniforms.uTime.value = 1.2;
      controls.update();
      inkPass.uniforms.cameraNear.value = camera.near;
      inkPass.uniforms.cameraFar.value = camera.far;
      composer.render();
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      visObs?.disconnect();
      controls.dispose();
      disposeGroup(baseGroup);
      disposeGroup(deltaGroup);
      rt.dispose();
      renderer.dispose();
    },
  };
}

let sharedPainterCanvas: HTMLCanvasElement | null = null;
let sharedPainterCtrl: HarbourController | null = null;
let sharedPainterFailedWebGL = false;

/**
 * Renders a crisp 3D harbour snapshot onto a lightweight 2D canvas using a single shared
 * dormant WebGL context (falling back seamlessly to 2D isometric Canvas if WebGL is unavailable).
 */
export function paintHarbourSnapshot(
  target2dCanvas: HTMLCanvasElement,
  opts: {
    side: 'left' | 'right';
    theme: ThemeKey;
    blocks: HarbourBlock[];
    gridSeed?: number;
  },
): void {
  const w = Math.max(240, target2dCanvas.clientWidth || target2dCanvas.parentElement?.clientWidth || 305);
  const h = Math.max(150, target2dCanvas.clientHeight || target2dCanvas.parentElement?.clientHeight || 184);

  if (sharedPainterFailedWebGL) {
    paint2DIsometricHarbour(target2dCanvas, getCachedGrid(opts.gridSeed ?? 1337), opts.blocks, opts.side, opts.theme, w, h);
    return;
  }

  try {
    if (!sharedPainterCanvas || !sharedPainterCtrl) {
      sharedPainterCanvas = document.createElement('canvas');
      const testGl = sharedPainterCanvas.getContext('webgl2') || sharedPainterCanvas.getContext('webgl');
      if (!testGl) {
        sharedPainterFailedWebGL = true;
        paint2DIsometricHarbour(target2dCanvas, getCachedGrid(opts.gridSeed ?? 1337), opts.blocks, opts.side, opts.theme, w, h);
        return;
      }
      sharedPainterCtrl = mountHarbour(sharedPainterCanvas, {
        side: opts.side,
        gridSeed: opts.gridSeed ?? 1337,
        theme: opts.theme,
        staticMode: true,
        initialBlocks: opts.blocks,
      });
      sharedPainterCtrl.setPaused(true);
    }

    sharedPainterCtrl.setSide(opts.side);
    sharedPainterCtrl.setTheme(opts.theme);
    sharedPainterCtrl.loadBlocks(opts.blocks, true);
    sharedPainterCtrl.renderImmediate(w, h);

    target2dCanvas.width = sharedPainterCanvas.width;
    target2dCanvas.height = sharedPainterCanvas.height;
    const ctx = target2dCanvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, target2dCanvas.width, target2dCanvas.height);
      ctx.drawImage(sharedPainterCanvas, 0, 0);
    }
  } catch {
    sharedPainterFailedWebGL = true;
    paint2DIsometricHarbour(target2dCanvas, getCachedGrid(opts.gridSeed ?? 1337), opts.blocks, opts.side, opts.theme, w, h);
  }
}
