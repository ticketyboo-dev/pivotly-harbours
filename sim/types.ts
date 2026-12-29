export type Vec2 = [number, number];

export interface OrganicCell {
  id: number;
  /** 4 corner vertex indices ordered around centroid */
  verts: [number, number, number, number];
  /** 4 edge-adjacent cell IDs (-1 for outer boundary edge), matching edge (verts[i] -> verts[(i+1)%4]) */
  neighbors: [number, number, number, number];
  center: Vec2;
  radius: number;
  /** True if near the outer sea perimeter (kept clear for boats & calm framing) */
  isOuterWater: boolean;
}

export interface OrganicGrid {
  seed: number;
  vertices: Vec2[];
  cells: OrganicCell[];
  centerCellId: number;
}

export type BlockKind = 'quay' | 'green' | 'house' | 'workshop' | 'lighthouse' | 'arcade';

export interface HarbourBlock {
  cellId: number;
  /** 0 = cobbled stone quay/plaza; 1..6 = stacked stories */
  level: number;
  kind: BlockKind;
  color: string;
}

export interface Materials {
  timber: number;
  stone: number;
  harmony: number;
}

export type Directive =
  | { op: 'place_quay'; cellId: number }
  | { op: 'place_green'; cellId: number }
  | { op: 'place_house'; cellId: number; color: string; kind?: 'house' | 'workshop' | 'lighthouse' }
  | { op: 'place_arcade'; cellId: number; color: string }
  | { op: 'leave_alone' };

export interface LawBounce {
  code:
    | 'INVALID_SCHEMA'
    | 'INVALID_CELL'
    | 'OUTER_WATER'
    | 'DISCONNECTED_QUAY'
    | 'ALREADY_OCCUPIED'
    | 'NO_FOUNDATION'
    | 'HEIGHT_LIMIT'
    | 'INSUFFICIENT_MATERIALS'
    | 'INVALID_ARCADE'
    | 'LIGHTHOUSE_NEEDS_WATERFRONT'
    | 'QUAY_SPRAWL_LIMIT'
    | 'UNBALANCED_SPIRE';
  detail: string;
}

export interface PipelineTelemetry {
  runId: string;
  /** Honest serverless harness contract identifier (replaces synthetic worktree names) */
  gateContract?: string;
  /** OpenRouter generation ID when executed via live API */
  generationId?: string;
  /** Provenance of the USD cost figure */
  /** Per-turn provenance: live API move, held (API unavailable, no move made), capped (spend ceiling), or sim (no key, local simulator) */
  provenance?: 'live' | 'held' | 'capped' | 'sim';
  costSource?: 'openrouter-billed' | 'model-rate' | 'sim-estimate';
  tokensIn: number;
  tokensOut: number;
  usd: number;
  proposed: number;
  accepted: number;
  bounced: number;
  /** True when a JankGate bounce fed a constraint correction back to the foreman */
  tuned: boolean;
  /** Rolling cumulative gate pass rate (0..100) */
  passRate: number;
  ciStatus: 'shipped' | 'tuned' | 'idle';
}

export interface DayMetrics {
  blockCount: number;
  quayCount: number;
  greenCount?: number;
  bridgeCount?: number;
  structureCount: number;
  buildingCount: number;
  workshopCount: number;
  lighthouseCount: number;
  maxHeight: number;
  materials: Materials;
}

export interface DayRecord {
  day: number;
  /** Human-readable sprint turn label (e.g. "Day 0", "Day 1 AM", "Day 7 PM") */
  turnLabel?: string;
  added: HarbourBlock[];
  bounces: LawBounce[];
  usd: number;
  note: string;
  pipeline: PipelineTelemetry;
  metrics: DayMetrics;
}

export interface SupervisorNote {
  turn: number;
  day: number;
  reviewerModel: string;
  verdict: 'balanced' | 'flat_sprawl' | 'monotone' | 'cramped' | 'stalled';
  score: number;
  steer: string;
  usd: number;
  createdAt: string;
}

export interface HarbourTimeline {
  id: 'A' | 'B';
  /** Unique coastal harbour name chosen by the LLM on Day 0 */
  harbourName: string;
  label: string;
  foreman: string;
  model: string;
  style: string;
  budgetCapUsd: number;
  totalUsd: number;
  totalTokens: number;
  totalBounces: number;
  tunedCount: number;
  passRate: number;
  blocks: HarbourBlock[];
  days: DayRecord[];
  /** Quiet daily supervisor reviews (stored in JSON audit trail, kept off live UI until promoted) */
  supervisorNotes?: SupervisorNote[];
  /** Cross-sprint semantic evolution: version counter for this model (v1, v2, v3...) */
  modelVersion?: number;
  /** Previous completed gallery run ID for this same model (for v1 -> v2 lineage arcs) */
  parentRunId?: string;
  /** Sanitized semantic lesson carried forward from the previous sprint of this model */
  carriedSteer?: string;
  /** Final semantic takeaway distilled at sprint close for the next version of this model */
  closingLesson?: string;
}

export interface DripStore {
  meta: {
    gridSeed: number;
    simSeed: number;
    movesPerDay: number;
    mode: 'local-sim' | 'live';
    currentDay: number;
    updatedAt: string;
  };
  starter: HarbourBlock[];
  valeA: HarbourTimeline;
  valeB: HarbourTimeline;
}
