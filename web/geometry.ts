import * as THREE from 'three';
import { blockKey, indexBlocks, topLevelOf } from '../sim/economy.js';
import { bilerpQuad } from '../sim/organicGrid.js';
import { SWATCH_BY_WALL } from '../sim/palette.js';
import { hashInt } from '../sim/prng.js';
import type { HarbourBlock, OrganicCell, OrganicGrid, Vec2 } from '../sim/types.js';

export const WATER_Y = 0;
export const QUAY_Y = 0.42;
export const FLOOR_H = 1.08;

interface MeshBucket {
  pos: number[];
  norm: number[];
  uv: number[];
  col: number[];
}

function makeBucket(): MeshBucket {
  return { pos: [], norm: [], uv: [], col: [] };
}

const _c = new THREE.Color();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _ab = new THREE.Vector3();
const _ac = new THREE.Vector3();
const _n = new THREE.Vector3();

function pushQuad(
  b: MeshBucket,
  a: [number, number, number],
  bPt: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
  hex: string,
  uvScale = 1,
  shade = 1,
) {
  _c.set(hex).multiplyScalar(shade);
  _vA.set(a[0], a[1], a[2]);
  _vB.set(bPt[0], bPt[1], bPt[2]);
  _vC.set(c[0], c[1], c[2]);
  _ab.subVectors(_vB, _vA);
  _ac.subVectors(_vC, _vA);
  _n.crossVectors(_ab, _ac).normalize();

  const verts = [a, bPt, c, a, c, d];
  const uvs: [number, number][] = [
    [0, 0], [uvScale, 0], [uvScale, uvScale],
    [0, 0], [uvScale, uvScale], [0, uvScale],
  ];
  for (let i = 0; i < 6; i++) {
    b.pos.push(verts[i][0], verts[i][1], verts[i][2]);
    b.norm.push(_n.x, _n.y, _n.z);
    b.uv.push(uvs[i][0], uvs[i][1]);
    b.col.push(_c.r, _c.g, _c.b);
  }
}

function pushTri(
  b: MeshBucket,
  a: [number, number, number],
  bPt: [number, number, number],
  c: [number, number, number],
  hex: string,
  shade = 1,
) {
  _c.set(hex).multiplyScalar(shade);
  _vA.set(a[0], a[1], a[2]);
  _vB.set(bPt[0], bPt[1], bPt[2]);
  _vC.set(c[0], c[1], c[2]);
  _ab.subVectors(_vB, _vA);
  _ac.subVectors(_vC, _vA);
  _n.crossVectors(_ab, _ac).normalize();

  const verts = [a, bPt, c];
  const uvs: [number, number][] = [[0, 0], [1, 0], [0.5, 1]];
  for (let i = 0; i < 3; i++) {
    b.pos.push(verts[i][0], verts[i][1], verts[i][2]);
    b.norm.push(_n.x, _n.y, _n.z);
    b.uv.push(uvs[i][0], uvs[i][1]);
    b.col.push(_c.r, _c.g, _c.b);
  }
}

function pushBox(
  b: MeshBucket,
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  hex: string,
  angleY = 0,
) {
  const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
  const cos = Math.cos(angleY), sin = Math.sin(angleY);
  const pt = (lx: number, ly: number, lz: number): [number, number, number] => [
    cx + lx * cos - lz * sin,
    cy + ly,
    cz + lx * sin + lz * cos,
  ];
  // Top
  pushQuad(b, pt(-hx, hy, hz), pt(hx, hy, hz), pt(hx, hy, -hz), pt(-hx, hy, -hz), hex, 1, 1.04);
  // Front (+z)
  pushQuad(b, pt(-hx, -hy, hz), pt(hx, -hy, hz), pt(hx, hy, hz), pt(-hx, hy, hz), hex, 1, 0.98);
  // Back (-z)
  pushQuad(b, pt(hx, -hy, -hz), pt(-hx, -hy, -hz), pt(-hx, hy, -hz), pt(hx, hy, -hz), hex, 1, 0.90);
  // Right (+x)
  pushQuad(b, pt(hx, -hy, hz), pt(hx, -hy, -hz), pt(hx, hy, -hz), pt(hx, hy, hz), hex, 1, 0.94);
  // Left (-x)
  pushQuad(b, pt(-hx, -hy, -hz), pt(-hx, -hy, hz), pt(-hx, hy, hz), pt(-hx, hy, -hz), hex, 1, 0.92);
}

