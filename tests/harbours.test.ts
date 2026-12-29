import { describe, expect, it } from 'vitest';
import {
  applyDirectives,
  blockKey,
  computeMetrics,
  computeValidTargets,
  createInitialMaterials,
  createStarterHarbour,
  indexBlocks,
  replenishMaterials,
} from '../sim/economy.js';
import { bilerpQuad, buildOrganicGrid } from '../sim/organicGrid.js';

describe('Organic Relaxed Quad Grid', () => {
  it('generates deterministic organic 4-corner cells with valid symmetry & adjacency', () => {
    const g1 = buildOrganicGrid(1337);
    const g2 = buildOrganicGrid(1337);
    expect(g1.cells.length).toBeGreaterThan(180);
    expect(g1.cells.length).toBe(g2.cells.length);
    expect(g1.vertices[10]).toEqual(g2.vertices[10]);

    for (const c of g1.cells) {
      expect(c.verts).toHaveLength(4);
      for (const n of c.neighbors) {
        if (n >= 0) {
          expect(g1.cells[n].neighbors).toContain(c.id);
        }
      }
    }
  });

  it('bilerpQuad interpolates smoothly across organic quad corners', () => {
    const p = bilerpQuad([0, 0], [2, 0], [2, 2], [0, 2], 0.5, 0.5);
    expect(p[0]).toBeCloseTo(1);
    expect(p[1]).toBeCloseTo(1);
  });
});

describe('Pivotly Structural Assurance & JankGate', () => {
  it('starts with an identical mirrored harbour and replenishes capacity cleanly', () => {
    const grid = buildOrganicGrid(1337);
    const starter = createStarterHarbour(grid);
    const map = indexBlocks(starter);
    const mat = createInitialMaterials();

    const beforeTimber = mat.timber;
    replenishMaterials(grid, map, mat, true);
    expect(mat.timber).toBeGreaterThan(beforeTimber);
    expect(mat.harmony).toBeGreaterThan(84);
  });

  it('enforces JankGate bounces for disconnected quays, missing foundations, and invalid lighthouses', () => {
    const grid = buildOrganicGrid(1337);
    const map = indexBlocks(createStarterHarbour(grid));
    const mat = createInitialMaterials();
    const cands = computeValidTargets(grid, map);

    const disconnected = grid.cells.find(
      c => !c.isOuterWater && !map.has(blockKey(c.id, 0)) && !cands.quays.includes(c.id),
    )!;

    const out = applyDirectives(
      grid,
      map,
      mat,
      [
        { op: 'place_quay', cellId: disconnected.id },
        { op: 'place_house', cellId: disconnected.id, color: '#F4EFE4' },
        { op: 'place_house', cellId: cands.openPlots[0], color: '#F4EFE4', kind: 'lighthouse' },
      ],
      4,
    );

    expect(out.added).toHaveLength(0);
    expect(out.bounces.map(b => b.code)).toEqual([
      'DISCONNECTED_QUAY',
      'NO_FOUNDATION',
      'LIGHTHOUSE_NEEDS_WATERFRONT',
    ]);
  });

  it('computes accurate metrics after valid quay and workshop placements', () => {
    const grid = buildOrganicGrid(1337);
    const map = indexBlocks(createStarterHarbour(grid));
    const mat = createInitialMaterials();
    const cands = computeValidTargets(grid, map);

    const out = applyDirectives(
      grid,
      map,
      mat,
      [
        { op: 'place_quay', cellId: cands.quays[0] },
        { op: 'place_house', cellId: cands.openPlots[0], color: '#A9C7B1', kind: 'workshop' },
      ],
      3,
    );

    expect(out.bounces).toHaveLength(0);
    expect(out.added).toHaveLength(2);
    const m = computeMetrics(grid, map, mat);
    expect(m.workshopCount).toBeGreaterThanOrEqual(2);
    expect(m.structureCount).toBeGreaterThan(4);
  });

  it('supports coastal green pockets (unbuildable) and 1-cell waterway arched bridges', () => {
    const grid = buildOrganicGrid(1337);
    const map = indexBlocks(createStarterHarbour(grid));
    const mat = createInitialMaterials();
    const cands = computeValidTargets(grid, map);

    expect(cands.greens.length).toBeGreaterThan(0);
    const greenId = cands.greens[0];
    const out1 = applyDirectives(
      grid,
      map,
      mat,
      [
        { op: 'place_green', cellId: greenId },
        // Houses cannot be built over coastal green space
        { op: 'place_house', cellId: greenId, color: '#F4EFE4', kind: 'house' },
      ],
      3,
    );
    expect(out1.added).toHaveLength(1);
    expect(out1.added[0].kind).toBe('green');
    expect(out1.bounces.map(b => b.code)).toEqual(['NO_FOUNDATION']);

    // Recompute targets: any water cell touching >=2 ground tiles is a valid waterway bridge
    const cands2 = computeValidTargets(grid, map);
    const waterBridgeId = cands2.arcades.find(id => !map.has(blockKey(id, 0)));
    expect(waterBridgeId).toBeDefined();

    const out2 = applyDirectives(
      grid,
      map,
      mat,
      [{ op: 'place_arcade', cellId: waterBridgeId!, color: '#F4EFE4' }],
      2,
    );
    expect(out2.bounces).toHaveLength(0);
    expect(out2.added).toHaveLength(1);
    expect(out2.added[0].kind).toBe('arcade');
    expect(out2.added[0].level).toBe(1);

    const m = computeMetrics(grid, map, mat);
    expect(m.greenCount).toBe(1);
    expect(m.bridgeCount).toBe(1);
  });
});
