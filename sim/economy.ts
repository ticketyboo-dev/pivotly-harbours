import type {
  BlockKind,
  DayMetrics,
  Directive,
  HarbourBlock,
  LawBounce,
  Materials,
  OrganicGrid,
} from './types.js';
import { VALID_WALL_COLORS } from './palette.js';

export const MAX_STORY = 6;
/** Anti-gaming cap: cannot pave more empty sea quays once 5+ open quay plots are unbuilt */
export const MAX_OPEN_QUAYS = 5;

export const COSTS = {
  quay:       { timber: 2, stone: 3 },
  house:      { timber: 3, stone: 2 },
  workshop:   { timber: 4, stone: 3 },
  lighthouse: { timber: 4, stone: 7 },
  arcade:     { timber: 3, stone: 3 },
} as const;

export function blockKey(cellId: number, level: number): string {
  return `${cellId}:${level}`;
}

export function indexBlocks(list: HarbourBlock[]): Map<string, HarbourBlock> {
  const map = new Map<string, HarbourBlock>();
  for (const b of list) map.set(blockKey(b.cellId, b.level), { ...b });
  return map;
}

export function topLevelOf(map: Map<string, HarbourBlock>, cellId: number): number {
  let top = -1;
  for (let y = 0; y <= MAX_STORY; y++) {
    if (map.has(blockKey(cellId, y))) top = y;
  }
  return top;
}

export function createInitialMaterials(): Materials {
  return {
    timber: 500,
    stone: 500,
    harmony: 84,
  };
}

/**
 * Identical mirrored Day-0 starter harbour:
 * a cozy 5-cell organic stone quay with 3 Scandinavian starter houses.
 */
export function createStarterHarbour(grid: OrganicGrid): HarbourBlock[] {
  const c0 = grid.cells[grid.centerCellId];
  const nList = c0.neighbors.filter(n => n >= 0 && !grid.cells[n].isOuterWater);
  const quayIds = [c0.id, ...nList.slice(0, 4)];
  const out: HarbourBlock[] = [];

  for (const id of quayIds) {
    out.push({ cellId: id, level: 0, kind: 'quay', color: '#DCD4C6' });
  }
  out.push({ cellId: c0.id, level: 1, kind: 'house', color: '#F4EFE4' });
  out.push({ cellId: c0.id, level: 2, kind: 'house', color: '#F4EFE4' });
  if (nList[0] !== undefined) {
    out.push({ cellId: nList[0], level: 1, kind: 'workshop', color: '#D46E53' });
  }
  if (nList[2] !== undefined) {
    out.push({ cellId: nList[2], level: 1, kind: 'house', color: '#E8C27A' });
  }
  return out;
}

export function computeMetrics(
  grid: OrganicGrid,
  map: Map<string, HarbourBlock>,
  materials: Materials,
): DayMetrics {
  let quayCount = 0;
  let workshopCount = 0;
  let lighthouseCount = 0;
  let maxHeight = 0;
  const occupiedCells = new Set<number>();

  for (const b of map.values()) {
    if (b.level === 0) quayCount++;
    else {
      occupiedCells.add(b.cellId);
      if (b.kind === 'workshop' && b.level === 1) workshopCount++;
      if (b.kind === 'lighthouse') lighthouseCount++;
      if (b.level > maxHeight) maxHeight = b.level;
    }
  }
  const structureCount = map.size - quayCount;
  void grid;

  return {
    blockCount: map.size,
    quayCount,
    structureCount,
    buildingCount: occupiedCells.size,
    workshopCount,
    lighthouseCount,
    maxHeight,
    materials: { ...materials },
  };
}

/**
 * Calm daily structural pacing (keeps growth steady and rewards open waterfront plazas).
 */
export function replenishMaterials(
  grid: OrganicGrid,
  map: Map<string, HarbourBlock>,
  materials: Materials,
  choseRestraint: boolean,
): void {
  const m = computeMetrics(grid, map, materials);
  let openPlazas = 0;
  let openWaterfront = 0;

  for (const b of map.values()) {
    if (b.level !== 0) continue;
    if (topLevelOf(map, b.cellId) === 0) {
      openPlazas++;
      const cell = grid.cells[b.cellId];
      if (cell.neighbors.some(n => n < 0 || !map.has(blockKey(n, 0)))) {
        openWaterfront++;
      }
    }
  }

  materials.timber = Math.min(999, materials.timber + 60 + Math.min(15, openWaterfront * 2));
  materials.stone = Math.min(999, materials.stone + 60 + Math.min(15, Math.floor(m.quayCount)));

  const openRatio = m.quayCount > 0 ? openPlazas / m.quayCount : 0.4;
  let hDelta = openRatio >= 0.25 ? 1 : -1;
  if (choseRestraint) hDelta += 3;
  if (m.lighthouseCount > 0) hDelta += 1;
  materials.harmony = Math.max(45, Math.min(100, materials.harmony + hDelta));
}