function bucketToGeo(b: MeshBucket): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
  return g;
}

function cellCorners(grid: OrganicGrid, cell: OrganicCell, inset = 0): [Vec2, Vec2, Vec2, Vec2] {
  const raw = cell.verts.map(vi => grid.vertices[vi]) as [Vec2, Vec2, Vec2, Vec2];
  if (inset === 0) return raw;
  return [
    bilerpQuad(raw[0], raw[1], raw[2], raw[3], inset, inset),
    bilerpQuad(raw[0], raw[1], raw[2], raw[3], 1 - inset, inset),
    bilerpQuad(raw[0], raw[1], raw[2], raw[3], 1 - inset, 1 - inset),
    bilerpQuad(raw[0], raw[1], raw[2], raw[3], inset, 1 - inset),
  ];
}

export interface BuiltHarbour {
  group: THREE.Group;
  openWalkSpots: [number, number, number][];
  waterfrontSpots: [number, number, number][];
  lighthouseBeacons: THREE.Vector3[];
  boundsCenter: THREE.Vector3;
  boundsRadius: number;
}

export interface HarbourMaterials {
  plaster: THREE.MeshStandardMaterial;
  roof: THREE.MeshStandardMaterial;
  cobble: THREE.MeshStandardMaterial;
  seawall: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  windowLit: THREE.MeshStandardMaterial;
  foliage: THREE.MeshStandardMaterial;
  foam: THREE.MeshBasicMaterial;
}

/**
 * Clean-room procedural Scandinavian harbour geometry builder:
 * Deforms curved quays, multi-story townhouses, pitched roofs, cut-out recessed windows,
 * shutters, flower boxes, shop awnings, stone stairs, railings, washing lines, trees & lighthouses
 * directly onto the relaxed irregular quad cells.
 */
