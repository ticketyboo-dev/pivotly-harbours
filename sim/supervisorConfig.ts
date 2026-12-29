import type { DayMetrics } from './types.js';

/**
 * Human-editable semantic steering & pacing config.
 * Edit this file to nudge harbour aesthetics without touching runner plumbing.
 */

/** Maximum unbuilt open stone quays allowed at once (high enough for coves, finger quays & plazas). */
export const OPEN_QUAY_SOFT_CAP = 9;

/** Soft cap on wooded/green coastal tiles per harbour so parks frame buildings without replacing them. */
export const MAX_GREEN_TILES = 7;

export const PHASE_BRIEFS = {
  day1:
    'Phase 1 (Day 1 — Harbour Geometry): shape interesting curved quays, finger piers, or a sheltered inner waterway/cove—not a solid square blob. Mix in 1-2 coastal green/tree pockets, a workshop, and starter cottages.',
  day2:
    'Phase 2 (Day 2 — Character & Crossings): leave breathable open waterfront quays (for cafés and market life), span inner waterways or lanes with arched bridges (place_arcade), add varied coastal tones, and step townhouses up to L2-L4.',
  day3:
    'Phase 3 (Day 3 — Skyline & Balance): crown a waterfront headland with a lighthouse (L3+ waterfront), anchor an inner focal spire (L4-L6 with >=3 adjacent ground tiles), and refine green pockets and open waterfront framing.',
} as const;

export const SUPERVISOR_RUBRIC = [
  'Evaluate architectural quality from a human harbour-town perspective:',
  '- Reward interesting coastal geometry: curved quays, finger piers, sheltered coves/inner waterways, arched bridges, open waterfront plazas, and green tree pockets.',
  '- Discourage dense roof-heavy blobs ("chokka blocks" with zero open quays or green space), monotone single-colour walls, or completely empty unbuilt stone sprawl.',
  '- Influence, do not micromanage: give one concise architectural nudge for the next 24h.',
].join('\n');

export function distillFallbackLesson(metrics: DayMetrics, passRate: number): string {
  const openPlots = Math.max(0, metrics.quayCount - metrics.buildingCount);
  if (openPlots > 7) {
    return 'Develop stepped cottages along your quays while keeping 3-5 open waterfront spaces for harbour life.';
  }
  if (openPlots <= 1 && (metrics.greenCount ?? 0) === 0) {
    return 'Leave open waterfront quays and add 1-2 coastal green/tree pockets so the harbour breathes instead of packing into a dense block.';
  }
  if (metrics.lighthouseCount === 0) {
    return 'Reserve a waterfront headland for an L3+ coastal lighthouse to anchor the skyline.';
  }
  return `Keep varied coastal geometry (${metrics.blockCount} blk, H${metrics.maxHeight}, ${passRate}% gate pass) with open quays, green pockets, and stepped silhouettes.`;
}
