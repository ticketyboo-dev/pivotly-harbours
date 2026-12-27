import { mulberry32 } from './prng.js';
import type { OrganicCell, OrganicGrid, Vec2 } from './types.js';

/**
 * Clean-room organic irregular quad grid generator (Oskar Stalberg public algorithm):
 * 1. Hexagonal equilateral triangle lattice of radius R
 * 2. Deterministic random pairing of adjacent triangles into quads
 * 3. Catmull-Clark style subdivision (quad -> 4 quads, leftover tri -> 3 quads)
 * 4. Iterative Laplacian / quad-square relaxation for organic, curved coastal plots
 */
export function buildOrganicGrid(seed = 1337, rings = 5, spacing = 3.1): OrganicGrid {
  const rnd = mulberry32(seed);
  const rawVerts: Vec2[] = [];
  const coordToIdx = new Map<string, number>();

  const H = spacing * Math.sqrt(3) * 0.5;
  function getHexVert(q: number, r: number): number {
    const key = `${q},${r}`;
    const existing = coordToIdx.get(key);
    if (existing !== undefined) return existing;
    const x = spacing * (q + r * 0.5);
    const z = H * r;
    const idx = rawVerts.length;
    rawVerts.push([x, z]);
    coordToIdx.set(key, idx);
    return idx;
  }

  // Generate all equilateral triangles inside a hex of radius `rings`
  const tris: [number, number, number][] = [];
  const inHex = (q: number, r: number) =>
    Math.abs(q) <= rings && Math.abs(r) <= rings && Math.abs(q + r) <= rings;

  for (let q = -rings; q <= rings; q++) {
    for (let r = -rings; r <= rings; r++) {
      if (!inHex(q, r)) continue;
      // Up-pointing triangle: (q,r), (q+1,r), (q,r+1)
      if (inHex(q + 1, r) && inHex(q, r + 1)) {
        tris.push([getHexVert(q, r), getHexVert(q + 1, r), getHexVert(q, r + 1)]);
      }
      // Down-pointing triangle: (q+1,r), (q+1,r+1), (q,r+1)
      if (inHex(q + 1, r) && inHex(q + 1, r + 1) && inHex(q, r + 1)) {
        tris.push([getHexVert(q + 1, r), getHexVert(q + 1, r + 1), getHexVert(q, r + 1)]);
      }
    }
  }

  // Build triangle edge adjacency for random pairing into quads
  const edgeToTris = new Map<string, number[]>();
  const edgeKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  tris.forEach((t, ti) => {
    for (let i = 0; i < 3; i++) {
      const ek = edgeKey(t[i], t[(i + 1) % 3]);
      const arr = edgeToTris.get(ek) || [];
      arr.push(ti);
      edgeToTris.set(ek, arr);
    }
  });

  // Shuffle triangle order and greedily pair adjacent triangles into quads
  const order = tris.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }

  const used = new Uint8Array(tris.length);
  const polys: number[][] = [];

  for (const ti of order) {
    if (used[ti]) continue;
    const t = tris[ti];
    const neighbors: { nj: number; shared: [number, number] }[] = [];
    for (let i = 0; i < 3; i++) {
      const a = t[i], b = t[(i + 1) % 3];
      const list = edgeToTris.get(edgeKey(a, b)) || [];
      for (const other of list) {
        if (other !== ti && !used[other]) neighbors.push({ nj: other, shared: [a, b] });
      }
    }
    if (neighbors.length > 0 && rnd() < 0.88) {
      const pick = neighbors[Math.floor(rnd() * neighbors.length)];
      used[ti] = 1;
      used[pick.nj] = 1;
      const [sA, sB] = pick.shared;
      const oppA = t.find(v => v !== sA && v !== sB)!;
      const oppB = tris[pick.nj].find(v => v !== sA && v !== sB)!;
      // Order quad vertices cleanly CCW
      polys.push(sortCCW([oppA, sA, oppB, sB], rawVerts));
    } else {
      used[ti] = 1;
      polys.push(sortCCW([...t], rawVerts));
    }
  }

  // Subdivide every polygon (quad -> 4 quads, tri -> 3 quads)
  const vertices: Vec2[] = rawVerts.map(v => [v[0], v[1]]);
  const midpointCache = new Map<string, number>();

  function getMidpoint(a: number, b: number): number {
    const ek = edgeKey(a, b);
    const existing = midpointCache.get(ek);
    if (existing !== undefined) return existing;
    const pa = vertices[a], pb = vertices[b];
    const idx = vertices.length;
    vertices.push([(pa[0] + pb[0]) * 0.5, (pa[1] + pb[1]) * 0.5]);
    midpointCache.set(ek, idx);
    return idx;
  }

  const rawQuads: [number, number, number, number][] = [];
  for (const poly of polys) {
    const n = poly.length;
    let cx = 0, cz = 0;
    for (const vi of poly) { cx += vertices[vi][0]; cz += vertices[vi][1]; }
    const cIdx = vertices.length;
    vertices.push([cx / n, cz / n]);

    for (let i = 0; i < n; i++) {
      const curr = poly[i];
      const next = poly[(i + 1) % n];
      const prev = poly[(i + n - 1) % n];
      const mNext = getMidpoint(curr, next);
      const mPrev = getMidpoint(prev, curr);
      rawQuads.push(sortCCW([curr, mNext, cIdx, mPrev], vertices) as [number, number, number, number]);
    }
  }

  // Identify boundary vertices so relaxation never collapses the outer perimeter
  const edgeUseCount = new Map<string, number>();
  for (const q of rawQuads) {
    for (let i = 0; i < 4; i++) {
      const ek = edgeKey(q[i], q[(i + 1) % 4]);
      edgeUseCount.set(ek, (edgeUseCount.get(ek) || 0) + 1);
    }
  }
  const pinned = new Uint8Array(vertices.length);
  for (const q of rawQuads) {
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4];
      if ((edgeUseCount.get(edgeKey(a, b)) || 0) < 2) {
        pinned[a] = 1;
        pinned[b] = 1;
      }
    }
  }

  // Build vertex -> neighbor vertex list for smooth relaxation
  const vNbrs: Set<number>[] = vertices.map(() => new Set<number>());
  for (const q of rawQuads) {
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4];
      vNbrs[a].add(b);
      vNbrs[b].add(a);
    }
  }

  // 40 iterations of blended Laplacian + quad-square relaxation (organic, plump, curved cells)
  for (let iter = 0; iter < 40; iter++) {
    const nextPos: Vec2[] = vertices.map(v => [v[0], v[1]]);
    const forcesX = new Float64Array(vertices.length);
    const forcesZ = new Float64Array(vertices.length);
    const counts = new Float64Array(vertices.length);

    // Gentle pull toward ideal rotated square per quad
    for (const q of rawQuads) {
      let cx = 0, cz = 0;
      for (const vi of q) { cx += vertices[vi][0]; cz += vertices[vi][1]; }
      cx *= 0.25; cz *= 0.25;

      // Average radial size and reference angle
      let avgR = 0;
      for (const vi of q) avgR += Math.hypot(vertices[vi][0] - cx, vertices[vi][1] - cz);
      avgR *= 0.25;

      let sinSum = 0, cosSum = 0;
      for (let i = 0; i < 4; i++) {
        const ang = Math.atan2(vertices[q[i]][1] - cz, vertices[q[i]][0] - cx) - i * (Math.PI * 0.5);
        sinSum += Math.sin(ang);
        cosSum += Math.cos(ang);
      }
      const baseAng = Math.atan2(sinSum, cosSum);
      for (let i = 0; i < 4; i++) {
        const targetAng = baseAng + i * (Math.PI * 0.5);
        forcesX[q[i]] += cx + Math.cos(targetAng) * avgR;
        forcesZ[q[i]] += cz + Math.sin(targetAng) * avgR;
        counts[q[i]] += 1;
      }
    }

    for (let vi = 0; vi < vertices.length; vi++) {
      if (pinned[vi] || counts[vi] === 0) continue;
      // Blend 65% quad-squaring target + 35% Laplacian neighbor average
      let lx = 0, lz = 0;
      for (const nb of vNbrs[vi]) { lx += vertices[nb][0]; lz += vertices[nb][1]; }
      lx /= vNbrs[vi].size; lz /= vNbrs[vi].size;
      const qx = forcesX[vi] / counts[vi];
      const qz = forcesZ[vi] / counts[vi];
      const tx = qx * 0.65 + lx * 0.35;
      const tz = qz * 0.65 + lz * 0.35;
      nextPos[vi][0] = vertices[vi][0] + (tx - vertices[vi][0]) * 0.42;
      nextPos[vi][1] = vertices[vi][1] + (tz - vertices[vi][1]) * 0.42;
    }
    for (let vi = 0; vi < vertices.length; vi++) vertices[vi] = nextPos[vi];
  }

  // Build cell edge-adjacency map
  const edgeToCells = new Map<string, number[]>();
  rawQuads.forEach((q, cid) => {
    for (let i = 0; i < 4; i++) {
      const ek = edgeKey(q[i], q[(i + 1) % 4]);
      const arr = edgeToCells.get(ek) || [];
      arr.push(cid);
      edgeToCells.set(ek, arr);
    }
  });

  const maxBuildRadius = spacing * (rings - 1.35);
  let centerCellId = 0;
  let bestCenterDist = Infinity;

  const cells: OrganicCell[] = rawQuads.map((q, id) => {
    const ordered = sortCCW([...q], vertices) as [number, number, number, number];
    let cx = 0, cz = 0;
    for (const vi of ordered) { cx += vertices[vi][0]; cz += vertices[vi][1]; }
    cx *= 0.25; cz *= 0.25;

    let avgR = 0;
    for (const vi of ordered) avgR += Math.hypot(vertices[vi][0] - cx, vertices[vi][1] - cz);
    avgR *= 0.25;

    const neighbors: [number, number, number, number] = [-1, -1, -1, -1];
    for (let i = 0; i < 4; i++) {
      const ek = edgeKey(ordered[i], ordered[(i + 1) % 4]);
      const list = edgeToCells.get(ek) || [];
      const other = list.find(c => c !== id);
      neighbors[i] = other !== undefined ? other : -1;
    }

    const dist = Math.hypot(cx, cz);
    if (dist < bestCenterDist) {
      bestCenterDist = dist;
      centerCellId = id;
    }

    return {
      id,
      verts: ordered,
      neighbors,
      center: [cx, cz],
      radius: avgR,
      isOuterWater: dist > maxBuildRadius || neighbors.includes(-1),
    };
  });

  return { seed, vertices, cells, centerCellId };
}

function sortCCW(indices: number[], verts: Vec2[]): number[] {
  let cx = 0, cz = 0;
  for (const vi of indices) { cx += verts[vi][0]; cz += verts[vi][1]; }
  cx /= indices.length; cz /= indices.length;
  return indices.slice().sort((a, b) => {
    const aa = Math.atan2(verts[a][1] - cz, verts[a][0] - cx);
    const ab = Math.atan2(verts[b][1] - cz, verts[b][0] - cx);
    return aa - ab;
  });
}

/** Bilinear interpolation across a 4-corner organic quad cell */
export function bilerpQuad(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  u: number,
  v: number,
): Vec2 {
  const x =
    (1 - u) * (1 - v) * p0[0] +
    u * (1 - v) * p1[0] +
    u * v * p2[0] +
    (1 - u) * v * p3[0];
  const z =
    (1 - u) * (1 - v) * p0[1] +
    u * (1 - v) * p1[1] +
    u * v * p2[1] +
    (1 - u) * v * p3[1];
  return [x, z];
}
