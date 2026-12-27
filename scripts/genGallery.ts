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
import type { DayRecord, Directive, HarbourBlock, Materials, OrganicGrid } from '../sim/types.js';

const OUT_PATH = path.resolve(process.cwd(), 'public/data/gallery.json');

interface TestProfile {
  id: string;
  harbourName: string;
  modelName: string;
  modelId: string;
  providerLabel: string;
  providerKind: 'gemini' | 'openrouter' | 'anthropic';
  style: 'sanctuary' | 'spires' | 'courtyard' | 'headland';
  seed: number;
  side: 'left' | 'right';
  palette: string[];
  inPerM: number;
  outPerM: number;
  earlyBounces: number[];
  briefNote: string;
}

const TEST_PROFILES: TestProfile[] = [
  {
    id: 'test-01-gemini-flash',
    harbourName: 'Alderwick',
    modelName: 'Gemini 2.5 Flash',
    modelId: 'gemini-2.5-flash',
    providerLabel: 'Google · Fast API',
    providerKind: 'gemini',
    style: 'sanctuary',
    seed: 20261101,
    side: 'left',
    palette: ['#F4EFE4', '#EAD6B7', '#E8C27A', '#A9C7B1', '#D46E53'],
    inPerM: 0.30,
    outPerM: 2.50,
    earlyBounces: [2, 6],
    briefNote: 'Low coastal cluster favouring open waterfront quays and workshops.',
  },
  {
    id: 'test-02-gpt-oss',
    harbourName: 'Saltcombe',
    modelName: 'gpt-oss-120b',
    modelId: 'openai/gpt-oss-120b',
    providerLabel: 'Open Weights · Apache-2.0',
    providerKind: 'openrouter',
    style: 'spires',
    seed: 20261102,
    side: 'right',
    palette: ['#D46E53', '#E8C27A', '#F4EFE4', '#9CB8C9', '#DFA096'],
    inPerM: 0.15,
    outPerM: 0.60,
    earlyBounces: [2, 4, 7],
    briefNote: 'Compact vertical stacks with taller spires, arcades, and waterfront beacon.',
  },
  {
    id: 'test-03-qwen-coder',
    harbourName: 'Wrenhaven',
    modelName: 'Qwen3-Coder-30B',
    modelId: 'qwen/qwen3-coder-30b',
    providerLabel: 'Open Weights · Local / API',
    providerKind: 'openrouter',
    style: 'courtyard',
    seed: 20261103,
    side: 'left',
    palette: ['#EAD6B7', '#A9C7B1', '#9CB8C9', '#F4EFE4', '#E8C27A'],
    inPerM: 0.12,
    outPerM: 0.45,
    earlyBounces: [3, 5, 8],
    briefNote: 'Ringed courtyard lanes bridged by level-2 arcades and stepped cottages.',
  },
  {
    id: 'test-04-claude-haiku',
    harbourName: 'Whitbay',
    modelName: 'Claude Haiku 4.5',
    modelId: 'anthropic/claude-haiku-4.5',
    providerLabel: 'Anthropic · Fast API',
    providerKind: 'anthropic',
    style: 'headland',
    seed: 20261104,
    side: 'right',
    palette: ['#F4EFE4', '#D46E53', '#9CB8C9', '#E8C27A', '#A9C7B1'],
    inPerM: 0.80,
    outPerM: 4.00,
    earlyBounces: [2],
    briefNote: 'Measured promenade growth extending out to a harbour headland lighthouse.',
  },
];

function formatTurnLabel(turn: number): string {
  if (turn <= 0) return 'Day 0';
  return `Day ${Math.ceil(turn / 2)} ${turn % 2 === 1 ? 'AM' : 'PM'}`;
}

function hasLighthouse(map: Map<string, HarbourBlock>): boolean {
  for (const b of map.values()) if (b.kind === 'lighthouse') return true;
  return false;
}

