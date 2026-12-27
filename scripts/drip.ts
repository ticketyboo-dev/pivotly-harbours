#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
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
import { SCANDI_PALETTE } from '../sim/palette.js';
import { mulberry32 } from '../sim/prng.js';
import type { Directive, DripStore, HarbourBlock, Materials, OrganicGrid } from '../sim/types.js';

const OUT_PATH = path.resolve(process.cwd(), 'public/data/harbours.json');

const PALETTE_A = ['#F4EFE4', '#EAD6B7', '#E8C27A', '#A9C7B1', '#D46E53'];
const PALETTE_B = ['#D46E53', '#E8C27A', '#F4EFE4', '#9CB8C9', '#DFA096'];

const ANGLO_PREFIX = [
  'Alder', 'Bram', 'Salt', 'Wren', 'Whit', 'Lark', 'Oak', 'Tide', 'Ash', 'Chalk',
  'Sedge', 'Brine', 'Moor', 'Red', 'Pen', 'Gale', 'Thorn', 'Cove', 'Fen', 'Hart',
];
const ANGLO_SUFFIX = [
  'wick', 'port', 'combe', 'haven', 'mouth', 'bay', 'quay', 'well', 'cliff', 'shore',
];

function generateUniqueHarbourNames(seed: number): [string, string] {
  const rnd = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const pick = () => {
    const p = ANGLO_PREFIX[Math.floor(rnd() * ANGLO_PREFIX.length)];
    const s = ANGLO_SUFFIX[Math.floor(rnd() * ANGLO_SUFFIX.length)];
    return `${p}${s}`;
  };
  const first = pick();
  let second = pick();
  while (second === first || second.slice(0, 3) === first.slice(0, 3)) {
    second = pick();
  }
  return [first, second];
}

function sanitizeHarbourName(raw: string, fallback: string): string {
  const clean = String(raw || '').replace(/[^a-zA-Z\s-]/g, '').trim().slice(0, 22);
  return clean.length >= 3 ? clean : fallback;
}

async function liveNameHarbour(
  provider: 'gemini' | 'oss',
  fallback: string,
  avoidName?: string,
): Promise<string> {
  const prompt = [
    'Invent one unique, grounded English/British coastal harbour village name (1 short word, e.g. Alderwick, Saltcombe, Wrenhaven, Bramport).',
    avoidName ? `Do not use "${avoidName}".` : '',
    'Return strict JSON: {"name":"<name>"}',
  ].filter(Boolean).join('\n');

  try {
    if (provider === 'gemini' && process.env.GEMINI_API_KEY) {
      const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.9, maxOutputTokens: 48 },
        }),
      });
      const json = (await res.json()) as any;
      const parsed = JSON.parse(json?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
      return sanitizeHarbourName(parsed.name, fallback);
    }
    if (provider === 'oss' && process.env.OPENROUTER_API_KEY) {
      const model = process.env.OSS_MODEL || 'openai/gpt-oss-120b';
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          response_format: { type: 'json_object' },
          temperature: 0.9,
          max_tokens: 48,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      const json = (await res.json()) as any;
      const parsed = JSON.parse(json?.choices?.[0]?.message?.content || '{}');
      return sanitizeHarbourName(parsed.name, fallback);
    }
  } catch {
    // Fall back deterministically if provider omits or errors
  }
  return fallback;
}

function parseArgs(argv: string[]) {
  const opts = {
    /** 7-day snappy sprint: 2 runs/day (AM/PM) = 14 turns × 4 moves/turn ≈ 47–60 lush blocks */
    turns: 14,
    moves: 4,
    seed: 20261227,
    gridSeed: 1337,
    reset: false,
    live: false,
    styleA: 'sanctuary',
    styleB: 'spires',
    nameA: '',
    nameB: '',
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--reset') opts.reset = true;
    else if (a === '--live') opts.live = true;
    else if (a === '--days') opts.turns = Math.max(2, Math.min(120, (Number(argv[++i]) || 7) * 2));
    else if (a === '--turns') opts.turns = Math.max(1, Math.min(120, Number(argv[++i]) || 14));
    else if (a === '--moves') opts.moves = Math.max(1, Math.min(8, Number(argv[++i]) || 4));
    else if (a === '--seed') opts.seed = Number(argv[++i]) || 20261227;
    else if (a === '--grid-seed') opts.gridSeed = Number(argv[++i]) || 1337;
    else if (a === '--style-a') opts.styleA = argv[++i] || 'sanctuary';
    else if (a === '--style-b') opts.styleB = argv[++i] || 'spires';
    else if (a === '--name-a') opts.nameA = argv[++i] || '';
    else if (a === '--name-b') opts.nameB = argv[++i] || '';
  }
  return opts;
}

