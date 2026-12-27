#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  advanceHarbourSprint,
  DEFAULT_ROSTER,
  MAX_TURNS,
  RUNS_PER_DAY,
  type ExtendedDripStore,
} from '../aws/runnerCore.js';

const OUT_PATH = path.resolve(process.cwd(), 'public/data/harbours.json');
const STEP_MS = (24 / RUNS_PER_DAY) * 3600_000;

function parseArgs(argv: string[]) {
  const opts = {
    turns: MAX_TURNS,
    reset: false,
    live: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--reset') opts.reset = true;
    else if (a === '--live') opts.live = true;
    else if (a === '--turns') opts.turns = Math.max(1, Math.min(48, Number(argv[++i]) || MAX_TURNS));
    else if (a === '--days') opts.turns = Math.max(1, Math.min(48, (Number(argv[++i]) || 3) * RUNS_PER_DAY));
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv);
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });

  const secrets = opts.live ? { openrouterApiKey: process.env.OPENROUTER_API_KEY } : {};
  if (opts.live && !secrets.openrouterApiKey) {
    console.warn('Warning: --live passed without OPENROUTER_API_KEY; falling back to local-sim (will be labeled local-sim).');
  }

  let store: ExtendedDripStore | null =
    !opts.reset && fs.existsSync(OUT_PATH)
      ? (JSON.parse(fs.readFileSync(OUT_PATH, 'utf8')) as ExtendedDripStore)
      : null;

  const baseMs = Date.now() - opts.turns * STEP_MS;

  for (let i = 1; i <= opts.turns; i++) {
    const res = await advanceHarbourSprint({
      currentStore: store,
      currentGallery: null,
      secrets,
      now: new Date(baseMs + i * STEP_MS),
      force: true,
      reset: opts.reset && i === 1,
      roster: DEFAULT_ROSTER,
    });
    store = res.store;
  }

  if (!store) return;
  fs.writeFileSync(OUT_PATH, JSON.stringify(store, null, 2));

  const la = store.valeA.days.at(-1)!.metrics;
  const lb = store.valeB.days.at(-1)!.metrics;
  console.log(`3-day governed sprint complete -> mode=${store.meta.mode} (${store.meta.currentDay} runs)`);
  console.log(`  ${store.valeA.harbourName} (${store.valeA.modelName}): ${la.blockCount} blk, pass=${store.valeA.passRate}%, bounces=${store.valeA.totalBounces}, spend=$${store.valeA.totalUsd.toFixed(4)}`);
  console.log(`  ${store.valeB.harbourName} (${store.valeB.modelName}): ${lb.blockCount} blk, pass=${store.valeB.passRate}%, bounces=${store.valeB.totalBounces}, spend=$${store.valeB.totalUsd.toFixed(4)}`);
}

main().catch(err => { console.error(err); process.exit(1); });