function simulateProfileTurn(
  profile: TestProfile,
  turn: number,
  grid: OrganicGrid,
  map: Map<string, HarbourBlock>,
  maxMoves: number,
  rnd: () => number,
): { directives: Directive[]; tokensIn: number; tokensOut: number; usd: number; note: string } {
  const cands = computeValidTargets(grid, map);
  const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];
  const pickCol = () => profile.palette[Math.floor(rnd() * profile.palette.length)];
  const byDist = (arr: number[], outerFirst: boolean) =>
    arr.slice().sort((a, b) => {
      const da = Math.hypot(grid.cells[a].center[0], grid.cells[a].center[1]);
      const db = Math.hypot(grid.cells[b].center[0], grid.cells[b].center[1]);
      return outerFirst ? db - da : da - db;
    });

  const tokensIn = 640 + Math.floor(rnd() * 240);
  const tokensOut = 130 + Math.floor(rnd() * 90);
  const usd = Number(((tokensIn * profile.inPerM + tokensOut * profile.outPerM) / 1e6).toFixed(6));

  if (turn > 8 && rnd() < 0.10) {
    return {
      directives: [{ op: 'leave_alone' }],
      tokensIn: 510,
      tokensOut: 38,
      usd: Number((usd * 0.55).toFixed(6)),
      note: 'restraint · hold',
    };
  }

  const directives: Directive[] = [];
  if (profile.earlyBounces.includes(turn) && cands.openPlots.length > 0) {
    directives.push({ op: 'place_house', cellId: cands.openPlots[0], color: pickCol(), kind: 'lighthouse' });
  }

  while (directives.length < maxMoves) {
    const r = rnd();
    if (profile.style === 'sanctuary') {
      if (cands.quays.length && (r < 0.48 || cands.openPlots.length < 3)) {
        directives.push({ op: 'place_quay', cellId: pick(byDist(cands.quays, false).slice(0, 5)) });
      } else if (cands.openPlots.length && r < 0.82) {
        directives.push({ op: 'place_house', cellId: pick(cands.openPlots), color: pickCol(), kind: rnd() < 0.30 ? 'workshop' : 'house' });
      } else if (cands.lighthouses.length && !hasLighthouse(map)) {
        directives.push({ op: 'place_house', cellId: pick(cands.lighthouses), color: '#F4EFE4', kind: 'lighthouse' });
      } else if (cands.stackable.length) {
        const low = cands.stackable.filter(id => topLevelOf(map, id) <= 2);
        directives.push({ op: 'place_house', cellId: pick(low.length ? low : cands.stackable), color: pickCol(), kind: 'house' });
      } else break;
    } else if (profile.style === 'spires') {
      if (cands.lighthouses.length && !hasLighthouse(map) && turn >= 6) {
        directives.push({ op: 'place_house', cellId: pick(cands.lighthouses), color: '#D46E53', kind: 'lighthouse' });
      } else if (cands.arcades.length && r < 0.24) {
        directives.push({ op: 'place_arcade', cellId: pick(cands.arcades), color: pickCol() });
      } else if (cands.stackable.length && r < 0.68) {
        directives.push({ op: 'place_house', cellId: pick(byDist(cands.stackable, false).slice(0, 5)), color: pickCol(), kind: 'house' });
      } else if (cands.openPlots.length && r < 0.86) {
        directives.push({ op: 'place_house', cellId: pick(byDist(cands.openPlots, false).slice(0, 5)), color: pickCol(), kind: rnd() < 0.30 ? 'workshop' : 'house' });
      } else if (cands.quays.length) {
        directives.push({ op: 'place_quay', cellId: pick(byDist(cands.quays, false).slice(0, 4)) });
      } else break;
    } else if (profile.style === 'courtyard') {
      if (cands.arcades.length && r < 0.32) {
        directives.push({ op: 'place_arcade', cellId: pick(cands.arcades), color: pickCol() });
      } else if (cands.quays.length && r < 0.56) {
        directives.push({ op: 'place_quay', cellId: pick(byDist(cands.quays, false).slice(0, 6)) });
      } else if (cands.openPlots.length && r < 0.80) {
        directives.push({ op: 'place_house', cellId: pick(cands.openPlots), color: pickCol(), kind: rnd() < 0.25 ? 'workshop' : 'house' });
      } else if (cands.stackable.length) {
        const mid = cands.stackable.filter(id => topLevelOf(map, id) <= 3);
        directives.push({ op: 'place_house', cellId: pick(mid.length ? mid : cands.stackable), color: pickCol(), kind: 'house' });
      } else break;
    } else {
      // Headland promenade
      if (cands.lighthouses.length && !hasLighthouse(map) && turn >= 7) {
        directives.push({ op: 'place_house', cellId: pick(byDist(cands.lighthouses, true).slice(0, 3)), color: '#F4EFE4', kind: 'lighthouse' });
      } else if (cands.quays.length && r < 0.52) {
        directives.push({ op: 'place_quay', cellId: pick(byDist(cands.quays, true).slice(0, 4)) });
      } else if (cands.openPlots.length && r < 0.78) {
        directives.push({ op: 'place_house', cellId: pick(byDist(cands.openPlots, false).slice(0, 5)), color: pickCol(), kind: rnd() < 0.25 ? 'workshop' : 'house' });
      } else if (cands.stackable.length) {
        const cap = cands.stackable.filter(id => topLevelOf(map, id) <= 4);
        directives.push({ op: 'place_house', cellId: pick(cap.length ? cap : cands.stackable), color: pickCol(), kind: 'house' });
      } else break;
    }
  }

  return { directives, tokensIn, tokensOut, usd, note: `${profile.style} · ${directives.length} ops` };
}