/**
 * Deterministic JankGate / Structural Assurance Engine:
 * Every patch proposed by a foreman runs in an isolated worktree through these invariant checks
 * before merge — rejecting invalid schemas, disconnected quays, unsupported stories, or bad lighthouses.
 */
export function applyDirectives(
  grid: OrganicGrid,
  map: Map<string, HarbourBlock>,
  materials: Materials,
  directives: Directive[],
  maxMoves: number,
): {
  added: HarbourBlock[];
  bounces: LawBounce[];
  choseRestraint: boolean;
} {
  const added: HarbourBlock[] = [];
  const bounces: LawBounce[] = [];
  let choseRestraint = false;

  const list = directives.slice(0, maxMoves);
  for (const d of list) {
    if (!d || typeof d !== 'object' || !('op' in d)) {
      bounces.push({ code: 'INVALID_SCHEMA', detail: 'Malformed directive payload' });
      continue;
    }

    if (d.op === 'leave_alone') {
      choseRestraint = true;
      continue;
    }

    const cellId = Number(d.cellId);
    const cell = Number.isInteger(cellId) ? grid.cells[cellId] : undefined;
    if (!cell) {
      bounces.push({ code: 'INVALID_CELL', detail: `cellId=${String(d.cellId)}` });
      continue;
    }
    if (cell.isOuterWater) {
      bounces.push({ code: 'OUTER_WATER', detail: `cell ${cellId} reserved for harbour bay` });
      continue;
    }

    if (d.op === 'place_quay') {
      if (map.has(blockKey(cellId, 0))) {
        bounces.push({ code: 'ALREADY_OCCUPIED', detail: `quay exists at cell ${cellId}` });
        continue;
      }
      if (!cell.neighbors.some(n => n >= 0 && map.has(blockKey(n, 0)))) {
        bounces.push({ code: 'DISCONNECTED_QUAY', detail: `cell ${cellId} not adjacent to existing quay` });
        continue;
      }
      let openQuays = 0;
      for (const b of map.values()) {
        if (b.level === 0 && topLevelOf(map, b.cellId) === 0) openQuays++;
      }
      if (openQuays >= MAX_OPEN_QUAYS) {
        bounces.push({ code: 'QUAY_SPRAWL_LIMIT', detail: `${openQuays} open quays unbuilt; develop waterfront before paving more` });
        continue;
      }
      const c = COSTS.quay;
      if (materials.timber < c.timber || materials.stone < c.stone) {
        bounces.push({ code: 'INSUFFICIENT_MATERIALS', detail: `quay needs ${c.timber}T/${c.stone}S` });
        continue;
      }
      materials.timber -= c.timber;
      materials.stone -= c.stone;
      const blk: HarbourBlock = { cellId, level: 0, kind: 'quay', color: '#DCD4C6' };
      map.set(blockKey(cellId, 0), blk);
      added.push(blk);
    } else if (d.op === 'place_house') {
      if (!map.has(blockKey(cellId, 0))) {
        bounces.push({ code: 'NO_FOUNDATION', detail: `no quay foundation at cell ${cellId}` });
        continue;
      }
      const curTop = topLevelOf(map, cellId);
      const nextLevel = curTop + 1;
      if (nextLevel > MAX_STORY) {
        bounces.push({ code: 'HEIGHT_LIMIT', detail: `cell ${cellId} at max height L${MAX_STORY}` });
        continue;
      }
      if (nextLevel >= 4) {
        const adjQuays = cell.neighbors.filter(n => n >= 0 && map.has(blockKey(n, 0))).length;
        if (adjQuays < 3) {
          bounces.push({ code: 'UNBALANCED_SPIRE', detail: `L${nextLevel} spire at cell ${cellId} requires >=3 adjacent quays` });
          continue;
        }
      }
      const kind: BlockKind = d.kind === 'lighthouse'
        ? 'lighthouse'
        : (d.kind === 'workshop' && nextLevel === 1 ? 'workshop' : 'house');

      if (kind === 'lighthouse') {
        const isWaterfront = cell.neighbors.some(n => n < 0 || !map.has(blockKey(n, 0)));
        if (!isWaterfront || nextLevel < 3) {
          bounces.push({ code: 'LIGHTHOUSE_NEEDS_WATERFRONT', detail: `lighthouse requires waterfront & L>=3 (got L${nextLevel})` });
          continue;
        }
      }

      const cost = kind === 'lighthouse' ? COSTS.lighthouse : kind === 'workshop' ? COSTS.workshop : COSTS.house;
      if (materials.timber < cost.timber || materials.stone < cost.stone) {
        bounces.push({ code: 'INSUFFICIENT_MATERIALS', detail: `${kind} needs ${cost.timber}T/${cost.stone}S` });
        continue;
      }
      const rawColor = (d.color || '#F4EFE4').toLowerCase();
      const baseColor = curTop >= 1
        ? map.get(blockKey(cellId, curTop))!.color
        : (VALID_WALL_COLORS.has(rawColor) ? d.color : '#F4EFE4');

      materials.timber -= cost.timber;
      materials.stone -= cost.stone;
      const blk: HarbourBlock = { cellId, level: nextLevel, kind, color: baseColor };
      map.set(blockKey(cellId, nextLevel), blk);
      added.push(blk);
    } else if (d.op === 'place_arcade') {
      if (!map.has(blockKey(cellId, 0)) || map.has(blockKey(cellId, 1)) || map.has(blockKey(cellId, 2))) {
        bounces.push({ code: 'INVALID_ARCADE', detail: `cell ${cellId} must be open lane at L0` });
        continue;
      }
      const tallNeighbors = cell.neighbors.filter(n => n >= 0 && topLevelOf(map, n) >= 2);
      if (tallNeighbors.length < 2) {
        bounces.push({ code: 'INVALID_ARCADE', detail: `arcade at ${cellId} needs 2 tall flanking houses` });
        continue;
      }
      const cost = COSTS.arcade;
      if (materials.timber < cost.timber || materials.stone < cost.stone) {
        bounces.push({ code: 'INSUFFICIENT_MATERIALS', detail: `arcade needs ${cost.timber}T/${cost.stone}S` });
        continue;
      }
      const rawColor = (d.color || '#F4EFE4').toLowerCase();
      const color = VALID_WALL_COLORS.has(rawColor) ? d.color : '#F4EFE4';
      materials.timber -= cost.timber;
      materials.stone -= cost.stone;
      const blk: HarbourBlock = { cellId, level: 2, kind: 'arcade', color };
      map.set(blockKey(cellId, 2), blk);
      added.push(blk);
    }
  }

  return { added, bounces, choseRestraint };
}

