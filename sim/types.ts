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

export type BlockKind = 'quay' | 'house' | 'workshop' | 'lighthouse' | 'arcade';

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
    | 'LIGHTHOUSE_NEEDS_WATERFRONT';
  detail: string;
}

export interface PipelineTelemetry {
  runId: string;
  worktree: string;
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