async function liveCall(
  profile: TestProfile,
  grid: OrganicGrid,
  map: Map<string, HarbourBlock>,
  materials: Materials,
  maxMoves: number,
): Promise<{ directives: Directive[]; tokensIn: number; tokensOut: number; usd: number; note: string } | null> {
  const cands = computeValidTargets(grid, map);
  const prompt = [
    `You are managing the coastal harbour "${profile.harbourName}" via Pivotly.`,
    `Return strict JSON {"directives":[...]} with 1 to ${maxMoves} calm moves (or [{"op":"leave_alone"}]).`,
    'Allowed ops:',
    `- {"op":"place_quay","cellId":<int>} from: ${JSON.stringify(cands.quays.slice(0, 12))}`,
    `- {"op":"place_house","cellId":<int>,"color":<hex>,"kind":"house"|"workshop"|"lighthouse"} from openPlots: ${JSON.stringify(cands.openPlots.slice(0, 10))}, stackable: ${JSON.stringify(cands.stackable.slice(0, 10))}, lighthouses: ${JSON.stringify(cands.lighthouses.slice(0, 6))}`,
    `- {"op":"place_arcade","cellId":<int>,"color":<hex>} from: ${JSON.stringify(cands.arcades.slice(0, 6))}`,
    `Allowed wall hexes: ${JSON.stringify(profile.palette)} (palette: ${SCANDI_PALETTE.map(s => s.wall).join(', ')})`,
    `Materials: ${JSON.stringify(materials)}, blocks=${map.size}.`,
  ].join('\n');

  if (profile.providerKind === 'gemini' && process.env.GEMINI_API_KEY) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${profile.modelId}:generateContent?key=${process.env.GEMINI_API_KEY}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.7, maxOutputTokens: 320 },
      }),
    });
    const json = (await res.json()) as any;
    const parsed = JSON.parse(json?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
    const tokensIn = json?.usageMetadata?.promptTokenCount || 680;
    const tokensOut = json?.usageMetadata?.candidatesTokenCount || 140;
    const usd = Number(((tokensIn * profile.inPerM + tokensOut * profile.outPerM) / 1e6).toFixed(6));
    return { directives: parsed.directives || [{ op: 'leave_alone' }], tokensIn, tokensOut, usd, note: `${profile.modelId} live` };
  }

  if (process.env.OPENROUTER_API_KEY) {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      },
      body: JSON.stringify({
        model: profile.modelId,
        response_format: { type: 'json_object' },
        temperature: 0.7,
        max_tokens: 320,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    const json = (await res.json()) as any;
    const parsed = JSON.parse(json?.choices?.[0]?.message?.content || '{}');
    const tokensIn = json?.usage?.prompt_tokens || 680;
    const tokensOut = json?.usage?.completion_tokens || 140;
    const usd = Number(((tokensIn * profile.inPerM + tokensOut * profile.outPerM) / 1e6).toFixed(6));
    return { directives: parsed.directives || [{ op: 'leave_alone' }], tokensIn, tokensOut, usd, note: `${profile.modelId} live` };
  }

  return null;
}

