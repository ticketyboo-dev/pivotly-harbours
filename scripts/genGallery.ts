#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  advanceHarbourSprint,
  archiveFinishedSprintToGallery,
  DEFAULT_ROSTER,
  MAX_TURNS,
  RUNS_PER_DAY,
  type ExtendedDripStore,
  type GalleryStore,
} from '../aws/runnerCore.js';

const OUT_PATH = path.resolve(process.cwd(), 'public/data/gallery.json');

async function runPair(
  pair: [typeof DEFAULT_ROSTER[number], typeof DEFAULT_ROSTER[number]],
  secrets: { openrouterApiKey?: string },
  offsetHours: number,
): Promise<ExtendedDripStore> {
  let store: ExtendedDripStore | null = null;
  const baseMs = Date.now() - offsetHours * 3600_000;
  for (let t = 1; t <= MAX_TURNS; t++) {
    const res = await advanceHarbourSprint({
      currentStore: store,
      currentGallery: null,
      secrets,
      now: new Date(baseMs + t * (24 / RUNS_PER_DAY) * 3600_000),
      force: true,
      reset: t === 1,
      roster: pair,
    });
    store = res.store;
  }
  return store!;
}

async function main() {
  const isLive = process.argv.includes('--live');
  const secrets = isLive ? { openrouterApiKey: process.env.OPENROUTER_API_KEY } : {};
  if (isLive && !secrets.openrouterApiKey) {
    console.warn('Warning: --live passed without OPENROUTER_API_KEY; falling back to local-sim (labeled local-sim).');
  }

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const [sprintA, sprintB] = await Promise.all([
    runPair([DEFAULT_ROSTER[0], DEFAULT_ROSTER[1]], secrets, 144),
    runPair([DEFAULT_ROSTER[2], DEFAULT_ROSTER[3]], secrets, 72),
  ]);

  let gallery: GalleryStore | null = null;
  gallery = archiveFinishedSprintToGallery(sprintB, gallery);
  gallery = archiveFinishedSprintToGallery(sprintA, gallery);

  fs.writeFileSync(OUT_PATH, JSON.stringify(gallery, null, 2));
  for (const r of gallery.runs) {
    console.log(
      `  [${r.mode}] ${r.harbourName} (${r.modelName}): ${r.finalMetrics.blockCount} blk, H${r.finalMetrics.maxHeight}, pass=${r.passRate}%, bounces=${r.totalBounces}, spend=$${r.totalUsd.toFixed(4)}`,
    );
  }
  console.log(`Gallery runs written -> ${OUT_PATH} (${gallery.runs.length} runs)`);
}

main().catch(err => { console.error(err); process.exit(1); });
