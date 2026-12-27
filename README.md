# Pivotly Harbours

A clean-room, Apache-2.0 Three.js coastal harbour engine (with a 2D isometric Canvas fallback when WebGL is disabled) and three-day LLM comparison bench with zero external assets.

CLI tooling does the real work on enterprise estates, though it translates poorly in boardrooms. This companion project to [Pivotly](https://github.com/ticketyboo-dev/pivotly) applies Pivotly's core operating contract — swappable models, deterministic structural gates before state write, and an enforced per-sprint spend ceiling — inside a standalone serverless TypeScript harness (without shelling out to local Git worktrees).

The harness does not change. The LLM does.

## Live Provenance & Committed Runs

- Committed datasets in [`public/data/gallery.json`](public/data/gallery.json) and [`public/data/harbours.json`](public/data/harbours.json) contain **real OpenRouter API runs** (`mode: "live-api"`), recording actual OpenRouter generation IDs (`generationId`) and provider-billed costs (`costSource: "openrouter-billed"`).
- When run locally without `OPENROUTER_API_KEY`, the CLI falls back to a deterministic simulator and **strictly labels the output `local-sim`** (`--live` never marks fallback runs as live).

## Quickstart (Zero API Keys Required)

```bash
npm ci
npm test
npm run dev
```

Open `http://127.0.0.1:5181/` to orbit the pair (or inspect via the automatic 2D Canvas fallback if WebGL is disabled), hit **Watch Build Replay**, scrub turns from Day 0 to Day 3, toggle Light / Dusk / Dark lighting, or load any completed run into the interactive bench.

## Generate Custom 3-Day Runs & Gallery Previews

```bash
# Default 3-day local simulation (18 runs, every 4h, max 6 ops/run, $0.02 enforced cap)
npm run drip -- --reset --days 3

# Live 3-day run via a single OpenRouter key (enforces hard $0.02 cap per harbour)
OPENROUTER_API_KEY=sk-or-v1-... npm run drip -- --reset --live --days 3

# Regenerate the 4-model gallery (add --live to call OpenRouter)
npm run gallery
```

## Architecture

- **`sim/` (Pure Deterministic Headless Engine):**
  - `organicGrid.ts`: Clean-room hexagonal triangle lattice paired into irregular quads, subdivided, and relaxed across 40 iterations for curved coastal plots.
  - `economy.ts`: Deterministic `JankGate` structural verifier enforcing connected quays, valid foundations, anti-sprawl limits (`QUAY_SPRAWL_LIMIT` at 5+ unbuilt quays), spire support (`UNBALANCED_SPIRE` for L4+), story caps, waterfront lighthouses, and sky-bridge arcades.
  - `palette.ts`, `prng.ts`, `types.ts`: Seeded PRNG, muted coastal palette, Light / Dusk / Dark themes, and strict JSON telemetry contracts.
- **`aws/runnerCore.ts` (Portable Governed Harness):**
  - Enforces the hard `$0.02` spend cap per harbour before every API call, sanitizes untrusted LLM JSON against the exact palette/cell whitelist, records OpenRouter billed costs and generation IDs, runs a read-only daily semantic supervisor pass (turns 4, 8, 12), and archives finished sprints into `gallery.json`.
- **`web/` (Zero-Asset Three.js Renderer + 2D Fallback):**
  - `harbourStage.ts`: Direct `<canvas>` mounting (zero `<iframe>`s, works under strict `X-Frame-Options: DENY`), shared offscreen snapshot painter for long feeds, and automatic 2D isometric Canvas fallback when WebGL is unavailable.
  - `geometry.ts`, `life.ts`, `textures.ts`: Procedural curved quays, ashlar seawalls, shoreline foam, multi-story townhouses, sailboats, and villagers.
- **`tests/`:** Vitest coverage for grid symmetry, `JankGate` invariant bounces, untrusted LLM output sanitization, enforced `$0.02` budget stops, daily supervisor reviews, and 3-day sprint rotation.

## Governance Rules

1. **Identical Day-0 Start:** Both models inherit the same mirrored nine-block stone quay and starter cottages, plus one Day-0 naming task.
2. **Locked Engine:** `sim/` and `web/` remain read-only. Neither model can edit its evaluator, alter renderer physics, or touch its neighbour.
3. **Deterministic Gates Before State Write:** Invalid schemas, disconnected quays, empty-quay sprawl, missing foundations, unsupported spires, height violations, and misplaced lighthouses bounce before commit and stay logged.
4. **Enforced Cost Cap:** Each three-day sprint enforces a hard `$0.02` stop condition per harbour in code.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
