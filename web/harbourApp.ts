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
import type { HarbourBlock } from '../sim/types.js';
import { buildHarbourGeometry, HarbourMaterials, WATER_Y } from './geometry.js';
import { HarbourLife } from './life.js';
import { createCobbleTexture, createPlasterTexture, createRoofTileTexture, createSeawallTexture } from './textures.js';

type ThemeKey = keyof typeof TICKETYBOO_THEMES;

const params = new URLSearchParams(location.search);
const side: 'left' | 'right' = params.get('side') === 'right' ? 'right' : 'left';
const gridSeed = Number(params.get('gridSeed') || 1337);
const staticMode = params.get('static') === '1';
const galleryIdx = params.get('galleryIdx');
const standalonePreview = window.parent === window;

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'low-power',
  preserveDrawingBuffer: staticMode,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.12;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog('#F7F5EE', 90, 210);

const camera = new THREE.PerspectiveCamera(32, 1, 0.2, 420);
// Exact mirrored start orientation for left vs. right harbour panes
camera.position.set(side === 'right' ? -13.5 : 13.5, 9.2, 16.0);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = 1.38;
controls.minDistance = 6;
controls.maxDistance = 65;
controls.target.set(0, 1.3, 0);

// Warm Scandinavian daylight + soft shadows
const hemi = new THREE.HemisphereLight('#FFF8EC', '#D2C3AC', 1.95);
scene.add(hemi);

const sun = new THREE.DirectionalLight('#FFF1D6', 3.1);
sun.position.set(side === 'right' ? -16 : 16, 24, 12);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18, near: 2, far: 80 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