export function buildHarbourGeometry(
  grid: OrganicGrid,
  blockList: HarbourBlock[],
  mats: HarbourMaterials,
): BuiltHarbour {
  const map = indexBlocks(blockList);
  const bPlaster = makeBucket();
  const bRoof = makeBucket();
  const bCobble = makeBucket();
  const bSeawall = makeBucket();
  const bTrim = makeBucket();
  const bWin = makeBucket();
  const bFoliage = makeBucket();
  const bFoam = makeBucket();

  const openWalkSpots: [number, number, number][] = [];
  const waterfrontSpots: [number, number, number][] = [];
  const lighthouseBeacons: THREE.Vector3[] = [];
  const waterfrontEdges: [number, number][] = [];

  // 1. Build organic stone quays, seawalls, coping lips, water stairs, iron railings & shoreline foam
  for (const blk of map.values()) {
    if (blk.level !== 0) continue;
    const cell = grid.cells[blk.cellId];
    const [p0, p1, p2, p3] = cellCorners(grid, cell, 0.0);
    const hasTop = topLevelOf(map, cell.id) >= 1;

    // Cobbled deck top (CCW order: p0, p3, p2, p1 for +Y normal)
    pushQuad(
      bCobble,
      [p0[0], QUAY_Y, p0[1]],
      [p3[0], QUAY_Y, p3[1]],
      [p2[0], QUAY_Y, p2[1]],
      [p1[0], QUAY_Y, p1[1]],
      '#E2DACB',
      1.1,
    );

    if (!hasTop) {
      openWalkSpots.push([cell.center[0], QUAY_Y, cell.center[1]]);
    }

    const pts = [p0, p1, p2, p3];
    let touchesWater = false;

    for (let e = 0; e < 4; e++) {
      const nb = cell.neighbors[e];
      const nbHasQuay = nb >= 0 && map.has(blockKey(nb, 0));
      if (nbHasQuay) continue;

      touchesWater = true;
      const viA = cell.verts[e];
      const viB = cell.verts[(e + 1) % 4];
      waterfrontEdges.push([viA, viB]);
      const a = pts[e];
      const bPt = pts[(e + 1) % 4];
      const ex = bPt[0] - a[0];
      const ez = bPt[1] - a[1];
      const elen = Math.hypot(ex, ez) || 1;
      // Outward normal for polygon edge a->b
      const nx = ez / elen;
      const nz = -ex / elen;

      // Pale stone coping lip along top edge (+Y top & outward front face)
      const lip = 0.055;
      pushQuad(
        bTrim,
        [a[0] + nx * lip, QUAY_Y + 0.03, a[1] + nz * lip],
        [a[0] - nx * 0.08, QUAY_Y + 0.03, a[1] - nz * 0.08],
        [bPt[0] - nx * 0.08, QUAY_Y + 0.03, bPt[1] - nz * 0.08],
        [bPt[0] + nx * lip, QUAY_Y + 0.03, bPt[1] + nz * lip],
        '#EFE9DD',
      );
      pushQuad(
        bTrim,
        [bPt[0] + nx * lip, QUAY_Y - 0.065, bPt[1] + nz * lip],
        [a[0] + nx * lip, QUAY_Y - 0.065, a[1] + nz * lip],
        [a[0] + nx * lip, QUAY_Y + 0.03, a[1] + nz * lip],
        [bPt[0] + nx * lip, QUAY_Y + 0.03, bPt[1] + nz * lip],
        '#DDD5C7',
      );

      // Waterfront details on open quay edges: stone stairs down to water OR slender iron railings
      if (!hasTop) {
        const mx = (a[0] + bPt[0]) * 0.5;
        const mz = (a[1] + bPt[1]) * 0.5;
        const ang = Math.atan2(ez, ex);
        const roll = hashInt(cell.id, e, 17);
        if (roll < 0.24 && elen > 1.1) {
          // 3 crisp stone water stairs descending cleanly to the waterline
          for (let s = 0; s < 3; s++) {
            const sy = QUAY_Y - 0.11 * (s + 1);
            const so = 0.16 + s * 0.15;
            pushBox(bSeawall, mx + nx * so, sy, mz + nz * so, Math.min(0.65, elen * 0.48), 0.11, 0.22, '#CEC7BA', ang);
          }
          // Wooden mooring bollard
          pushBox(bTrim, a[0] + ex * 0.22 - nx * 0.16, QUAY_Y + 0.14, a[1] + ez * 0.22 - nz * 0.16, 0.11, 0.24, 0.11, '#5D4538', ang);
        } else {
          // Slender dark iron waterfront railing
          const rx = mx - nx * 0.07;
          const rz = mz - nz * 0.07;
          pushBox(bTrim, rx, QUAY_Y + 0.24, rz, elen * 0.88, 0.035, 0.035, '#424A52', ang);
          for (const f of [0.15, 0.5, 0.85]) {
            const px = a[0] + ex * f - nx * 0.07;
            const pz = a[1] + ez * f - nz * 0.07;
            pushBox(bTrim, px, QUAY_Y + 0.13, pz, 0.035, 0.24, 0.035, '#424A52', ang);
          }
        }
      }
    }

    if (touchesWater && !hasTop) {
      waterfrontSpots.push([cell.center[0], QUAY_Y, cell.center[1]]);
    }

    // Open plaza charm: Nordic trees in stone planters, warm harbour lamps, or Banaclip cargo crates
    if (!hasTop) {
      const r = hashInt(cell.id, 0, 99);
      const [cx, cz] = cell.center;
      if (r < 0.34) {
        // Stone planter + warm Nordic olive/birch tree
        pushBox(bSeawall, cx, QUAY_Y + 0.12, cz, 0.52, 0.22, 0.52, '#CFC8BA', r * 3);
        pushBox(bTrim, cx, QUAY_Y + 0.45, cz, 0.11, 0.55, 0.11, '#6C513D', r * 3);
        // Faceted layered foliage crown
        pushBox(bFoliage, cx, QUAY_Y + 0.92, cz, 0.72, 0.56, 0.72, '#6E9A62', r * 2.1);
        pushBox(bFoliage, cx + 0.12, QUAY_Y + 1.18, cz - 0.08, 0.48, 0.42, 0.48, '#87B073', r * 4.2);
      } else if (r < 0.54) {
        // Warm harbour lamp post (lantern glows at Dusk & Night!)
        pushBox(bTrim, cx + 0.18, QUAY_Y + 0.48, cz + 0.14, 0.06, 0.96, 0.06, '#3C434A');
        pushBox(bWin, cx + 0.18, QUAY_Y + 1.02, cz + 0.14, 0.18, 0.20, 0.18, '#FFE3A8');
        pushBox(bTrim, cx + 0.18, QUAY_Y + 1.14, cz + 0.14, 0.24, 0.05, 0.24, '#3C434A');
      } else if (r < 0.68) {
        // Banaclip wooden cargo crates waiting for the trade skiff
        pushBox(bTrim, cx - 0.15, QUAY_Y + 0.13, cz + 0.1, 0.28, 0.24, 0.24, '#B98C5E', 0.3);
        pushBox(bTrim, cx + 0.14, QUAY_Y + 0.11, cz - 0.08, 0.22, 0.20, 0.22, '#C89B6C', 1.1);
      }
    }
  }

  // 1b. Classic single-tone Nordic ashlar seawall + continuous mitered waterline foam collar
  if (waterfrontEdges.length > 0) {
    const vNx = new Float64Array(grid.vertices.length);
    const vNz = new Float64Array(grid.vertices.length);
    for (const [viA, viB] of waterfrontEdges) {
      const pa = grid.vertices[viA], pb = grid.vertices[viB];
      const ex = pb[0] - pa[0], ez = pb[1] - pa[1];
      const elen = Math.hypot(ex, ez) || 1;
      const nx = ez / elen, nz = -ex / elen;
      vNx[viA] += nx; vNz[viA] += nz;
      vNx[viB] += nx; vNz[viB] += nz;
    }
    for (let i = 0; i < grid.vertices.length; i++) {
      const l = Math.hypot(vNx[i], vNz[i]);
      if (l > 1e-6) { vNx[i] /= l; vNz[i] /= l; }
    }

    for (const [viA, viB] of waterfrontEdges) {
      const pa = grid.vertices[viA], pb = grid.vertices[viB];
      // Clean dressed stone seawall descending from QUAY_Y into the bay
      pushQuad(
        bSeawall,
        [pb[0], -0.95, pb[1]],
        [pa[0], -0.95, pa[1]],
        [pa[0], QUAY_Y, pa[1]],
        [pb[0], QUAY_Y, pb[1]],
        '#C5BEB2',
        1,
      );
      // Continuous, watertight mitered white shoreline foam collar hugging the waterline
      const fOut = 0.22;
      const a1: [number, number] = [pa[0] + vNx[viA] * fOut, pa[1] + vNz[viA] * fOut];
      const b1: [number, number] = [pb[0] + vNx[viB] * fOut, pb[1] + vNz[viB] * fOut];
      pushQuad(
        bFoam,
        [pa[0], WATER_Y + 0.016, pa[1]],
        [pb[0], WATER_Y + 0.016, pb[1]],
        [b1[0], WATER_Y + 0.012, b1[1]],
        [a1[0], WATER_Y + 0.012, a1[1]],
        '#FFFFFF',
      );
    }
  }

  // 2. Build organic curved multi-story townhouses, cut-out recessed windows, awnings, roofs & lighthouses
  for (const blk of map.values()) {
    if (blk.level < 1) continue;
    const cell = grid.cells[blk.cellId];
    const swatch = SWATCH_BY_WALL[blk.color.toLowerCase()] || SWATCH_BY_WALL['#f4efe4'];
    const isTop = !map.has(blockKey(cell.id, blk.level + 1));

    const y0 = QUAY_Y + (blk.level - 1) * FLOOR_H;
    const y1 = y0 + FLOOR_H;
    const [p0, p1, p2, p3] = cellCorners(grid, cell, 0.065);
    const pts = [p0, p1, p2, p3];

    // Stone plinth base on level 1 (outward normal)
    if (blk.level === 1) {
      const [s0, s1, s2, s3] = cellCorners(grid, cell, 0.045);
      const sPts = [s0, s1, s2, s3];
      for (let e = 0; e < 4; e++) {
        const nb = cell.neighbors[e];
        if (nb >= 0 && map.has(blockKey(nb, 1))) continue;
        const a = sPts[e], bPt = sPts[(e + 1) % 4];
        pushQuad(bSeawall, [bPt[0], y0, bPt[1]], [a[0], y0, a[1]], [a[0], y0 + 0.16, a[1]], [bPt[0], y0 + 0.16, bPt[1]], '#C7C0B3');
      }
    }

    // Arcade underside arch (for level-2 sky-bridges spanning open cobbled lanes)
    if (blk.kind === 'arcade') {
      pushQuad(
        bSeawall,
        [p0[0], y0 + 0.04, p0[1]],
        [p1[0], y0 + 0.04, p1[1]],
        [p2[0], y0 + 0.04, p2[1]],
        [p3[0], y0 + 0.04, p3[1]],
        '#B8B0A3',
      );
      // Corner iron support brackets under the bridge
      for (const cp of pts) {
        pushBox(bTrim, cp[0], y0 - 0.18, cp[1], 0.08, 0.36, 0.08, '#424A52');
      }
    }

    // Four organic deformed walls with cut-out recessed windows, shutters, flower boxes & doors
    for (let e = 0; e < 4; e++) {
      const nb = cell.neighbors[e];
      const sameLevelNeighbor = nb >= 0 && map.has(blockKey(nb, blk.level));
      if (sameLevelNeighbor) continue;

      const a = pts[e];
      const bPt = pts[(e + 1) % 4];
      const ex = bPt[0] - a[0];
      const ez = bPt[1] - a[1];
      const elen = Math.hypot(ex, ez) || 1;
      const nx = ez / elen;
      const nz = -ex / elen;
      const ang = Math.atan2(ez, ex);

      // Main curved wall quad (outward normal)
      pushQuad(
        bPlaster,
        [bPt[0], y0, bPt[1]],
        [a[0], y0, a[1]],
        [a[0], y1, a[1]],
        [bPt[0], y1, bPt[1]],
        blk.color,
        1,
      );

      // Crisp subtle cornice band between stacked stories (outward normal)
      pushQuad(
        bTrim,
        [bPt[0] + nx * 0.025, y1 - 0.055, bPt[1] + nz * 0.025],
        [a[0] + nx * 0.025, y1 - 0.055, a[1] + nz * 0.025],
        [a[0] + nx * 0.025, y1, a[1] + nz * 0.025],
        [bPt[0] + nx * 0.025, y1, bPt[1] + nz * 0.025],
        '#FBF8F2',
      );

      const facesOpenQuay = nb >= 0 && map.has(blockKey(nb, 0)) && topLevelOf(map, nb) === 0;
      const mx = (a[0] + bPt[0]) * 0.5;
      const mz = (a[1] + bPt[1]) * 0.5;

      // Ground-floor doorway or Banaclip Workshop striped awning!
      if (blk.level === 1 && facesOpenQuay && hashInt(cell.id, e, 31) < 0.55) {
        // Warm recessed doorway + timber door + doorstep
        pushBox(bTrim, mx + nx * 0.02, y0 + 0.34, mz + nz * 0.02, 0.38, 0.64, 0.08, '#FBF8F2', ang);
        pushBox(bTrim, mx + nx * 0.035, y0 + 0.32, mz + nz * 0.035, 0.28, 0.58, 0.06, swatch.shutter, ang);
        pushBox(bSeawall, mx + nx * 0.14, y0 + 0.04, mz + nz * 0.14, 0.46, 0.08, 0.24, '#DCD5C8', ang);

        if (blk.kind === 'workshop') {
          // Striped terracotta & cream Banaclip Workshop awning!
          pushBox(bRoof, mx + nx * 0.24, y0 + 0.72, mz + nz * 0.24, Math.min(0.92, elen * 0.68), 0.12, 0.42, '#C84B2B', ang);
          pushBox(bTrim, mx + nx * 0.24, y0 + 0.73, mz + nz * 0.24, Math.min(0.42, elen * 0.30), 0.13, 0.43, '#FBF8F2', ang);
        }
      } else if (elen > 0.75) {
        // Recessed glowing Scandinavian windows (1 or 2 depending on facade width)
        const winFrac = elen > 1.55 ? [0.33, 0.67] : [0.5];
        for (const wf of winFrac) {
          const wx = a[0] + ex * wf;
          const wz = a[1] + ez * wf;
          const wy = y0 + FLOOR_H * 0.54;
          // Crisp cream outer casing + windowsill
          pushBox(bTrim, wx + nx * 0.02, wy, wz + nz * 0.02, 0.34, 0.46, 0.07, '#FBF8F2', ang);
          pushBox(bTrim, wx + nx * 0.055, wy - 0.24, wz + nz * 0.055, 0.40, 0.055, 0.11, '#F2ECE0', ang);
          // Warm glowing glass / recessed interior room pane
          pushBox(bWin, wx + nx * 0.032, wy, wz + nz * 0.032, 0.24, 0.36, 0.05, '#FFE0A3', ang);
          // Tiny mullion crossbars
          pushBox(bTrim, wx + nx * 0.058, wy, wz + nz * 0.058, 0.028, 0.36, 0.02, '#FBF8F2', ang);
          pushBox(bTrim, wx + nx * 0.058, wy + 0.02, wz + nz * 0.058, 0.24, 0.028, 0.02, '#FBF8F2', ang);

          // Flanking shutters on selected facades
          if (hashInt(cell.id, blk.level, e, 55) < 0.55) {
            pushBox(bTrim, wx + (ex / elen) * 0.21 + nx * 0.035, wy, wz + (ez / elen) * 0.21 + nz * 0.035, 0.09, 0.42, 0.04, swatch.shutter, ang);
            pushBox(bTrim, wx - (ex / elen) * 0.21 + nx * 0.035, wy, wz - (ez / elen) * 0.21 + nz * 0.035, 0.09, 0.42, 0.04, swatch.shutter, ang);
          }
          // Terracotta flower box with tiny greenery on sunny windows
          if (hashInt(cell.id, blk.level, e, 81) < 0.42) {
            pushBox(bRoof, wx + nx * 0.09, wy - 0.29, wz + nz * 0.09, 0.34, 0.09, 0.12, '#C84B2B', ang);
            pushBox(bFoliage, wx + nx * 0.09, wy - 0.22, wz + nz * 0.09, 0.30, 0.08, 0.10, '#6F9C5D', ang);
          }
        }
      }

      // Charming washing line strung across narrow open lanes between two houses at level >= 2
      if (blk.level === 2 && facesOpenQuay && hashInt(cell.id, e, 144) < 0.22) {
        const acrossId = grid.cells[nb].neighbors.find(
          opp => opp >= 0 && opp !== cell.id && topLevelOf(map, opp) >= 2,
        );
        if (acrossId !== undefined && acrossId > cell.id) {
          const oppCell = grid.cells[acrossId];
          const [ox, oz] = oppCell.center;
          const dx = ox - mx, dz = oz - mz;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.8 && dist < 4.5) {
            const lang = Math.atan2(dz, dx);
            const flags = ['#F4EFE4', '#D46E53', '#E8C27A', '#9CB8C9'];
            for (let k = 1; k <= 4; k++) {
              const u = k / 5;
              const sag = Math.sin(u * Math.PI) * 0.22;
              pushBox(bTrim, mx + dx * u, y0 + 0.72 - sag, mz + dz * u, 0.14, 0.16, 0.03, flags[k % flags.length], lang);
            }
          }
        }
      }
    }

    // 3. Top-story roof OR Glowing Coastal Lighthouse Lantern!
    if (isTop) {
      if (blk.kind === 'lighthouse') {
        // Gallery balcony deck + railings
        const [g0, g1, g2, g3] = cellCorners(grid, cell, 0.01);
        pushQuad(bTrim, [g0[0], y1 + 0.06, g0[1]], [g3[0], y1 + 0.06, g3[1]], [g2[0], y1 + 0.06, g2[1]], [g1[0], y1 + 0.06, g1[1]], '#EFE9DC');
        const [cx, cz] = cell.center;
        // Glowing octagonal-feel lighthouse lantern room + copper dome
        pushBox(bWin, cx, y1 + 0.38, cz, 0.62, 0.56, 0.62, '#FFE8B0');
        pushBox(bTrim, cx, y1 + 0.38, cz, 0.66, 0.06, 0.66, '#3D464F');
        // Conical copper-sage cap (outward & upward normals)
        const capY = y1 + 0.68;
        const apex: [number, number, number] = [cx, capY + 0.56, cz];
        const r = 0.44;
        const cPts: [number, number, number][] = [
          [cx - r, capY, cz - r], [cx + r, capY, cz - r],
          [cx + r, capY, cz + r], [cx - r, capY, cz + r],
        ];
        for (let i = 0; i < 4; i++) {
          pushTri(bRoof, cPts[(i + 1) % 4], cPts[i], apex, '#46615D', 0.96 + (i % 2) * 0.08);
        }
        lighthouseBeacons.push(new THREE.Vector3(cx, y1 + 0.42, cz));
      } else {
        // Organic hipped/pitched Scandinavian tiled roof deformed directly onto the relaxed quad!
        const [r0, r1, r2, r3] = cellCorners(grid, cell, -0.075);
        const roofH = blk.level >= 3 ? 1.02 : 0.76;
        const ridgeA = bilerpQuad(r0, r1, r2, r3, 0.30, 0.5);
        const ridgeB = bilerpQuad(r0, r1, r2, r3, 0.70, 0.5);
        const topA: [number, number, number] = [ridgeA[0], y1 + roofH, ridgeA[1]];
        const topB: [number, number, number] = [ridgeB[0], y1 + roofH, ridgeB[1]];
        const c0: [number, number, number] = [r0[0], y1, r0[1]];
        const c1: [number, number, number] = [r1[0], y1, r1[1]];
        const c2: [number, number, number] = [r2[0], y1, r2[1]];
        const c3: [number, number, number] = [r3[0], y1, r3[1]];

        // Four hipped roof planes (outward & upward normals!) + flat underside eaves soffit
        pushQuad(bRoof, c1, c0, topA, topB, swatch.roof, 1, 1.04);
        pushQuad(bRoof, c3, c2, topB, topA, swatch.roof, 1, 0.94);
        pushTri(bRoof, c2, c1, topB, swatch.roof, 0.98);
        pushTri(bRoof, c0, c3, topA, swatch.roof, 0.96);
        // Eaves underside so overhanging roofs look solid from below
        pushQuad(bTrim, c0, c1, c2, c3, '#DDD5C7', 1, 0.88);

        // Warm little masonry chimney
        if (hashInt(cell.id, blk.level, 19) < 0.62) {
          const ch = bilerpQuad(r0, r1, r2, r3, 0.35, 0.35);
          pushBox(bPlaster, ch[0], y1 + roofH * 0.78, ch[1], 0.22, 0.52, 0.22, '#EAE4D8');
          pushBox(bRoof, ch[0], y1 + roofH * 0.78 + 0.27, ch[1], 0.27, 0.06, 0.27, '#8E3E2E');
        }
      }
    }
  }

  const group = new THREE.Group();
  const addMesh = (bucket: MeshBucket, mat: THREE.Material, cast = true, receive = true) => {
    if (bucket.pos.length === 0) return;
    const m = new THREE.Mesh(bucketToGeo(bucket), mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    group.add(m);
  };

  addMesh(bPlaster, mats.plaster, true, true);
  addMesh(bRoof, mats.roof, true, true);
  addMesh(bCobble, mats.cobble, false, true);
  addMesh(bSeawall, mats.seawall, true, true);
  addMesh(bTrim, mats.trim, true, true);
  addMesh(bWin, mats.windowLit, false, false);
  addMesh(bFoliage, mats.foliage, true, true);
  addMesh(bFoam, mats.foam, false, false);

  // Compute bounding sphere for clean automatic framing
  const box = new THREE.Box3().setFromObject(group);
  const sphere = new THREE.Sphere();
  if (box.isEmpty()) {
    sphere.center.set(0, 1.2, 0);
    sphere.radius = 4.5;
  } else {
    box.getBoundingSphere(sphere);
  }

  return {
    group,
    openWalkSpots,
    waterfrontSpots,
    lighthouseBeacons,
    boundsCenter: sphere.center,
    boundsRadius: Math.max(4.0, sphere.radius),
  };
}
