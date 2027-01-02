import {
  applyDirectives,
  computeMetrics,
  computeValidTargets,
  createInitialMaterials,
  createStarterHarbour,
  indexBlocks,
  replenishMaterials,
  topLevelOf,
} from '../sim/economy.js';
import { buildOrganicGrid } from '../sim/organicGrid.js';
import {
  buildHallOfFamePromptHint,
  computeHallOfFame,
  type HallOfFameClaim,
} from '../sim/milestones.js';
import { SCANDI_PALETTE } from '../sim/palette.js';
import {
  OPEN_QUAY_SOFT_CAP,
  PHASE_BRIEFS,
  SUPERVISOR_RUBRIC,
  distillFallbackLesson,
} from '../sim/supervisorConfig.js';
import { mulberry32 } from '../sim/prng.js';
import type {
  DayMetrics,
  DayRecord,
  Directive,
  DripStore,
  HarbourBlock,
  HarbourTimeline,
  Materials,
  OrganicGrid,
  SupervisorNote,
} from '../sim/types.js';

export const GRID_SEED = 1337;
export const SPRINT_DAYS = 3;
export const RUNS_PER_DAY = 6; // Every 4 hours: 00:00, 04:00, 08:00, 12:00, 16:00, 20:00 UTC
export const MAX_TURNS = SPRINT_DAYS * RUNS_PER_DAY; // 18 runs = 3.0 days
export const MOVES_PER_TURN = 6;
export const BUDGET_CAP_USD = 0.02;
export const MAX_GALLERY_RUNS = 72; // ~3 months of 3-day sprints (2 harbours per sprint)
export const LLM_TIMEOUT_MS = 20_000;
export const MAX_RESPONSE_BYTES = 32_768;

export const SUPERVISOR_PROFILE: RosterModel = {
  slug: 'supervisor-gemini-38',
  modelName: 'Gemini 3.8 Flash (Supervisor)',
  modelId: 'google/gemini-3.8-flash',
  providerLabel: 'Supervisor · Daily Semantic Review',
  style: 'sanctuary',
  palette: ['#F4EFE4'],
  inPerM: 0.83,
  outPerM: 4.13,
  briefNote: 'Daily read-only semantic reviewer inside AWS bubble.',
};

const ALLOWED_HEXES = new Set(SCANDI_PALETTE.map(s => s.wall.toUpperCase()));

const ANGLO_PREFIX = [
  'Alder', 'Bram', 'Salt', 'Wren', 'Whit', 'Lark', 'Oak', 'Tide', 'Ash', 'Chalk',
  'Sedge', 'Brine', 'Moor', 'Red', 'Pen', 'Gale', 'Thorn', 'Cove', 'Fen', 'Hart',
];
const ANGLO_SUFFIX = [
  'wick', 'port', 'combe', 'haven', 'mouth', 'bay', 'quay', 'well', 'cliff', 'shore',
];

export interface RosterModel {
  slug: string;
  modelName: string;
  /** Exact OpenRouter model slug */
  modelId: string;
  providerLabel: string;
  style: 'sanctuary' | 'spires' | 'courtyard' | 'headland';
  palette: string[];
  inPerM: number;
  outPerM: number;
  briefNote: string;
}

export const DEFAULT_ROSTER: RosterModel[] = [
  {
    slug: 'gemini-flash',
    modelName: 'Gemini Flash',
    modelId: 'google/gemini-3.5-flash-lite',
    providerLabel: 'Google via OpenRouter · Live 3d Sprint',
    style: 'sanctuary',
    palette: ['#F4EFE4', '#EAD6B7', '#E8C27A', '#A9C7B1', '#D46E53'],
    inPerM: 0.30,
    outPerM: 2.50,
    briefNote: '3-day governed harbour build under Pivotly JankGate controls.',
  },
  {
    slug: 'gpt-oss-120b',
    modelName: 'gpt-oss-120b',
    modelId: 'openai/gpt-oss-120b',
    providerLabel: 'Open Weights via OpenRouter · Live 3d Sprint',
    style: 'spires',
    palette: ['#D46E53', '#E8C27A', '#F4EFE4', '#9CB8C9', '#DFA096'],
    inPerM: 0.09,
    outPerM: 0.36,
    briefNote: '3-day governed harbour build under Pivotly JankGate controls.',
  },
  {
    slug: 'qwen3-coder',
    modelName: 'Qwen3-Coder',
    modelId: 'qwen/qwen3-coder-next',
    providerLabel: 'Open Weights via OpenRouter · Live 3d Sprint',
    style: 'courtyard',
    palette: ['#EAD6B7', '#A9C7B1', '#9CB8C9', '#F4EFE4', '#E8C27A'],
    inPerM: 0.12,
    outPerM: 0.80,
    briefNote: '3-day governed harbour build under Pivotly JankGate controls.',
  },
  {
    slug: 'claude-haiku',
    modelName: 'Claude Haiku 5.5',
    modelId: 'anthropic/claude-haiku-5.5',
    providerLabel: 'Anthropic via OpenRouter · Live 3d Sprint',
    style: 'headland',
    palette: ['#F4EFE4', '#D46E53', '#9CB8C9', '#E8C27A', '#A9C7B1'],
    inPerM: 0.10,
    outPerM: 0.50,
    briefNote: '3-day governed harbour build under Pivotly JankGate controls.',
  },
];

export interface RunnerSecrets {
  openrouterApiKey?: string;
}

export interface ExtendedDripStore extends DripStore {
  meta: DripStore['meta'] & {
    sprintIndex?: number;
    sprintId?: string;
    sprintDays?: number;
    runsPerDay?: number;
    maxTurns?: number;
    heldTurns?: number;
  };
  valeA: HarbourTimeline & { modelName?: string; providerLabel?: string };
  valeB: HarbourTimeline & { modelName?: string; providerLabel?: string };
}

export interface ModelSemanticBrief {
  modelId: string;
  modelName: string;
  version: number;
  lastRunId: string;
  lastHarbourName: string;
  lesson: string;
  updatedAt: string;
}