async function main() {
  const isLive = process.argv.includes('--live');
  const gridSeed = 1337;
  const turns = 14; // 7 days × 2 runs/day
  const movesPerRun = 4;
  const budgetCapUsd = 0.02;

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const grid = buildOrganicGrid(gridSeed);
  const starter = createStarterHarbour(grid);

  const runs = [];

  for (const profile of TEST_PROFILES) {
    const map = indexBlocks(starter);
    const mat = createInitialMaterials();
    const initMetrics = computeMetrics(grid, map, mat);
    const days: DayRecord[] = [
      {
        day: 0,
        turnLabel: 'Day 0',
        added: [],
        bounces: [],
        usd: 0,
        note: `${profile.harbourName} chartered`,
        pipeline: {
          runId: 'run-000',
          worktree: `wt/d00-${profile.id}`,
          tokensIn: 0,
          tokensOut: 0,
          usd: 0,
          proposed: 0,
          accepted: 0,
          bounced: 0,
          tuned: false,
          passRate: 100,
          ciStatus: 'idle',
        },
        metrics: initMetrics,
      },
    ];

    let totalUsd = 0;
    let totalTokens = 0;
    let totalBounces = 0;
    let tunedCount = 0;
    let propSum = 0;
    let accSum = 0;
    let usedLive = false;

    for (let t = 1; t <= turns; t++) {
      const rnd = mulberry32((profile.seed ^ (t * 2654435761)) >>> 0);
      let res = isLive ? await liveCall(profile, grid, map, mat, movesPerRun) : null;
      if (res) usedLive = true;
      else res = simulateProfileTurn(profile, t, grid, map, movesPerRun, rnd);

      const app = applyDirectives(grid, map, mat, res.directives, movesPerRun);
      replenishMaterials(grid, map, mat, app.choseRestraint);
      const metrics = computeMetrics(grid, map, mat);

      const prop = Math.min(movesPerRun, res.directives.length);
      const acc = app.choseRestraint ? 1 : app.added.length;
      propSum += prop;
      accSum += acc;
      const passRate = propSum > 0 ? Math.round((accSum / propSum) * 100) : 100;
      const tuned = app.bounces.length > 0;

      totalUsd = Number((totalUsd + res.usd).toFixed(6));
      totalTokens += res.tokensIn + res.tokensOut;
      totalBounces += app.bounces.length;
      if (tuned) tunedCount += 1;

      days.push({
        day: t,
        turnLabel: formatTurnLabel(t),
        added: app.added,
        bounces: app.bounces,
        usd: res.usd,
        note: res.note,
        pipeline: {
          runId: `run-${String(t).padStart(3, '0')}`,
          worktree: `wt/d${String(t).padStart(2, '0')}-${profile.harbourName.toLowerCase()}`,
          tokensIn: res.tokensIn,
          tokensOut: res.tokensOut,
          usd: res.usd,
          proposed: prop,
          accepted: acc,
          bounced: app.bounces.length,
          tuned,
          passRate,
          ciStatus: app.choseRestraint ? 'idle' : (tuned ? 'tuned' : 'shipped'),
        },
        metrics,
      });
    }

    const finalMetrics = days.at(-1)!.metrics;
    const passRate = days.at(-1)!.pipeline.passRate;

    runs.push({
      id: profile.id,
      harbourName: profile.harbourName,
      modelName: profile.modelName,
      modelId: profile.modelId,
      providerLabel: profile.providerLabel,
      side: profile.side,
      mode: usedLive ? 'live-api' : 'local-sim',
      briefNote: profile.briefNote,
      jobParams: {
        days: 7,
        runsPerDay: 2,
        totalRuns: turns,
        maxOpsPerRun: movesPerRun,
        budgetCapUsd,
        seed: profile.seed,
      },
      budgetCapUsd,
      totalUsd,
      totalTokens,
      totalBounces,
      tunedCount,
      passRate,
      finalMetrics,
      blocks: [...map.values()],
      days,
    });

    console.log(
      `  [${usedLive ? 'LIVE' : 'TEST-SIM'}] ${profile.harbourName} (${profile.modelName}): ${finalMetrics.blockCount} blk, H${finalMetrics.maxHeight}, pass=${passRate}%, bounces=${totalBounces}, spend=$${totalUsd.toFixed(4)}`,
    );
  }

  const out = {
    generatedAt: new Date().toISOString(),
    gridSeed,
    starter,
    jobParams: {
      days: 7,
      runsPerDay: 2,
      totalRuns: turns,
      maxOpsPerRun: movesPerRun,
      budgetCapUsd,
    },
    runs,
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 2));
  console.log(`Gallery test runs written → ${OUT_PATH} (${runs.length} runs)`);
}

main().catch(err => { console.error(err); process.exit(1); });