function formatTurnLabel(turn: number): string {
  if (turn <= 0) return 'Day 0';
  const dayNum = Math.ceil(turn / 2);
  const shift = turn % 2 === 1 ? 'AM' : 'PM';
  return `Day ${dayNum} ${shift}`;
}

interface StewardOutput {
  directives: Directive[];
  tokensIn: number;
  tokensOut: number;
  usd: number;
  note: string;
}

function mockForeman(
  side: 'A' | 'B',
  style: string,
  day: number,
  grid: OrganicGrid,
  map: Map<string, HarbourBlock>,
  maxMoves: number,
  rnd: () => number,
  palette: string[],
): StewardOutput {
  const cands = computeValidTargets(grid, map);
  const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];
  const pickCol = () => palette[Math.floor(rnd() * palette.length)];
  const byDist = (arr: number[], outerFirst: boolean) =>
    arr.slice().sort((a, b) => {
      const da = Math.hypot(grid.cells[a].center[0], grid.cells[a].center[1]);
      const db = Math.hypot(grid.cells[b].center[0], grid.cells[b].center[1]);
      return outerFirst ? db - da : da - db;
    });

  // Realistic token & micro-cost estimate per Pivotly daily work-order
  const tokensIn = 680 + Math.floor(rnd() * 240);
  const tokensOut = 140 + Math.floor(rnd() * 95);
  const usd = side === 'A'
    ? Number(((tokensIn * 0.30 + tokensOut * 2.50) / 1e6).toFixed(6))
    : Number(((tokensIn * 0.15 + tokensOut * 0.60) / 1e6).toFixed(6));

  // Occasional serene restraint (no-op PR when harbour looks balanced)
  if (day > 7 && rnd() < 0.12) {
    return { directives: [{ op: 'leave_alone' }], tokensIn: 520, tokensOut: 42, usd: Number((usd * 0.55).toFixed(6)), note: 'restraint · no-op' };
  }

  const directives: Directive[] = [];

  // Realistic learning & tuning curve across the 7-day (14-turn) sprint
  const earlyBounceTurns = side === 'A' ? [2, 5] : [2, 4, 7];
  if (earlyBounceTurns.includes(day) && cands.openPlots.length > 0) {
    directives.push({ op: 'place_house', cellId: cands.openPlots[0], color: pickCol(), kind: 'lighthouse' });
  }

  while (directives.length < maxMoves) {
    const r = rnd();
    if (style === 'sanctuary') {
      if (cands.quays.length && (r < 0.46 || cands.openPlots.length < 3)) {
        const pool = byDist(cands.quays, false).slice(0, 5);
        directives.push({ op: 'place_quay', cellId: pick(pool) });
      } else if (cands.openPlots.length && r < 0.80) {
        const kind = rnd() < 0.28 ? 'workshop' : 'house';
        directives.push({ op: 'place_house', cellId: pick(cands.openPlots), color: pickCol(), kind });
      } else if (cands.lighthouses.length && r < 0.90 && !hasLighthouse(map)) {
        directives.push({ op: 'place_house', cellId: pick(cands.lighthouses), color: '#F4EFE4', kind: 'lighthouse' });
      } else if (cands.stackable.length) {
        const low = cands.stackable.filter(id => topLevelOf(map, id) <= 2);
        const pool = low.length ? low : cands.stackable;
        directives.push({ op: 'place_house', cellId: pick(pool), color: pickCol(), kind: 'house' });
      } else break;
    } else if (style === 'spires') {
      if (cands.lighthouses.length && !hasLighthouse(map) && day >= 6) {
        directives.push({ op: 'place_house', cellId: pick(cands.lighthouses), color: '#D46E53', kind: 'lighthouse' });
      } else if (cands.arcades.length && r < 0.24) {
        directives.push({ op: 'place_arcade', cellId: pick(cands.arcades), color: pickCol() });
      } else if (cands.stackable.length && r < 0.68) {
        const pool = byDist(cands.stackable, false).slice(0, 5);
        directives.push({ op: 'place_house', cellId: pick(pool), color: pickCol(), kind: 'house' });
      } else if (cands.openPlots.length && r < 0.86) {
        const pool = byDist(cands.openPlots, false).slice(0, 5);
        const kind = rnd() < 0.30 ? 'workshop' : 'house';
        directives.push({ op: 'place_house', cellId: pick(pool), color: pickCol(), kind });
      } else if (cands.quays.length) {
        const pool = byDist(cands.quays, false).slice(0, 4);
        directives.push({ op: 'place_quay', cellId: pick(pool) });
      } else break;
    } else {
      if (cands.quays.length && r < 0.55) {
        directives.push({ op: 'place_quay', cellId: pick(byDist(cands.quays, true).slice(0, 5)) });
      } else if (cands.openPlots.length && r < 0.82) {
        directives.push({ op: 'place_house', cellId: pick(cands.openPlots), color: pickCol(), kind: rnd() < 0.28 ? 'workshop' : 'house' });
      } else if (cands.stackable.length) {
        directives.push({ op: 'place_house', cellId: pick(cands.stackable), color: pickCol(), kind: 'house' });
      } else break;
    }
  }

  return { directives, tokensIn, tokensOut, usd, note: `${style} · ${directives.length} ops` };
}