// Sky dome melting cleanly into Ticketyboo paper horizon
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  uniforms: {
    uTop: { value: new THREE.Color('#ECE6D8') },
    uHorizon: { value: new THREE.Color('#F7F5EE') },
  },
  vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform vec3 uTop; uniform vec3 uHorizon; varying vec3 vDir;
    void main(){ float h = clamp(vDir.y, 0.0, 1.0); gl_FragColor = vec4(mix(uHorizon, uTop, pow(h, 0.55)), 1.0); }`,
});
scene.add(new THREE.Mesh(new THREE.SphereGeometry(240, 24, 14), skyMat));

// Sea floor + rippled celadon water with 256px low-GPU reflection
const seaFloorMat = new THREE.MeshStandardMaterial({ color: '#7B9892', roughness: 1 });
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
    uWater: { value: new THREE.Color('#A4BAB4') },
    uFog: { value: new THREE.Color('#F7F5EE') },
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
      // Gentle near-harbour watercolour shimmer only (no far-field stripes!)
      float glint = sin(vWp.x * 1.7 + uTime * 0.95) * cos(vWp.z * 1.9 - uTime * 0.8);
      col += uWater * (0.045 * glint * nearShore);
      // Smooth radial Nordic sea-mist dissolving cleanly into the page paper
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

// Post-processing: GTAO soft crease shadows + painterly sepia ink outlines + gentle Dusk/Night bloom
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
      // Warm editorial saturation lift after AgX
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

// Shared procedural Scandinavian materials
const mats: HarbourMaterials = {
  plaster: new THREE.MeshStandardMaterial({ map: createPlasterTexture(), vertexColors: true, roughness: 0.86, metalness: 0.02 }),
  roof: new THREE.MeshStandardMaterial({ map: createRoofTileTexture(), vertexColors: true, roughness: 0.78, metalness: 0.04 }),
  cobble: new THREE.MeshStandardMaterial({ map: createCobbleTexture(), vertexColors: true, roughness: 0.92 }),
  seawall: new THREE.MeshStandardMaterial({ map: createSeawallTexture(), vertexColors: true, roughness: 0.94 }),
  trim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 }),
  windowLit: new THREE.MeshStandardMaterial({
    color: '#465A64',
    emissive: new THREE.Color('#FFCB7A'),
    emissiveIntensity: 0,
    roughness: 0.25,
    metalness: 0.1,
  }),
  foliage: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }),
  foam: new THREE.MeshBasicMaterial({ color: '#FAF7F0', transparent: true, opacity: 0.65, depthWrite: false }),
};

// Build organic grid + harbour container (stable existing town + smooth pop-in delta layer)
const grid = buildOrganicGrid(gridSeed);
const townPivot = new THREE.Group();
const baseGroup = new THREE.Group();
const deltaGroup = new THREE.Group();
townPivot.add(baseGroup, deltaGroup);
scene.add(townPivot);

const beaconLights: THREE.PointLight[] = [];
const life = new HarbourLife();
scene.add(life.group);

let currentBlocks: HarbourBlock[] = createStarterHarbour(grid);
let deltaAnim = 1;
let paused = false;
let isPlaying = false;

// Smooth camera framing targets (prevents jerky snapping during Day 0 -> 30 playback)
const desiredTarget = new THREE.Vector3(0, 1.3, 0);
let desiredDist = 20;
let hasCameraTarget = false;

function disposeGroup(g: THREE.Group) {
  while (g.children.length) {
    const child = g.children[0];
    g.remove(child);
    child.traverse(obj => {
      if ((obj as THREE.Mesh).isMesh) {
        (obj as THREE.Mesh).geometry?.dispose();
      }
    });
  }
}

function frameCurrentTown(center: THREE.Vector3, radius: number, instant = false) {
  const aspect = Math.max(0.4, window.innerWidth / Math.max(1, window.innerHeight));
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
  while (beaconLights.length > positions.length) {
    scene.remove(beaconLights.pop()!);
  }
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
    // Keep existing town rock-steady while ONLY newly shipped blocks ease up smoothly!
    const addedSet = new Set(addedBlocks.map(b => `${b.cellId}:${b.level}`));
    const existing = blocks.filter(b => !addedSet.has(`${b.cellId}:${b.level}`));
    const builtBase = buildHarbourGeometry(grid, existing, mats);
    const builtDelta = buildHarbourGeometry(grid, addedBlocks, mats);
    baseGroup.add(builtBase.group);
    deltaGroup.add(builtDelta.group);
    deltaGroup.scale.set(1, 0.02, 1);
    deltaAnim = 0;

    // Combined bounds for gentle camera tracking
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
}

let currentTheme: ThemeKey = 'light';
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
}

function resize() {
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(w, h);
  inkPass.uniforms.resolution.value.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', () => {
  resize();
  requestStaticPaint();
});
resize();

if (staticMode) {
  const visObs = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) requestStaticPaint();
  }, { threshold: 0.01 });
  visObs.observe(canvas);
}

if (staticMode) {
  controls.enabled = false;
  canvas.style.cursor = 'default';
}

let dirtyFrames = staticMode ? 2 : 0;

function requestStaticPaint() {
  if (staticMode) dirtyFrames = Math.max(dirtyFrames, 2);
}

// Parent page postMessage bridge (day scrubber, smooth delta pop, theme sync, playback FPS, GPU pause)
window.addEventListener('message', e => {
  const d = e.data;
  if (!d || typeof d !== 'object') return;
  if (d.type === 'loadBlocks' && Array.isArray(d.blocks)) {
    rebuildTown(d.blocks, null, !!d.instant || staticMode);
    requestStaticPaint();
  } else if (d.type === 'applyDelta' && Array.isArray(d.added)) {
    const merged = [...currentBlocks, ...d.added];
    rebuildTown(merged, d.added, false);
    if (d.shipped) life.triggerDeliverySkiff(side);
  } else if (d.type === 'setPlaying') {
    isPlaying = !!d.playing;
  } else if (d.type === 'setTheme' && (d.theme === 'light' || d.theme === 'dusk' || d.theme === 'dark')) {
    applyTheme(d.theme);
    requestStaticPaint();
  } else if (d.type === 'setPaused') {
    paused = !!d.paused;
  }
});

// Initial render (+ standalone Day-30 load or static gallery preview load)
rebuildTown(currentBlocks, null, true);
applyTheme((params.get('theme') as ThemeKey) || 'light');
window.parent?.postMessage({ type: 'harbourReady', side, galleryIdx }, '*');

if (galleryIdx !== null) {
  fetch(`/data/gallery.json?t=${Date.now()}`)
    .then(r => r.json())
    .then(data => {
      const run = data?.runs?.[Number(galleryIdx)];
      if (run?.blocks) {
        rebuildTown(run.blocks, null, true);
        requestStaticPaint();
      }
    })
    .catch(() => {});
} else if (standalonePreview) {
  fetch(`/data/harbours.json?t=${Date.now()}`)
    .then(r => r.json())
    .then(data => {
      const vale = side === 'right' ? data.valeB : data.valeA;
      if (vale?.blocks) {
        camera.position.set(side === 'right' ? -13.5 : 13.5, 8.2, 15.8);
        rebuildTown(vale.blocks, null, true);
      }
    })
    .catch(() => {});
}

// Silky 60 FPS while replaying/animating deltas; quiet 24 FPS at idle; 0% GPU sleep in static gallery cards
let lastRender = 0;
let lastFrame = 0;
let userOrbiting = false;
controls.addEventListener('start', () => { userOrbiting = true; });
controls.addEventListener('end', () => { userOrbiting = false; });

function loop(now: number) {
  requestAnimationFrame(loop);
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
  const minInterval = activeAnim ? 15 : 41; // 60 FPS active, 24 FPS chill idle
  if (now - lastRender < minInterval) return;
  const dt = Math.min(0.06, (now - (lastFrame || now)) / 1000);
  lastRender = now;
  lastFrame = now;

  const t = now / 1000;
  (water.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
  life.update(t, dt);

  // Smooth cubic ease-out ONLY on newly shipped blocks (existing town never jolts!)
  if (deltaAnim < 1) {
    deltaAnim = Math.min(1, deltaAnim + dt * 2.8);
    const ease = 1 - Math.pow(1 - deltaAnim, 3);
    deltaGroup.scale.set(1, 0.02 + 0.98 * ease, 1);
  }

  // Smooth exponential camera framing damping during playback (zero snapping!)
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
requestAnimationFrame(loop);