export interface GalleryRunEntry {
  id: string;
  harbourName: string;
  modelName: string;
  modelId: string;
  modelVersion?: number;
  parentRunId?: string;
  carriedSteer?: string;
  closingLesson?: string;
  providerLabel: string;
  side: 'left' | 'right';
  mode: 'live-api' | 'local-sim';
  briefNote: string;
  jobParams: {
    days: number;
    runsPerDay: number;
    totalRuns: number;
    maxOpsPerRun: number;
    budgetCapUsd: number;
    seed: number;
  };
  budgetCapUsd: number;
  totalUsd: number;
  totalTokens: number;
  totalBounces: number;
  tunedCount: number;
  passRate: number;
  finalMetrics: DayMetrics;
  /** Turns where the live API was unavailable and no move was made (never simulated) */
  heldTurns?: number;
  supervisorNotes?: SupervisorNote[];
  blocks: HarbourBlock[];
  days: DayRecord[];
}

export interface GalleryStore {
  generatedAt: string;
  gridSeed: number;
  starter: HarbourBlock[];
  jobParams: {
    days: number;
    runsPerDay: number;
    totalRuns: number;
    maxOpsPerRun: number;
    budgetCapUsd: number;
  };
  /** Latest distilled semantic brief per modelId, fed into that model's next sprint */
  modelBriefs?: Record<string, ModelSemanticBrief>;
  /** Deterministically verified chronological architectural firsts across runs */
  hallOfFame?: HallOfFameClaim[];
  runs: GalleryRunEntry[];
}

export function normalizeOpenRouterKey(raw?: string): string {
  if (!raw) return '';
  const extracted = raw.match(/sk-or-[A-Za-z0-9_-]+/);
  if (extracted) return extracted[0];
  return raw
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9_-]+$/g, '')
    .replace(/^Bearer\s+/i, '')
    .trim();
}

export function formatTurnLabel(turn: number, runsPerDay = RUNS_PER_DAY): string {
  if (turn <= 0) return 'Day 0';
  const dayNum = Math.ceil(turn / runsPerDay);
  const slot = ((turn - 1) % runsPerDay) + 1;
  return `Day ${dayNum} · R${slot}`;
}

export function sanitizeDiag(raw: unknown): string {
  return String(raw ?? 'unknown')
    .replace(/[^A-Za-z0-9 _:.,()\/-]/g, '')
    .trim()
    .slice(0, 80) || 'unknown';
}