function hasLighthouse(map: Map<string, HarbourBlock>): boolean {
  for (const b of map.values()) if (b.kind === 'lighthouse') return true;
  return false;
}

async function liveForeman(
  provider: 'gemini' | 'oss',
  grid: OrganicGrid,
  map: Map<string, HarbourBlock>,
  materials: Materials,
  maxMoves: number,
  palette: string[],
): Promise<StewardOutput | null> {
  const cands = computeValidTargets(grid, map);
  const prompt = [
    'You are the benevolent Scandinavian architect-foreman of a coastal harbour governed by Pivotly.',
    `Return strict JSON {"directives":[...]} with 1 to ${maxMoves} calm moves (or [{"op":"leave_alone"}]).`,
    'Allowed ops:',
    `- {"op":"place_quay","cellId":<int>} from: ${JSON.stringify(cands.quays.slice(0, 12))}`,
    `- {"op":"place_house","cellId":<int>,"color":<hex>,"kind":"house"|"workshop"|"lighthouse"} from openPlots: ${JSON.stringify(cands.openPlots.slice(0, 10))}, stackable: ${JSON.stringify(cands.stackable.slice(0, 10))}, lighthouses: ${JSON.stringify(cands.lighthouses.slice(0, 6))}`,
    `- {"op":"place_arcade","cellId":<int>,"color":<hex>} from: ${JSON.stringify(cands.arcades.slice(0, 6))}`,
    `Allowed wall hexes: ${JSON.stringify(palette)} (full palette: ${SCANDI_PALETTE.map(s => s.wall).join(', ')})`,
    `Materials: ${JSON.stringify(materials)}, blocks=${map.size}. Keep open quays breathable and coastal.`,
  ].join('\n');

  if (provider === 'gemini' && process.env.GEMINI_API_KEY) {
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.7, maxOutputTokens: 320 },
      }),
    });
    const json = (await res.json()) as any;
    const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(raw);
    const tokensIn = json?.usageMetadata?.promptTokenCount || 680;
    const tokensOut = json?.usageMetadata?.candidatesTokenCount || 140;
    const usd = Number(((tokensIn * 0.30 + tokensOut * 2.50) / 1e6).toFixed(6));
    return { directives: parsed.directives || [{ op: 'leave_alone' }], tokensIn, tokensOut, usd, note: `${model} live` };
  }

  if (provider === 'oss' && process.env.OPENROUTER_API_KEY) {
    const model = process.env.OSS_MODEL || 'openai/gpt-oss-120b';
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        temperature: 0.7,
        max_tokens: 320,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    const json = (await res.json()) as any;
    const raw = json?.choices?.[0]?.message?.content || '{}';
    const parsed = JSON.parse(raw);
    const tokensIn = json?.usage?.prompt_tokens || 680;
    const tokensOut = json?.usage?.completion_tokens || 140;
    const usd = Number(((tokensIn * 0.15 + tokensOut * 0.60) / 1e6).toFixed(6));
    return { directives: parsed.directives || [{ op: 'leave_alone' }], tokensIn, tokensOut, usd, note: `${model} live` };
  }

  return null;
}

