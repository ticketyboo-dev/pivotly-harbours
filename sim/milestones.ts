import type { HarbourBlock } from './types';

export type MilestoneId =
  | 'first_water_bridge'
  | 'first_skybridge'
  | 'first_double_arch'
  | 'first_lighthouse'
  | 'first_clean_sweep';

export interface MilestoneDef {
  id: MilestoneId;
  title: string;
  shortHint: string;
  description: string;
}

export interface HallOfFameClaim {
  id: MilestoneId;
  title: string;
  description: string;
  shortHint: string;
  claimedBy: {
    runId: string;
    harbourName: string;
    modelName: string;
    modelId: string;
    modelVersion: number;
  } | null;
}

export const MILESTONE_DEFS: MilestoneDef[] = [
  {
    id: 'first_water_bridge',
    title: 'First Water Bridge',
    shortHint: 'Water Bridge (place_arcade over a 1-cell water gap between 2+ quays)',
    description: 'Span an inner waterway with an arched bridge (place_arcade at L1 over water).',
  },
  {
    id: 'first_skybridge',
    title: 'First Skybridge',
    shortHint: 'Skybridge (place_arcade at L2-L4 between 2+ flanking towers)',
    description: 'Connect two flanking towers overhead with an arched skybridge at L2 to L4.',
  },
  {
    id: 'first_double_arch',
    title: 'First Double-Decker Arch',
    shortHint: 'Double-Decker Arch (stack 2 place_arcade spans on the same cell)',
    description: 'Stack two arched crossings vertically on the same cell.',
  },
  {
    id: 'first_lighthouse',
    title: 'First Waterfront Lighthouse',
    shortHint: 'Waterfront Lighthouse (place_house kind="lighthouse" at L3+ on waterfront)',
    description: 'Raise a coastal lighthouse at L3+ overlooking open water.',
  },
  {
    id: 'first_clean_sweep',
    title: 'First Zero-Bounce Sprint',
    shortHint: 'Zero-Bounce Sprint (complete sprint at 100% gate pass, 0 bounces, >=30 blocks)',
    description: 'Finish a full sprint with 100% gate pass rate, zero bounces, and 30+ blocks.',
  },
];

export interface MilestoneCandidateRun {
  id: string;
  harbourName: string;
  modelName: string;
  modelId: string;
  modelVersion?: number;
  passRate: number;
  totalBounces: number;
  blocks: HarbourBlock[];
  turnsCompleted?: number;
}

/** Deterministically detects which Hall of Fame milestones a harbour satisfies from its real blocks & telemetry */
export function detectRunMilestones(run: MilestoneCandidateRun): Set<MilestoneId> {
  const earned = new Set<MilestoneId>();
  const groundCells = new Set<number>();
  const arcadesPerCell = new Map<number, number>();

  for (const b of run.blocks || []) {
    if (b.level === 0) groundCells.add(b.cellId);
  }

  for (const b of run.blocks || []) {
    if (b.kind === 'arcade') {
      const prev = arcadesPerCell.get(b.cellId) || 0;
      arcadesPerCell.set(b.cellId, prev + 1);
      if (b.level === 1 && !groundCells.has(b.cellId)) {
        earned.add('first_water_bridge');
      }
      if (b.level >= 2) {
        earned.add('first_skybridge');
      }
    }
    if (b.kind === 'lighthouse' && b.level >= 3) {
      earned.add('first_lighthouse');
    }
  }

  for (const count of arcadesPerCell.values()) {
    if (count >= 2) {
      earned.add('first_double_arch');
      break;
    }
  }

  const turns = run.turnsCompleted ?? 12;
  if (turns >= 12 && run.passRate === 100 && run.totalBounces === 0 && (run.blocks?.length || 0) >= 30) {
    earned.add('first_clean_sweep');
  }

  return earned;
}

/**
 * Computes the chronological Hall of Fame across archived runs.
 * Note: gallery.json stores newest runs first, so we scan oldest -> newest so the true FIRST model wins!
 */
export function computeHallOfFame(runsNewestFirst: MilestoneCandidateRun[]): HallOfFameClaim[] {
  const oldestFirst = [...runsNewestFirst].reverse();
  const winners = new Map<MilestoneId, HallOfFameClaim['claimedBy']>();

  for (const run of oldestFirst) {
    const earned = detectRunMilestones(run);
    for (const id of earned) {
      if (!winners.has(id)) {
        winners.set(id, {
          runId: run.id,
          harbourName: run.harbourName,
          modelName: run.modelName,
          modelId: run.modelId,
          modelVersion: run.modelVersion || 1,
        });
      }
    }
  }

  return MILESTONE_DEFS.map(def => ({
    id: def.id,
    title: def.title,
    description: def.description,
    shortHint: def.shortHint,
    claimedBy: winners.get(def.id) || null,
  }));
}

/** Builds a compact, high-salience prompt line listing currently unclaimed Hall of Fame firsts */
export function buildHallOfFamePromptHint(claims: HallOfFameClaim[]): string {
  const unclaimed = claims.filter(c => !c.claimedBy);
  if (!unclaimed.length) return '';
  return `Hall of Fame (first model to complete each verified architectural primitive earns a permanent ★ record): Unclaimed -> ${unclaimed.map(c => c.shortHint).join('; ')}.`;
}