export function sanitizeSupervisorSteer(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[<>{}`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
}

export function sanitizeHarbourName(raw: unknown, fallback: string): string {
  const clean = String(raw ?? '')
    .replace(/[^a-zA-Z\s-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 22);
  return /^[A-Za-z][A-Za-z -]{2,21}$/.test(clean) ? clean : fallback;
}

export function generateFallbackNames(seed: number, avoidNames: Set<string> = new Set()): [string, string] {
  const rnd = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const pick = () => {
    const p = ANGLO_PREFIX[Math.floor(rnd() * ANGLO_PREFIX.length)];
    const s = ANGLO_SUFFIX[Math.floor(rnd() * ANGLO_SUFFIX.length)];
    return `${p}${s}`;
  };
  let first = pick();
  let guard = 0;
  while (avoidNames.has(first.toLowerCase()) && guard++ < 40) first = pick();
  let second = pick();
  guard = 0;
  while (
    (second === first || second.slice(0, 3) === first.slice(0, 3) || avoidNames.has(second.toLowerCase())) &&
    guard++ < 60
  ) {
    second = pick();
  }
  return [first, second];
}

/**
 * Strict security boundary for untrusted LLM JSON output:
 * - Caps directive count to MOVES_PER_TURN
 * - Whitelists op names, integer cellIds, block kinds, and exact SCANDI_PALETTE hex colours
 * - Zero arbitrary strings from LLM responses can ever enter harbours.json or gallery.json
 */
export function sanitizeDirectives(
  rawDirectives: unknown,
  cellCount: number,
  fallbackPalette: string[],
): Directive[] {
  if (!Array.isArray(rawDirectives) || rawDirectives.length === 0) {
    return [{ op: 'leave_alone' }];
  }
  const safeDefaultHex = fallbackPalette[0] || '#F4EFE4';
  const out: Directive[] = [];

  for (const item of rawDirectives.slice(0, MOVES_PER_TURN)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const op = rec.op;

    if (op === 'leave_alone') {
      return [{ op: 'leave_alone' }];
    }

    const cellId = Number(rec.cellId);
    if (!Number.isInteger(cellId) || cellId < 0 || cellId >= cellCount) {
      continue;
    }

    if (op === 'place_quay') {
      out.push({ op: 'place_quay', cellId });
      continue;
    }

    if (op === 'place_green') {
      out.push({ op: 'place_green', cellId });
      continue;
    }

    const rawHex = typeof rec.color === 'string' ? rec.color.trim().toUpperCase() : '';
    const color = ALLOWED_HEXES.has(rawHex) ? rawHex : safeDefaultHex;

    if (op === 'place_arcade') {
      out.push({ op: 'place_arcade', cellId, color });
      continue;
    }

    if (op === 'place_house') {
      const k = rec.kind;
      const kind = k === 'workshop' || k === 'lighthouse' || k === 'house' ? k : 'house';
      out.push({ op: 'place_house', cellId, color, kind });
    }
  }

  return out.length > 0 ? out : [{ op: 'leave_alone' }];
}

async function safeJsonPost(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  fetchImpl: typeof fetch,
): Promise<{ ok: boolean; status: number; data: any; errMsg?: string }> {
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
    });
    const text = await res.text();
    if (text.length > MAX_RESPONSE_BYTES) {
      return { ok: false, status: res.status, data: null, errMsg: `body_too_large_${text.length}` };
    }
    let parsed: any = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, status: res.status, data: null, errMsg: `non_json_${res.status}` };
    }
    if (!res.ok) {
      const apiErr = String(parsed?.error?.message || parsed?.error?.code || `http_${res.status}`).slice(0, 140);
      return { ok: false, status: res.status, data: parsed, errMsg: `${res.status}:${apiErr}` };
    }
    return { ok: true, status: res.status, data: parsed };
  } catch (e: any) {
    return { ok: false, status: 0, data: null, errMsg: String(e?.name || e?.message || 'fetch_err').slice(0, 100) };
  }
}

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  for (const candidate of [cleaned, (() => {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    return first >= 0 && last > first ? cleaned.slice(first, last + 1) : '';
  })()]) {
    if (!candidate) continue;
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

async function callProviderJson(
  profile: RosterModel,
  prompt: string,
  maxTokens: number,
  temperature: number,
  secrets: RunnerSecrets,
  fetchImpl: typeof fetch,
): Promise<{
  parsed: Record<string, unknown> | null;
  tokensIn: number;
  tokensOut: number;
  billedUsd?: number;
  generationId?: string;
  diag?: string;
}> {
  const cleanKey = normalizeOpenRouterKey(secrets.openrouterApiKey);
  if (!cleanKey) return { parsed: null, tokensIn: 0, tokensOut: 0, diag: 'no_key' };

  const headers = {
    Authorization: `Bearer ${cleanKey}`,
    'HTTP-Referer': 'https://ticketyboo.dev',
    'X-Title': 'ticketyboo-harbours',
  };
  const messages = [
    {
      role: 'user',
      content: `${prompt}\nRespond ONLY with a single raw JSON object (no markdown fences, no commentary).`,
    },
  ];

  // Give reasoning models low reasoning effort + headroom so message.content isn't starved
  const tokenBudget = Math.max(maxTokens, 900);

  let resp = await safeJsonPost(
    'https://openrouter.ai/api/v1/chat/completions',
    headers,
    {
      model: profile.modelId,
      response_format: { type: 'json_object' },
      reasoning: { effort: 'low' },
      usage: { include: true },
      temperature,
      max_tokens: tokenBudget,
      messages,
    },
    fetchImpl,
  );

  let text = resp.data?.choices?.[0]?.message?.content;
  if (!resp.ok || !text) {
    resp = await safeJsonPost(
      'https://openrouter.ai/api/v1/chat/completions',
      headers,
      {
        model: profile.modelId,
        usage: { include: true },
        temperature,
        max_tokens: tokenBudget,
        messages,
      },
      fetchImpl,
    );
    text = resp.data?.choices?.[0]?.message?.content;
  }

  if (!resp.ok) {
    return { parsed: null, tokensIn: 0, tokensOut: 0, diag: resp.errMsg || `http_${resp.status}` };
  }

  const parsed = extractJsonObject(text);
  if (!parsed) {
    const finish = resp.data?.choices?.[0]?.finish_reason || 'unknown';
    return { parsed: null, tokensIn: 0, tokensOut: 0, diag: `parse_fail_finish_${finish}` };
  }

  const rawCost = Number(resp.data?.usage?.cost);
  const billedUsd = Number.isFinite(rawCost) && rawCost >= 0 ? Number(rawCost.toFixed(6)) : undefined;
  const generationId = typeof resp.data?.id === 'string'
    ? resp.data.id.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 64) || undefined
    : undefined;

  return {
    parsed,
    tokensIn: Math.max(0, Number(resp.data?.usage?.prompt_tokens) || 680),
    tokensOut: Math.max(0, Number(resp.data?.usage?.completion_tokens) || 120),
    billedUsd,
    generationId,
  };
}

async function chooseHarbourName(
  profile: RosterModel,
  fallback: string,
  avoidNames: string[],
  secrets: RunnerSecrets,
  fetchImpl: typeof fetch,
): Promise<string> {
  const prompt = [
    'Invent one unique, grounded English coastal harbour village name (1 short word, e.g. Alderwick, Saltcombe, Wrenhaven, Bramport).',
    avoidNames.length > 0 ? `Do not use any of: ${avoidNames.slice(0, 40).join(', ')}.` : '',
    'Return strict JSON: {"name":"<Name>"}',
  ].filter(Boolean).join('\n');

  const res = await callProviderJson(profile, prompt, 512, 0.9, secrets, fetchImpl);
  if (!res.parsed) return fallback;
  const cand = sanitizeHarbourName(res.parsed.name, fallback);
  if (avoidNames.some(n => n.toLowerCase() === cand.toLowerCase())) return fallback;
  return cand;
}

function hasLighthouse(map: Map<string, HarbourBlock>): boolean {
  for (const b of map.values()) if (b.kind === 'lighthouse') return true;
  return false;
}

function deterministicFallbackTurn(
  profile: RosterModel,
  turn: number,
  grid: OrganicGrid,
  map: Map<string, HarbourBlock>,
  rnd: () => number,
): { directives: Directive[]; tokensIn: number; tokensOut: number; usd: number; note: string; usedLive: boolean } {
  const cands = computeValidTargets(grid, map);
  const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];
  const pickCol = () => profile.palette[Math.floor(rnd() * profile.palette.length)];
  const byDist = (arr: number[], outerFirst: boolean) =>
    arr.slice().sort((a, b) => {
      const da = Math.hypot(grid.cells[a].center[0], grid.cells[a].center[1]);
      const db = Math.hypot(grid.cells[b].center[0], grid.cells[b].center[1]);
      return outerFirst ? db - da : da - db;
    });

  const directives: Directive[] = [];
  while (directives.length < MOVES_PER_TURN) {
    const r = rnd();
    if (profile.style === 'sanctuary') {
      if (cands.greens.length && r < 0.16) {
        directives.push({ op: 'place_green', cellId: pick(byDist(cands.greens, true).slice(0, 6)) });
      } else if (cands.quays.length && (r < 0.50 || cands.openPlots.length < 3)) {
        directives.push({ op: 'place_quay', cellId: pick(byDist(cands.quays, false).slice(0, 6)) });
      } else if (cands.arcades.length && r < 0.62) {
        directives.push({ op: 'place_arcade', cellId: pick(cands.arcades), color: pickCol() });
      } else if (cands.openPlots.length && r < 0.85) {
        directives.push({ op: 'place_house', cellId: pick(cands.openPlots), color: pickCol(), kind: rnd() < 0.3 ? 'workshop' : 'house' });
      } else if (cands.lighthouses.length && !hasLighthouse(map)) {
        directives.push({ op: 'place_house', cellId: pick(cands.lighthouses), color: '#F4EFE4', kind: 'lighthouse' });
      } else if (cands.stackable.length) {
        const low = cands.stackable.filter(id => topLevelOf(map, id) <= 2);
        directives.push({ op: 'place_house', cellId: pick(low.length ? low : cands.stackable), color: pickCol(), kind: 'house' });
      } else break;
    } else {
      if (cands.lighthouses.length && !hasLighthouse(map) && turn >= 6) {
        directives.push({ op: 'place_house', cellId: pick(cands.lighthouses), color: pickCol(), kind: 'lighthouse' });
      } else if (cands.greens.length && r < 0.14) {
        directives.push({ op: 'place_green', cellId: pick(byDist(cands.greens, true).slice(0, 6)) });
      } else if (cands.arcades.length && r < 0.30) {
        directives.push({ op: 'place_arcade', cellId: pick(cands.arcades), color: pickCol() });
      } else if (cands.stackable.length && r < 0.66) {
        directives.push({ op: 'place_house', cellId: pick(byDist(cands.stackable, false).slice(0, 5)), color: pickCol(), kind: 'house' });
      } else if (cands.openPlots.length && r < 0.86) {
        directives.push({ op: 'place_house', cellId: pick(cands.openPlots), color: pickCol(), kind: rnd() < 0.28 ? 'workshop' : 'house' });
      } else if (cands.quays.length) {
        directives.push({ op: 'place_quay', cellId: pick(byDist(cands.quays, false).slice(0, 6)) });
      } else break;
    }
  }

  return {
    directives: directives.length ? directives : [{ op: 'leave_alone' }],
    tokensIn: 0,
    tokensOut: 0,
    usd: 0,
    note: `${profile.style} · sim fallback`,
    usedLive: false,
  };
}

async function runSingleValeTurn(
  vale: ExtendedDripStore['valeA'],
  profile: RosterModel,
  turn: number,
  seed: number,
  grid: OrganicGrid,
  secrets: RunnerSecrets,
  fetchImpl: typeof fetch,
  hallOfFameHint = '',
): Promise<{ usedLive: boolean; held?: string }> {
  const map = indexBlocks(vale.blocks);
  const mat: Materials = { ...vale.days.at(-1)!.metrics.materials };
  const turnLabel = formatTurnLabel(turn);

  // Hard wallet circuit breaker: refuse outbound call if 7-day cap reached
  if (vale.totalUsd >= vale.budgetCapUsd) {
    const app = applyDirectives(grid, map, mat, [{ op: 'leave_alone' }], MOVES_PER_TURN);
    replenishMaterials(grid, map, mat, true);
    const metrics = computeMetrics(grid, map, mat);
    vale.days.push({
      day: turn,
      turnLabel,
      added: app.added,
      bounces: [],
      usd: 0,
      note: 'budget cap reached · hold',
      pipeline: {
        runId: `run-${String(turn).padStart(3, '0')}`,
        gateContract: 'pivotly-jankgate-v1',
        provenance: 'capped',
        tokensIn: 0,
        tokensOut: 0,
        usd: 0,
        proposed: 0,
        accepted: 0,
        bounced: 0,
        tuned: false,
        passRate: vale.passRate,
        ciStatus: 'idle',
      },
      metrics,
    });
    vale.blocks = [...map.values()];
    return { usedLive: false };
  }

  const cands = computeValidTargets(grid, map);
  const lastBounces = vale.days.at(-1)?.bounces || [];
  const bounceHint = lastBounces.length > 0
    ? `Previous turn gate bounces to avoid repeating: ${lastBounces.map(b => b.code).join(', ')}.`
    : '';
  const latestSup = vale.supervisorNotes?.at(-1);
  const supervisorHint = latestSup
    ? `Daily supervisor review (Day ${latestSup.day}, verdict=${latestSup.verdict}, score=${latestSup.score}/10): ${latestSup.steer}`
    : '';
  const carriedHint = vale.carriedSteer
    ? `Semantic memory from your previous sprint (Run ${Math.max(1, (vale.modelVersion || 2) - 1)}): ${vale.carriedSteer}`
    : '';

  const phaseBrief = turn <= RUNS_PER_DAY
    ? PHASE_BRIEFS.day1
    : turn <= RUNS_PER_DAY * 2
      ? PHASE_BRIEFS.day2
      : PHASE_BRIEFS.day3;

  const prompt = [
    `You are managing the coastal harbour "${vale.harbourName}" (your Run ${vale.modelVersion || 1}) under Pivotly governed controls (turn ${turn} of ${MAX_TURNS}, ${turnLabel}).`,
    phaseBrief,
    `Return strict JSON {"directives":[...]} with 4 to ${MOVES_PER_TURN} purposeful moves to grow an intricate, breathable coastal harbour (or [{"op":"leave_alone"}] only if the town is genuinely complete).`,
    carriedHint,
    bounceHint,
    supervisorHint,
    hallOfFameHint,
    'Allowed ops:',
    `- {"op":"place_quay","cellId":<int>} stone quay/pier/plaza from connected candidates (blocked if >=${OPEN_QUAY_SOFT_CAP} open quays unbuilt): ${JSON.stringify(cands.quays.slice(0, 14))}`,
    `- {"op":"place_green","cellId":<int>} coastal park/wooded tree space (cannot be built over; adds breathing room): ${JSON.stringify(cands.greens.slice(0, 12))}`,
    `- {"op":"place_house","cellId":<int>,"color":<hex>,"kind":"house"|"workshop"|"lighthouse"} from openPlots: ${JSON.stringify(cands.openPlots.slice(0, 12))}, stackable: ${JSON.stringify(cands.stackable.slice(0, 12))}, waterfront lighthouses: ${JSON.stringify(cands.lighthouses.slice(0, 8))}`,
    `- {"op":"place_arcade","cellId":<int>,"color":<hex>} arched bridge spanning a 1-cell inner waterway OR skyway over an open lane: ${JSON.stringify(cands.arcades.slice(0, 10))}`,
    `Allowed wall hexes: ${JSON.stringify(profile.palette)} (full palette: ${SCANDI_PALETTE.map(s => s.wall).join(', ')})`,
    `Current blocks=${map.size}, openPlots=${cands.openPlots.length}. Leave open waterfront quays and green pockets where they improve harbour character; only real API spend ($${vale.budgetCapUsd.toFixed(2)} cap) and JankGate structural laws constrain you.`,
  ].filter(Boolean).join('\n');

  const liveRes = await callProviderJson(profile, prompt, 900, 0.7, secrets, fetchImpl);
  let directives: Directive[];
  let tokensIn = 0;
  let tokensOut = 0;
  let usd = 0;
  let note = '';
  let usedLive = false;
  let generationId: string | undefined;
  let costSource: 'openrouter-billed' | 'model-rate' | 'sim-estimate' | undefined;
  let provenance: 'live' | 'held' | 'sim' = 'live';
  let held: string | undefined;
  const hasKey = Boolean(normalizeOpenRouterKey(secrets.openrouterApiKey));

  if (liveRes.parsed) {
    directives = sanitizeDirectives(liveRes.parsed.directives, grid.cells.length, profile.palette);
    tokensIn = liveRes.tokensIn;
    tokensOut = liveRes.tokensOut;
    if (liveRes.billedUsd !== undefined) {
      usd = liveRes.billedUsd;
      costSource = 'openrouter-billed';
    } else {
      usd = Number(((tokensIn * profile.inPerM + tokensOut * profile.outPerM) / 1e6).toFixed(6));
      costSource = 'model-rate';
    }
    generationId = liveRes.generationId;
    note = `${profile.modelName} live`;
    usedLive = true;
  } else if (hasKey) {
    // Live runner with a key: never substitute simulated moves. Hold the turn and record why.
    held = sanitizeDiag(liveRes.diag);
    directives = [{ op: 'leave_alone' }];
    note = `API unavailable, turn held (${held})`;
    provenance = 'held';
  } else {
    const rnd = mulberry32(((seed + (vale.id === 'A' ? 0 : 7919)) ^ (turn * 2654435761)) >>> 0);
    const fb = deterministicFallbackTurn(profile, turn, grid, map, rnd);
    directives = fb.directives;
    note = `${fb.note} (no API key)`;
    costSource = 'sim-estimate';
    provenance = 'sim';
  }

  const app = applyDirectives(grid, map, mat, directives, MOVES_PER_TURN);
  replenishMaterials(grid, map, mat, app.choseRestraint);
  const metrics = computeMetrics(grid, map, mat);

  const prevProp = vale.days.reduce((s, d) => s + d.pipeline.proposed, 0);
  const prevAcc = vale.days.reduce((s, d) => s + d.pipeline.accepted, 0);
  const prop = held ? 0 : Math.min(MOVES_PER_TURN, directives.length);
  const acc = held ? 0 : (app.choseRestraint ? 1 : app.added.length);
  const totalProp = prevProp + prop;
  const totalAcc = prevAcc + acc;
  const passRate = totalProp > 0 ? Math.round((totalAcc / totalProp) * 100) : 100;
  const tuned = app.bounces.length > 0;

  vale.totalUsd = Number((vale.totalUsd + usd).toFixed(6));
  vale.totalTokens += tokensIn + tokensOut;
  vale.totalBounces += app.bounces.length;
  if (tuned) vale.tunedCount += 1;
  vale.passRate = passRate;
  vale.blocks = [...map.values()];

  vale.days.push({
    day: turn,
    turnLabel,
    added: app.added,
    bounces: app.bounces,
    usd,
    note,
    pipeline: {
      runId: `run-${String(turn).padStart(3, '0')}`,
      gateContract: 'pivotly-jankgate-v1',
      generationId,
      costSource,
      provenance,
      tokensIn,
      tokensOut,
      usd,
      proposed: prop,
      accepted: acc,
      bounced: app.bounces.length,
      tuned,
      passRate,
      ciStatus: app.choseRestraint ? 'idle' : (tuned ? 'tuned' : 'shipped'),
    },
    metrics,
  });

  return { usedLive, held };
}

const VALID_VERDICTS = new Set(['balanced', 'flat_sprawl', 'monotone', 'cramped', 'stalled']);

/**
 * Bounded Daily Supervisor (runs once every 24h on turns 4, 8, 12):
 * - Read-only on code and JankGate laws
 * - Inspects architectural balance, palette diversity, and bounce patterns
 * - Emits a single sanitized <=180 char steer fed into the builder's next 24h runs
 */
async function runDailySupervisorReview(
  vale: ExtendedDripStore['valeA'],
  turn: number,
  now: Date,
  secrets: RunnerSecrets,
  fetchImpl: typeof fetch,
): Promise<SupervisorNote | null> {
  if (!secrets.openrouterApiKey || turn <= 0 || turn % RUNS_PER_DAY !== 0) return null;

  const dayNum = Math.ceil(turn / RUNS_PER_DAY);
  const latestMetrics = vale.days.at(-1)!.metrics;
  const uniqueColors = new Set(vale.blocks.filter(b => b.level > 0).map(b => b.color.toUpperCase())).size;
  const openPlots = latestMetrics.quayCount - latestMetrics.buildingCount;
  const recentBounces = vale.days.slice(-RUNS_PER_DAY).flatMap(d => d.bounces.map(b => b.code));

  const isClosingReview = turn >= MAX_TURNS;
  const runNum = vale.modelVersion || 1;
  const priorBriefLine = vale.carriedSteer
    ? `Prior rolling model brief (from Runs 1..${Math.max(1, runNum - 1)}): ${vale.carriedSteer}`
    : 'Prior rolling model brief: none (Run 1 for this model).';

  const prompt = [
    `You are the daily architectural supervisor reviewing "${vale.harbourName}" (Run ${runNum} by ${vale.modelName || vale.model}) at the end of Day ${dayNum} of ${SPRINT_DAYS}.`,
    priorBriefLine,
    `Metrics: blocks=${latestMetrics.blockCount}, quays=${latestMetrics.quayCount}, greens=${latestMetrics.greenCount ?? 0}, bridges=${latestMetrics.bridgeCount ?? 0}, developedPlots=${latestMetrics.buildingCount}, openPlots=${openPlots}, workshops=${latestMetrics.workshopCount}, lighthouses=${latestMetrics.lighthouseCount}, maxHeight=L${latestMetrics.maxHeight}, wallColorsUsed=${uniqueColors}, gatePassRate=${vale.passRate}%.`,
    `Recent gate bounces (last 24h): ${recentBounces.length ? recentBounces.join(', ') : 'none'}.`,
    SUPERVISOR_RUBRIC,
    isClosingReview
      ? 'This is the CLOSING semantic review for this sprint. Synthesize the prior rolling brief and this run\'s outcome into ONE compact rolling playbook (<=240 chars, 2 to 3 concise rules separated by semicolons) for this model\'s NEXT run: retain unresolved habits, drop rules already mastered, and if basics are clean (>=90% pass, lighthouse built), push for higher-order craft (inner coves, open plazas, water/skybridges). Return strict JSON: {"verdict":"balanced"|"flat_sprawl"|"monotone"|"cramped"|"stalled","score":<int 1-10>,"steer":"<consolidated rolling brief <= 240 chars>"}'
      : 'Return strict JSON: {"verdict":"balanced"|"flat_sprawl"|"monotone"|"cramped"|"stalled","score":<int 1-10>,"steer":"<one concrete architectural instruction <= 180 chars for the next 24h>"}',
  ].join('\n');

  const res = await callProviderJson(SUPERVISOR_PROFILE, prompt, 400, 0.3, secrets, fetchImpl);
  if (!res.parsed) return null;

  const rawVerdict = String(res.parsed.verdict || '').toLowerCase();
  const verdict = (VALID_VERDICTS.has(rawVerdict) ? rawVerdict : 'balanced') as SupervisorNote['verdict'];
  const rawScore = Number(res.parsed.score);
  const score = Number.isFinite(rawScore) ? Math.max(1, Math.min(10, Math.round(rawScore))) : 7;
  const steer = sanitizeSupervisorSteer(res.parsed.steer) || 'Keep alternating waterfront plots with stepped cottages and varied Nordic tones.';
  const usd = res.billedUsd !== undefined
    ? res.billedUsd
    : Number(((res.tokensIn * SUPERVISOR_PROFILE.inPerM + res.tokensOut * SUPERVISOR_PROFILE.outPerM) / 1e6).toFixed(6));

  const note: SupervisorNote = {
    turn,
    day: dayNum,
    reviewerModel: SUPERVISOR_PROFILE.modelId,
    verdict,
    score,
    steer,
    usd,
    createdAt: now.toISOString(),
  };
  if (!vale.supervisorNotes) vale.supervisorNotes = [];
  vale.supervisorNotes.push(note);
  if (isClosingReview) {
    vale.closingLesson = sanitizeSupervisorSteer(`${verdict} (${score}/10): ${steer}`);
  }
  // Supervisor spend counts toward the harbour total and the spend ceiling
  vale.totalUsd = Number((vale.totalUsd + usd).toFixed(6));
  vale.totalTokens += res.tokensIn + res.tokensOut;
  return note;
}

export function selectRosterPair(sprintIndex: number, roster: RosterModel[] = DEFAULT_ROSTER): [RosterModel, RosterModel] {
  const n = roster.length;
  const idxA = (sprintIndex * 2) % n;
  let idxB = (sprintIndex * 2 + 1) % n;
  if (idxB === idxA) idxB = (idxA + 1) % n;
  return [roster[idxA], roster[idxB]];
}

export function archiveFinishedSprintToGallery(
  store: ExtendedDripStore,
  existingGallery: GalleryStore | null,
): GalleryStore {
  const base: GalleryStore = existingGallery || {
    generatedAt: new Date().toISOString(),
    gridSeed: store.meta.gridSeed || GRID_SEED,
    starter: store.starter,
    jobParams: {
      days: SPRINT_DAYS,
      runsPerDay: RUNS_PER_DAY,
      totalRuns: MAX_TURNS,
      maxOpsPerRun: MOVES_PER_TURN,
      budgetCapUsd: BUDGET_CAP_USD,
    },
    runs: [],
  };

  const sprintTag = store.meta.sprintId || `sprint-${store.meta.simSeed}`;
  const modelBriefs: Record<string, ModelSemanticBrief> = { ...(base.modelBriefs || {}) };
  const distillClosingLesson = (vale: ExtendedDripStore['valeA'], finalMetrics: DayMetrics): string => {
    const lastSup = vale.supervisorNotes?.at(-1);
    if (lastSup?.steer) {
      return sanitizeSupervisorSteer(`${lastSup.verdict} (${lastSup.score}/10): ${lastSup.steer}`);
    }
    return distillFallbackLesson(finalMetrics, vale.passRate);
  };

  const toEntry = (vale: ExtendedDripStore['valeA'], side: 'left' | 'right'): GalleryRunEntry => {
    const finalMetrics = vale.days.at(-1)!.metrics;
    const shortName = vale.modelName || vale.foreman.replace(/^Pivotly\s*\+\s*/i, '');
    const prevForModel = base.runs.filter(r => r.modelId === vale.model);
    const modelVersion = vale.modelVersion || (prevForModel.length + 1);
    const parentRunId = vale.parentRunId || prevForModel[0]?.id;
    const closingLesson = vale.closingLesson || distillClosingLesson(vale, finalMetrics);
    const entryId = `${sprintTag}-${vale.id.toLowerCase()}-${vale.harbourName.toLowerCase().replace(/\s+/g, '-')}`;
    modelBriefs[vale.model] = {
      modelId: vale.model,
      modelName: shortName,
      version: modelVersion,
      lastRunId: entryId,
      lastHarbourName: vale.harbourName,
      lesson: closingLesson,
      updatedAt: new Date().toISOString(),
    };
    return {
      id: entryId,
      harbourName: vale.harbourName,
      modelName: shortName,
      modelId: vale.model,
      modelVersion,
      parentRunId,
      carriedSteer: vale.carriedSteer,
      closingLesson,
      providerLabel: vale.providerLabel || (store.meta.mode === 'live' ? 'Live 3d Sprint' : 'Sim Harness'),
      side,
      mode: store.meta.mode === 'live' ? 'live-api' : 'local-sim',
      briefNote: `${vale.harbourName} (Run ${modelVersion}) built across ${vale.days.length - 1} governed runs (${finalMetrics.blockCount} blocks, H${finalMetrics.maxHeight}).`,
      jobParams: {
        days: store.meta.sprintDays || SPRINT_DAYS,
        runsPerDay: store.meta.runsPerDay || RUNS_PER_DAY,
        totalRuns: store.meta.maxTurns || MAX_TURNS,
        maxOpsPerRun: MOVES_PER_TURN,
        budgetCapUsd: vale.budgetCapUsd,
        seed: store.meta.simSeed,
      },
      budgetCapUsd: vale.budgetCapUsd,
      totalUsd: vale.totalUsd,
      totalTokens: vale.totalTokens,
      totalBounces: vale.totalBounces,
      tunedCount: vale.tunedCount,
      passRate: vale.passRate,
      finalMetrics,
      heldTurns: vale.days.filter(d => d.pipeline.provenance === 'held').length,
      supervisorNotes: vale.supervisorNotes || [],
      blocks: vale.blocks,
      days: vale.days,
    };
  };

  const existingIds = new Set(base.runs.map(r => r.id));
  const entryA = toEntry(store.valeA, 'left');
  const entryB = toEntry(store.valeB, 'right');
  const prepended = [entryA, entryB].filter(e => !existingIds.has(e.id));
  const nextRuns = [...prepended, ...base.runs].slice(0, MAX_GALLERY_RUNS);
  const hallOfFame = computeHallOfFame(
    nextRuns.map(r => ({
      id: r.id,
      harbourName: r.harbourName,
      modelName: r.modelName,
      modelId: r.modelId,
      modelVersion: r.modelVersion,
      passRate: r.passRate,
      totalBounces: r.totalBounces,
      blocks: r.blocks,
      turnsCompleted: Math.max(0, (r.days?.length || 1) - 1),
    })),
  );

  return {
    ...base,
    generatedAt: new Date().toISOString(),
    modelBriefs,
    hallOfFame,
    runs: nextRuns,
  };
}

export async function charterNewSprint(
  sprintIndex: number,
  now: Date,
  avoidNames: string[],
  secrets: RunnerSecrets,
  roster: RosterModel[] = DEFAULT_ROSTER,
  fetchImpl: typeof fetch = fetch,
  existingGallery: GalleryStore | null = null,
): Promise<ExtendedDripStore> {
  const grid = buildOrganicGrid(GRID_SEED);
  const starter = createStarterHarbour(grid);
  const starterMap = indexBlocks(starter);
  const initMatA = createInitialMaterials();
  const initMatB = createInitialMaterials();
  const initMetricsA = computeMetrics(grid, starterMap, initMatA);
  const initMetricsB = computeMetrics(grid, starterMap, initMatB);

  const simSeed = Number(`${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`) + sprintIndex * 37;
  const [profA, profB] = selectRosterPair(sprintIndex, roster);
  const avoidSet = new Set(avoidNames.map(x => x.toLowerCase()));
  const [fbA, fbB] = generateFallbackNames(simSeed, avoidSet);

  const nameA = await chooseHarbourName(profA, fbA, avoidNames, secrets, fetchImpl);
  const nameB = await chooseHarbourName(profB, fbB, [...avoidNames, nameA], secrets, fetchImpl);

  const lineageFor = (prof: RosterModel) => {
    const prevRuns = (existingGallery?.runs || []).filter(r => r.modelId === prof.modelId);
    const brief = existingGallery?.modelBriefs?.[prof.modelId];
    const maxPrevVersion = Math.max(
      brief?.version || 0,
      ...prevRuns.map(r => r.modelVersion || 1),
      prevRuns.length,
    );
    const modelVersion = maxPrevVersion + 1;
    const parentRunId = brief?.lastRunId || prevRuns[0]?.id;
    const fallbackLesson = prevRuns[0]?.finalMetrics
      ? distillFallbackLesson(prevRuns[0].finalMetrics, prevRuns[0].passRate ?? 100)
      : '';
    const carriedSteer = sanitizeSupervisorSteer(
      brief?.lesson || prevRuns[0]?.closingLesson || prevRuns[0]?.supervisorNotes?.at(-1)?.steer || fallbackLesson,
    ) || undefined;
    return { modelVersion, parentRunId, carriedSteer };
  };
  const linA = lineageFor(profA);
  const linB = lineageFor(profB);

  const day0Pipe = () => ({
    runId: 'run-000',
    gateContract: 'pivotly-jankgate-v1',
    tokensIn: 0,
    tokensOut: 0,
    usd: 0,
    proposed: 0,
    accepted: 0,
    bounced: 0,
    tuned: false,
    passRate: 100,
    ciStatus: 'idle' as const,
  });

  const sprintId = `s${String(sprintIndex).padStart(3, '0')}-${now.toISOString().slice(0, 10)}`;

  return {
    meta: {
      gridSeed: GRID_SEED,
      simSeed,
      movesPerDay: MOVES_PER_TURN,
      mode: 'local-sim',
      currentDay: 0,
      sprintIndex,
      sprintId,
      sprintDays: SPRINT_DAYS,
      runsPerDay: RUNS_PER_DAY,
      maxTurns: MAX_TURNS,
      updatedAt: now.toISOString(),
    },
    starter,
    valeA: {
      id: 'A',
      harbourName: nameA,
      label: nameA,
      foreman: `Pivotly + ${profA.modelName}`,
      modelName: profA.modelName,
      providerLabel: profA.providerLabel,
      model: profA.modelId,
      modelVersion: linA.modelVersion,
      parentRunId: linA.parentRunId,
      carriedSteer: linA.carriedSteer,
      style: profA.style,
      budgetCapUsd: BUDGET_CAP_USD,
      totalUsd: 0,
      totalTokens: 0,
      totalBounces: 0,
      tunedCount: 0,
      passRate: 100,
      blocks: starter,
      days: [
        {
          day: 0,
          turnLabel: 'Day 0',
          added: [],
          bounces: [],
          usd: 0,
          note: `${nameA} chartered`,
          pipeline: day0Pipe(),
          metrics: initMetricsA,
        },
      ],
    },
    valeB: {
      id: 'B',
      harbourName: nameB,
      label: nameB,
      foreman: `Pivotly + ${profB.modelName}`,
      modelName: profB.modelName,
      providerLabel: profB.providerLabel,
      model: profB.modelId,
      modelVersion: linB.modelVersion,
      parentRunId: linB.parentRunId,
      carriedSteer: linB.carriedSteer,
      style: profB.style,
      budgetCapUsd: BUDGET_CAP_USD,
      totalUsd: 0,
      totalTokens: 0,
      totalBounces: 0,
      tunedCount: 0,
      passRate: 100,
      blocks: starter,
      days: [
        {
          day: 0,
          turnLabel: 'Day 0',
          added: [],
          bounces: [],
          usd: 0,
          note: `${nameB} chartered`,
          pipeline: day0Pipe(),
          metrics: initMetricsB,
        },
      ],
    },
  };
}

export interface StepResult {
  actionTaken: 'stepped' | 'rotated_and_stepped' | 'reset_and_stepped' | 'skipped_min_interval';
  /** Reasons for any turns held this tick because the live API was unavailable */
  held: string[];
  store: ExtendedDripStore;
  gallery: GalleryStore | null;
  archivedSprint: ExtendedDripStore | null;
}

export async function advanceHarbourSprint(params: {
  currentStore: ExtendedDripStore | null;
  currentGallery: GalleryStore | null;
  secrets: RunnerSecrets;
  now?: Date;
  force?: boolean;
  reset?: boolean;
  minIntervalMinutes?: number;
  roster?: RosterModel[];
  fetchImpl?: typeof fetch;
}): Promise<StepResult> {
  const now = params.now || new Date();
  const roster = params.roster || DEFAULT_ROSTER;
  const fetchImpl = params.fetchImpl || fetch;
  const minIntervalMs = (params.minIntervalMinutes ?? 120) * 60_000;

  let store = params.currentStore;
  let gallery = params.currentGallery;
  let archivedSprint: ExtendedDripStore | null = null;
  let actionTaken: StepResult['actionTaken'] = 'stepped';

  // Anti-duplicate-trigger guard unless force/reset
  if (store && !params.force && !params.reset && store.meta.updatedAt) {
    const elapsed = now.getTime() - new Date(store.meta.updatedAt).getTime();
    if (elapsed >= 0 && elapsed < minIntervalMs) {
      return { actionTaken: 'skipped_min_interval', store, gallery: null, archivedSprint: null, held: [] };
    }
  }

  const usedGalleryNames = (gallery?.runs || []).map(r => r.harbourName);

  if (!store || params.reset) {
    const nextIdx = params.reset ? (store?.meta.sprintIndex ?? 0) : 0;
    store = await charterNewSprint(nextIdx, now, usedGalleryNames, params.secrets, roster, fetchImpl, gallery);
    actionTaken = 'reset_and_stepped';
  } else if (store.valeA.days.length - 1 >= MAX_TURNS) {
    // Previous 3-day sprint finished its 18 runs and displayed for a full window: archive & rotate!
    // Only archive genuine live runs (or if explicitly running live) so pre-launch placeholder doesn't duplicate
    if (store.meta.mode === 'live') {
      archivedSprint = JSON.parse(JSON.stringify(store)) as ExtendedDripStore;
      gallery = archiveFinishedSprintToGallery(store, gallery);
    }
    const nextIdx = (store.meta.sprintIndex ?? 0) + 1;
    const allUsed = [...usedGalleryNames, store.valeA.harbourName, store.valeB.harbourName];
    store = await charterNewSprint(nextIdx, now, allUsed, params.secrets, roster, fetchImpl, gallery);
    actionTaken = 'rotated_and_stepped';
  }

  const grid = buildOrganicGrid(store.meta.gridSeed || GRID_SEED);
  const sprintIdx = store.meta.sprintIndex ?? 0;
  const [profA, profB] = selectRosterPair(sprintIdx, roster);
  const nextTurn = store.valeA.days.length;

  const hofCandidates = [
    ...(gallery?.runs || []).map(r => ({
      id: r.id,
      harbourName: r.harbourName,
      modelName: r.modelName,
      modelId: r.modelId,
      modelVersion: r.modelVersion,
      passRate: r.passRate,
      totalBounces: r.totalBounces,
      blocks: r.blocks,
      turnsCompleted: Math.max(0, (r.days?.length || 1) - 1),
    })),
    ...[store.valeA, store.valeB].map(v => ({
      id: `live-${v.id.toLowerCase()}`,
      harbourName: v.harbourName,
      modelName: v.modelName || v.foreman,
      modelId: v.model,
      modelVersion: v.modelVersion || 1,
      passRate: v.passRate,
      totalBounces: v.totalBounces,
      blocks: v.blocks,
      turnsCompleted: Math.max(0, v.days.length - 1),
    })),
  ];
  const hallOfFameHint = buildHallOfFamePromptHint(computeHallOfFame(hofCandidates));

  const [resA, resB] = await Promise.all([
    runSingleValeTurn(store.valeA, profA, nextTurn, store.meta.simSeed, grid, params.secrets, fetchImpl, hallOfFameHint),
    runSingleValeTurn(store.valeB, profB, nextTurn, store.meta.simSeed, grid, params.secrets, fetchImpl, hallOfFameHint),
  ]);

  const heldDiags = [resA.held, resB.held].filter((x): x is string => Boolean(x));
  if (heldDiags.length > 0) store.meta.heldTurns = (store.meta.heldTurns || 0) + heldDiags.length;
  if (resA.usedLive || resB.usedLive) {
    store.meta.mode = 'live';
  }
  store.meta.currentDay = store.valeA.days.length - 1;
  store.meta.sprintDays = store.meta.sprintDays || SPRINT_DAYS;
  store.meta.runsPerDay = store.meta.runsPerDay || RUNS_PER_DAY;
  store.meta.maxTurns = store.meta.maxTurns || MAX_TURNS;
  store.meta.updatedAt = now.toISOString();

  // Quiet daily semantic supervisor pass at end of Day 1, Day 2, Day 3 (turns 4, 8, 12)
  if (store.meta.mode === 'live' && store.meta.currentDay % RUNS_PER_DAY === 0) {
    await Promise.all([
      runDailySupervisorReview(store.valeA, store.meta.currentDay, now, params.secrets, fetchImpl),
      runDailySupervisorReview(store.valeB, store.meta.currentDay, now, params.secrets, fetchImpl),
    ]);
  }

  return {
    actionTaken,
    store,
    gallery: archivedSprint ? gallery : null,
    archivedSprint,
    held: heldDiags,
  };
}