async function main() {
  const opts = parseArgs(process.argv);
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });

  const grid = buildOrganicGrid(opts.gridSeed);
  let store: DripStore;

  if (!opts.reset && fs.existsSync(OUT_PATH)) {
    store = JSON.parse(fs.readFileSync(OUT_PATH, 'utf8')) as DripStore;
  } else {
    const starter = createStarterHarbour(grid);
    const initMatA = createInitialMaterials();
    const initMatB = createInitialMaterials();
    const starterMap = indexBlocks(starter);
    const initMetricsA = computeMetrics(grid, starterMap, initMatA);
    const initMetricsB = computeMetrics(grid, starterMap, initMatB);
    const day0Pipe = (suffix: 'a' | 'b') => ({
      runId: 'run-000',
      worktree: `wt/d00-${suffix}`,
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
    const [genNameA, genNameB] = generateUniqueHarbourNames(opts.seed);
    const harbourNameA = opts.nameA
      ? sanitizeHarbourName(opts.nameA, genNameA)
      : (opts.live ? await liveNameHarbour('gemini', genNameA) : genNameA);
    const harbourNameB = opts.nameB
      ? sanitizeHarbourName(opts.nameB, genNameB)
      : (opts.live ? await liveNameHarbour('oss', genNameB, harbourNameA) : genNameB);

    store = {
      meta: {
        gridSeed: opts.gridSeed,
        simSeed: opts.seed,
        movesPerDay: opts.moves,
        mode: opts.live ? 'live' : 'local-sim',
        currentDay: 0,
        updatedAt: new Date().toISOString(),
      },
      starter,
      valeA: {
        id: 'A',
        harbourName: harbourNameA,
        label: harbourNameA,
        foreman: 'Pivotly + Gemini Flash',
        model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
        style: opts.styleA,
        budgetCapUsd: 0.02,
        totalUsd: 0,
        totalTokens: 0,
        totalBounces: 0,
        tunedCount: 0,
        passRate: 100,
        blocks: starter,
        days: [{ day: 0, turnLabel: 'Day 0', added: [], bounces: [], usd: 0, note: `${harbourNameA} chartered`, pipeline: day0Pipe('a'), metrics: initMetricsA }],
      },
      valeB: {
        id: 'B',
        harbourName: harbourNameB,
        label: harbourNameB,
        foreman: 'Pivotly + gpt-oss-120b',
        model: process.env.OSS_MODEL || 'openai/gpt-oss-120b',
        style: opts.styleB,
        budgetCapUsd: 0.02,
        totalUsd: 0,
        totalTokens: 0,
        totalBounces: 0,
        tunedCount: 0,
        passRate: 100,
        blocks: starter,
        days: [{ day: 0, turnLabel: 'Day 0', added: [], bounces: [], usd: 0, note: `${harbourNameB} chartered`, pipeline: day0Pipe('b'), metrics: initMetricsB }],
      },
    };
  }

  const mapA = indexBlocks(store.valeA.blocks);
  const mapB = indexBlocks(store.valeB.blocks);
  const matA: Materials = { ...store.valeA.days.at(-1)!.metrics.materials };
  const matB: Materials = { ...store.valeB.days.at(-1)!.metrics.materials };
  const startDay = store.valeA.days.length - 1;

  let propSumA = store.valeA.days.reduce((s, d) => s + d.pipeline.proposed, 0);
  let accSumA = store.valeA.days.reduce((s, d) => s + d.pipeline.accepted, 0);
  let propSumB = store.valeB.days.reduce((s, d) => s + d.pipeline.proposed, 0);
  let accSumB = store.valeB.days.reduce((s, d) => s + d.pipeline.accepted, 0);

  for (let s = 1; s <= opts.turns; s++) {
    const day = startDay + s;
    const turnLabel = formatTurnLabel(day);
    const rndA = mulberry32((opts.seed ^ (day * 2654435761)) >>> 0);
    const rndB = mulberry32(((opts.seed + 7919) ^ (day * 2246822519)) >>> 0);

    let turnA = opts.live ? await liveForeman('gemini', grid, mapA, matA, opts.moves, PALETTE_A) : null;
    if (!turnA) turnA = mockForeman('A', opts.styleA, day, grid, mapA, opts.moves, rndA, PALETTE_A);
    const appA = applyDirectives(grid, mapA, matA, turnA.directives, opts.moves);

    let turnB = opts.live ? await liveForeman('oss', grid, mapB, matB, opts.moves, PALETTE_B) : null;
    if (!turnB) turnB = mockForeman('B', opts.styleB, day, grid, mapB, opts.moves, rndB, PALETTE_B);
    const appB = applyDirectives(grid, mapB, matB, turnB.directives, opts.moves);

    replenishMaterials(grid, mapA, matA, appA.choseRestraint);
    replenishMaterials(grid, mapB, matB, appB.choseRestraint);

    const metA = computeMetrics(grid, mapA, matA);
    const metB = computeMetrics(grid, mapB, matB);

    const propA = Math.min(opts.moves, turnA.directives.length);
    const accA = appA.choseRestraint ? 1 : appA.added.length;
    propSumA += propA;
    accSumA += accA;
    const passA = propSumA > 0 ? Math.round((accSumA / propSumA) * 100) : 100;
    const tunedA = appA.bounces.length > 0;

    const propB = Math.min(opts.moves, turnB.directives.length);
    const accB = appB.choseRestraint ? 1 : appB.added.length;
    propSumB += propB;
    accSumB += accB;
    const passB = propSumB > 0 ? Math.round((accSumB / propSumB) * 100) : 100;
    const tunedB = appB.bounces.length > 0;

    store.valeA.totalUsd = Number((store.valeA.totalUsd + turnA.usd).toFixed(6));
    store.valeA.totalTokens += turnA.tokensIn + turnA.tokensOut;
    store.valeA.totalBounces += appA.bounces.length;
    if (tunedA) store.valeA.tunedCount += 1;
    store.valeA.passRate = passA;
    store.valeA.days.push({
      day,
      turnLabel,
      added: appA.added,
      bounces: appA.bounces,
      usd: turnA.usd,
      note: turnA.note,
      pipeline: {
        runId: `run-${String(day).padStart(3, '0')}`,
        worktree: `wt/d${String(day).padStart(2, '0')}-a`,
        tokensIn: turnA.tokensIn,
        tokensOut: turnA.tokensOut,
        usd: turnA.usd,
        proposed: propA,
        accepted: accA,
        bounced: appA.bounces.length,
        tuned: tunedA,
        passRate: passA,
        ciStatus: appA.choseRestraint ? 'idle' : (tunedA ? 'tuned' : 'shipped'),
      },
      metrics: metA,
    });

    store.valeB.totalUsd = Number((store.valeB.totalUsd + turnB.usd).toFixed(6));
    store.valeB.totalTokens += turnB.tokensIn + turnB.tokensOut;
    store.valeB.totalBounces += appB.bounces.length;
    if (tunedB) store.valeB.tunedCount += 1;
    store.valeB.passRate = passB;
    store.valeB.days.push({
      day,
      turnLabel,
      added: appB.added,
      bounces: appB.bounces,
      usd: turnB.usd,
      note: turnB.note,
      pipeline: {
        runId: `run-${String(day).padStart(3, '0')}`,
        worktree: `wt/d${String(day).padStart(2, '0')}-b`,
        tokensIn: turnB.tokensIn,
        tokensOut: turnB.tokensOut,
        usd: turnB.usd,
        proposed: propB,
        accepted: accB,
        bounced: appB.bounces.length,
        tuned: tunedB,
        passRate: passB,
        ciStatus: appB.choseRestraint ? 'idle' : (tunedB ? 'tuned' : 'shipped'),
      },
      metrics: metB,
    });
  }

  store.valeA.blocks = [...mapA.values()];
  store.valeB.blocks = [...mapB.values()];
  store.meta.currentDay = store.valeA.days.length - 1;
  store.meta.updatedAt = new Date().toISOString();

  fs.writeFileSync(OUT_PATH, JSON.stringify(store, null, 2));

  const la = store.valeA.days.at(-1)!.metrics;
  const lb = store.valeB.days.at(-1)!.metrics;
  console.log(`Pivotly 7-day sprint complete → ${formatTurnLabel(store.meta.currentDay)} (${store.meta.currentDay} runs, seed=${store.meta.simSeed})`);
  console.log(`  ${store.valeA.harbourName} (${store.valeA.foreman}): ${la.blockCount} blk, pass=${store.valeA.passRate}%, bounces=${store.valeA.totalBounces}, spend=$${store.valeA.totalUsd.toFixed(4)}`);
  console.log(`  ${store.valeB.harbourName} (${store.valeB.foreman}): ${lb.blockCount} blk, pass=${store.valeB.passRate}%, bounces=${store.valeB.totalBounces}, spend=$${store.valeB.totalUsd.toFixed(4)}`);
}

main().catch(err => { console.error(err); process.exit(1); });
