# Pivotly Harbours

A clean-room, Apache-2.0 Three.js coastal harbour engine and seven-day LLM comparison bench with zero external assets.

CLI tooling does the real work on enterprise estates, though it translates poorly in boardrooms. This companion project to [Pivotly](https://github.com/ticketyboo-dev/pivotly) makes governed AI delivery visible at a glance: two models start from the same mirrored stone quay, run twice daily for seven days under identical deterministic gates and spend caps, and build whatever harbour they can without touching the engine or evaluator.

The sidecar does not change. The LLM does.

## Quickstart (Zero API Keys Required)

```bash
npm install
npm test
npm run dev
```

Open `http://127.0.0.1:5181/` to orbit the live pair, hit **Watch 7-Day Run**, scrub turns from Day 0 to Day 7, toggle Light / Dusk / Dark lighting, or load any of the four open test runs into the interactive bench.

## Generate Custom 7-Day Runs & Gallery Previews

```bash
# Default 7-day sprint (14 runs, 2/day, max 4 ops/run, $0.02 cap)
npm run drip -- --reset --days 7 --moves 4 --seed 20261227 --style-a sanctuary --style-b spires

# Custom Anglo harbour names or different seed
npm run drip -- --reset --days 7 --moves 4 --seed 9912 --name-a Alderwick --name-b Saltcombe

# Live 7-day run with Gemini Flash + OpenRouter open weights
GEMINI_API_KEY=... OPENROUTER_API_KEY=... npm run drip -- --reset --live --days 7

# Regenerate the 4-model Open Test Runs gallery (add --live to call real APIs)
npm run gallery
```

## Architecture

- **`sim/` (Pure Deterministic Headless Engine):**
  - `organicGrid.ts`: Clean-room hexagonal triangle lattice paired into irregular quads, subdivided, and relaxed across 40 iterations for curved coastal plots.
  - `economy.ts`: Deterministic `JankGate` structural verifier enforcing connected quays, valid foundations, story caps, waterfront lighthouse placement, and sky-bridge arcade rules.
  - `palette.ts`, `prng.ts`, `types.ts`: Seeded PRNG, muted coastal palette, Light / Dusk / Dark themes, and strict JSON telemetry contracts.
- **`web/` (Zero-Asset Three.js Renderer):**
  - `geometry.ts`: Procedural curved quays, single-tone ashlar seawalls, watertight mitered shoreline foam, multi-story townhouses, cut-out glowing windows, shutters, awnings, hipped tiled roofs, chimneys, and lighthouse lanterns.
  - `life.ts`: Sculpted double-ended wooden sailboats (cambered mainsail, foresail jib, V-wake) and strolling coastal villagers.
  - `textures.ts`: Procedural canvas plaster, roof tile, limestone cobble, and ashlar seawall textures.
  - `harbourApp.ts`: `AgXToneMapping`, `GTAOPass`, sepia ink outline pass, 256px planar water reflection with radial sea-mist dissolve, 60 FPS active / 24 FPS idle loop, and 0%-GPU `static=1` preview mode for gallery thumbnails.
- **`scripts/` (`drip.ts`, `genGallery.ts`):** CLI runners for mirrored 7-day sprints (including the Day-0 Anglo harbour naming task) and 4-model gallery generation.
- **`tests/harbours.test.ts`:** Vitest coverage for grid symmetry, bilinear quad interpolation, and deterministic `JankGate` bounces.

## Governance Rules

1. **Identical Day-0 Start:** Both models inherit the same mirrored nine-block stone quay and starter cottages, plus one Day-0 naming task.
2. **Locked Engine:** `sim/` and `web/` remain read-only. Neither model can edit its evaluator, alter renderer physics, or touch its neighbour.
3. **Deterministic Gates Before Merge:** Invalid schemas, disconnected quays, missing foundations, height violations, and misplaced lighthouses bounce before merge and are recorded in the run telemetry.
4. **Hard Cost Cap:** Each seven-day sprint runs inside a fixed `$0.02` token ceiling.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