export function computeValidTargets(grid: OrganicGrid, map: Map<string, HarbourBlock>) {
  const quays = new Set<number>();
  const openPlots: number[] = [];
  const stackable: number[] = [];
  const lighthouses: number[] = [];
  const arcades: number[] = [];

  for (const b of map.values()) {
    if (b.level !== 0) continue;
    const cell = grid.cells[b.cellId];
    const top = topLevelOf(map, b.cellId);
    const isWaterfront = cell.neighbors.some(n => n < 0 || !map.has(blockKey(n, 0)));

    if (top === 0) {
      openPlots.push(b.cellId);
      const tallNeighbors = cell.neighbors.filter(n => n >= 0 && topLevelOf(map, n) >= 2);
      if (tallNeighbors.length >= 2) arcades.push(b.cellId);
    } else if (top < MAX_STORY) {
      stackable.push(b.cellId);
      if (isWaterfront && top >= 2 && top < MAX_STORY) lighthouses.push(b.cellId);
    }

    for (const n of cell.neighbors) {
      if (n < 0) continue;
      const nc = grid.cells[n];
      if (!nc.isOuterWater && !map.has(blockKey(n, 0))) quays.add(n);
    }
  }

  return {
    quays: openPlots.length >= MAX_OPEN_QUAYS ? [] : [...quays],
    openPlots,
    stackable,
    lighthouses,
    arcades,
  };
}
