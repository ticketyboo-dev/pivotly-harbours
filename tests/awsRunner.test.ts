import { describe, expect, it } from 'vitest';
import {
  advanceHarbourSprint,
  BUDGET_CAP_USD,
  MAX_TURNS,
  RUNS_PER_DAY,
  sanitizeDirectives,
  sanitizeHarbourName,
  type ExtendedDripStore,
  type GalleryStore,
} from '../aws/runnerCore.js';
import { computeHallOfFame } from '../sim/milestones.js';

describe('AWS Harbour Runner Security & Lifecycle Bubble', () => {
  it('strictly sanitizes untrusted LLM directives and harbour names', () => {
    expect(sanitizeHarbourName('<script>alert(1)</script>', 'Brineshore')).toBe('scriptalertscript');
    expect(sanitizeHarbourName('12345', 'Brineshore')).toBe('Brineshore');
    expect(sanitizeHarbourName('  Saltcombe  ', 'Brineshore')).toBe('Saltcombe');

    const cleaned = sanitizeDirectives(
      [
        { op: 'place_house', cellId: 4, color: 'javascript:alert(1)', kind: 'evil' },
        { op: 'place_quay', cellId: -5 },
        { op: 'place_quay', cellId: 99999 },
        { op: 'place_arcade', cellId: 6, color: '#a9c7b1' },
        { op: 'rm_rf', cellId: 1 },
      ],
      120,
      ['#F4EFE4'],
    );

    expect(cleaned).toEqual([
      { op: 'place_house', cellId: 4, color: '#F4EFE4', kind: 'house' },
      { op: 'place_arcade', cellId: 6, color: '#A9C7B1' },
    ]);
  });

  it('enforces anti-duplicate trigger window and hard $0.02 wallet cap via single OpenRouter key', async () => {
    let apiCalls = 0;
    const mockFetch: typeof fetch = async (_input, init) => {
      apiCalls += 1;
      const urlStr = String(_input);
      expect(urlStr).toBe('https://openrouter.ai/api/v1/chat/completions');
      expect(urlStr.includes('secret-or')).toBe(false);
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      const promptText = String(parsedBody?.messages?.[0]?.content || '');
      if (promptText.includes('coastal harbour village name')) {
        const name = String(parsedBody.model).startsWith('google/gemini') ? 'Thornquay' : 'Saltwell';
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ name }) } }],
            usage: { prompt_tokens: 100, completion_tokens: 20 },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"directives":[{"op":"leave_alone"}]}' } }],
          usage: { prompt_tokens: 700, completion_tokens: 120 },
        }),
        { status: 200 },
      );
    };

    const t0 = new Date('2026-12-27T08:00:00Z');
    const first = await advanceHarbourSprint({
      currentStore: null,
      currentGallery: null,
      secrets: { openrouterApiKey: 'secret-or' },
      now: t0,
      fetchImpl: mockFetch,
    });

    expect(first.actionTaken).toBe('reset_and_stepped');
    expect(first.store.meta.currentDay).toBe(1);
    expect(first.store.valeA.harbourName).toBe('Thornquay');
    expect(first.store.valeB.harbourName).toBe('Saltwell');
    expect(first.store.meta.mode).toBe('live');

    // Duplicate trigger 10 minutes later must be skipped without calling APIs
    const callsAfterFirst = apiCalls;
    const dup = await advanceHarbourSprint({
      currentStore: first.store,
      currentGallery: null,
      secrets: { openrouterApiKey: 'secret-or' },
      now: new Date('2026-12-27T08:10:00Z'),
      fetchImpl: mockFetch,
    });
    expect(dup.actionTaken).toBe('skipped_min_interval');
    expect(apiCalls).toBe(callsAfterFirst);

    // Simulate budget cap exceeded on BOTH vales: zero outbound API calls should fire
    first.store.valeA.totalUsd = BUDGET_CAP_USD;
    first.store.valeB.totalUsd = BUDGET_CAP_USD;
    const capped = await advanceHarbourSprint({
      currentStore: first.store,
      currentGallery: null,
      secrets: { openrouterApiKey: 'secret-or' },
      now: new Date('2026-12-27T20:00:00Z'),
      fetchImpl: mockFetch,
    });
    expect(capped.actionTaken).toBe('stepped');
    expect(apiCalls).toBe(callsAfterFirst);
    expect(capped.store.valeA.days.at(-1)?.note).toBe('budget cap reached · hold');
    expect(capped.store.valeB.days.at(-1)?.note).toBe('budget cap reached · hold');
  });

  it('holds the turn (never simulates) when the live API fails, and keeps held turns out of the pass rate', async () => {
    const failingFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { message: 'upstream <b>boom</b>' } }), { status: 503 });

    const res = await advanceHarbourSprint({
      currentStore: null,
      currentGallery: null,
      secrets: { openrouterApiKey: 'k-or' },
      now: new Date('2026-12-27T08:00:00Z'),
      fetchImpl: failingFetch,
    });

    expect(res.held.length).toBe(2);
    expect(res.store.meta.heldTurns).toBe(2);
    expect(res.store.meta.mode).toBe('local-sim');
    for (const vale of [res.store.valeA, res.store.valeB]) {
      const turn = vale.days.at(-1)!;
      expect(turn.pipeline.provenance).toBe('held');
      expect(turn.added.length).toBe(0);
      expect(turn.usd).toBe(0);
      expect(turn.pipeline.proposed).toBe(0);
      expect(turn.note).toContain('turn held');
      expect(turn.note).not.toMatch(/[<>]/);
    }
  });

  it('counts supervisor spend in the harbour total and strips unsafe characters from generation IDs', async () => {
    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      const text = String(body?.messages?.[0]?.content || '');
      if (text.includes('daily architectural supervisor')) {
        return new Response(
          JSON.stringify({
            id: 'gen-<img src=x>',
            choices: [{ message: { content: '{"verdict":"balanced","score":8,"steer":"Add a quay <script>x</script>"}' } }],
            usage: { prompt_tokens: 400, completion_tokens: 60, cost: 0.001 },
          }),
          { status: 200 },
        );
      }
      const isName = text.includes('coastal harbour village name');
      return new Response(
        JSON.stringify({
          id: 'gen-abc<script>123',
          choices: [{ message: { content: isName ? '{"name":"Larkhaven"}' : '{"directives":[{"op":"leave_alone"}]}' } }],
          usage: { prompt_tokens: 500, completion_tokens: 80, cost: 0.0002 },
        }),
        { status: 200 },
      );
    };

    let store: ExtendedDripStore | null = null;
    for (let t = 1; t <= RUNS_PER_DAY; t++) {
      const res = await advanceHarbourSprint({
        currentStore: store,
        currentGallery: null,
        secrets: { openrouterApiKey: 'k-or' },
        now: new Date(Date.parse('2026-12-27T00:00:00Z') + t * 4 * 3600_000),
        fetchImpl: mockFetch,
      });
      store = res.store;
    }

    const vale = store!.valeA;
    const turnSpend = vale.days.reduce((s, d) => s + d.pipeline.usd, 0);
    const supSpend = (vale.supervisorNotes || []).reduce((s, n) => s + n.usd, 0);
    expect(supSpend).toBeGreaterThan(0);
    expect(vale.totalUsd).toBeCloseTo(turnSpend + supSpend, 6);
    expect(vale.days.at(-1)!.pipeline.generationId).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(vale.days.at(-1)!.pipeline.generationId).toBe('gen-abcscript123');
    expect(vale.supervisorNotes![0].steer).not.toMatch(/[<>]/);
  });

  it('runs a full 18-turn 3-day sprint with daily supervisor reviews, archives to gallery, and rotates', async () => {
    let supervisorCalls = 0;
    const mockFetch: typeof fetch = async (_input, init) => {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      const promptText = String(parsedBody?.messages?.[0]?.content || '');
      if (promptText.includes('daily architectural supervisor')) {
        supervisorCalls += 1;
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"verdict":"balanced","score":8,"steer":"Add a waterfront lighthouse on the west quay."}' } }],
            usage: { prompt_tokens: 400, completion_tokens: 60 },
          }),
          { status: 200 },
        );
      }
      const isName = promptText.includes('coastal harbour village name');
      const name = parsedBody.model.includes('gemini') || parsedBody.model.includes('qwen') ? 'Larkhaven' : 'Fenport';
      const jsonText = isName ? JSON.stringify({ name }) : '{"directives":[{"op":"leave_alone"}]}';
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: jsonText } }],
          usage: { prompt_tokens: 500, completion_tokens: 80 },
        }),
        { status: 200 },
      );
    };

    let store: ExtendedDripStore | null = null;
    let gallery: GalleryStore | null = null;
    const baseMs = Date.parse('2026-12-27T00:00:00Z');

    // Run 18 turns (3 days × 6 runs/day every 4 hours)
    for (let t = 1; t <= MAX_TURNS; t++) {
      const res = await advanceHarbourSprint({
        currentStore: store,
        currentGallery: gallery,
        secrets: { openrouterApiKey: 'k-or' },
        now: new Date(baseMs + t * 4 * 3600_000),
        fetchImpl: mockFetch,
      });
      store = res.store;
      expect(store.meta.currentDay).toBe(t);
    }

    expect(MAX_TURNS).toBe(18);
    expect(store!.valeA.modelName).toBe('Gemini Flash');
    expect(store!.valeB.modelName).toBe('gpt-oss-120b');
    expect(store!.valeA.days.at(-1)?.turnLabel).toBe('Day 3 · R6');
    // Daily supervisor ran at end of Day 1, Day 2, Day 3 (3 reviews × 2 harbours = 6 calls)
    expect(supervisorCalls).toBe(6);
    expect(store!.valeA.supervisorNotes?.length).toBe(3);
    expect(store!.valeA.supervisorNotes?.[0].steer).toContain('waterfront lighthouse');

    // Tick 19 (4 hours after Day 3 R6): archives Sprint 1 pair to gallery and rotates to Sprint 2 pair!
    const rotated = await advanceHarbourSprint({
      currentStore: store,
      currentGallery: gallery,
      secrets: { openrouterApiKey: 'k-or' },
      now: new Date(baseMs + 19 * 4 * 3600_000),
      fetchImpl: mockFetch,
    });

    expect(rotated.actionTaken).toBe('rotated_and_stepped');
    expect(rotated.archivedSprint).not.toBeNull();
    expect(rotated.gallery?.runs.length).toBe(2);
    expect(rotated.gallery?.runs[0].mode).toBe('live-api');
    expect(rotated.store.meta.currentDay).toBe(1);
    expect(rotated.store.meta.sprintIndex).toBe(1);
    expect(rotated.store.valeA.modelName).toBe('Qwen3-Coder');
    expect(rotated.store.valeB.modelName).toBe('Claude Haiku 5.5');
    expect(rotated.gallery?.runs[0].modelVersion).toBe(1);
    expect(rotated.gallery?.modelBriefs?.['google/gemini-3.5-flash-lite']?.lesson).toContain('waterfront lighthouse');

    // When Gemini Flash cycles back on a fresh sprint with that gallery, it starts at v2 with carriedSteer injected!
    let sawCarriedMemory = false;
    const v2Fetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      const promptText = String(body?.messages?.[0]?.content || '');
      if (promptText.includes('Semantic memory from your previous sprint (Run 1)') && promptText.includes('waterfront lighthouse')) {
        sawCarriedMemory = true;
      }
      const isName = promptText.includes('coastal harbour village name');
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: isName ? '{"name":"Bramwick"}' : '{"directives":[{"op":"leave_alone"}]}' } }],
          usage: { prompt_tokens: 500, completion_tokens: 80 },
        }),
        { status: 200 },
      );
    };
    const nextCycle = await advanceHarbourSprint({
      currentStore: null,
      currentGallery: rotated.gallery,
      secrets: { openrouterApiKey: 'k-or' },
      now: new Date(baseMs + 25 * 4 * 3600_000),
      fetchImpl: v2Fetch,
    });
    expect(nextCycle.store.valeA.modelVersion).toBe(2);
    expect(nextCycle.store.valeA.parentRunId).toBe(rotated.gallery?.runs.find(r => r.modelId === 'google/gemini-3.5-flash-lite')?.id);
    expect(nextCycle.store.valeA.carriedSteer).toContain('waterfront lighthouse');
    expect(sawCarriedMemory).toBe(true);
  });

  it('computes chronological Hall of Fame firsts and announces unclaimed milestones to models', async () => {
    const olderRun = {
      id: 'run-old',
      harbourName: 'Alderport',
      modelName: 'Gemini Flash',
      modelId: 'google/gemini-3.5-flash-lite',
      modelVersion: 1,
      passRate: 100,
      totalBounces: 0,
      turnsCompleted: 18,
      blocks: [
        { cellId: 1, level: 0, kind: 'quay' as const, color: '#DCD4C6' },
        { cellId: 2, level: 1, kind: 'arcade' as const, color: '#F4EFE4' },
        { cellId: 1, level: 3, kind: 'lighthouse' as const, color: '#F4EFE4' },
      ],
    };
    const newerRun = {
      id: 'run-new',
      harbourName: 'Fenwick',
      modelName: 'gpt-oss-120b',
      modelId: 'openai/gpt-oss-120b',
      modelVersion: 1,
      passRate: 96,
      totalBounces: 1,
      turnsCompleted: 18,
      blocks: [
        { cellId: 2, level: 1, kind: 'arcade' as const, color: '#F4EFE4' },
        { cellId: 3, level: 2, kind: 'arcade' as const, color: '#F4EFE4' },
        { cellId: 3, level: 3, kind: 'arcade' as const, color: '#F4EFE4' },
      ],
    };

    const claims = computeHallOfFame([newerRun, olderRun]);
    const byId = new Map(claims.map(c => [c.id, c]));
    expect(byId.get('first_water_bridge')?.claimedBy?.runId).toBe('run-old');
    expect(byId.get('first_lighthouse')?.claimedBy?.runId).toBe('run-old');
    expect(byId.get('first_skybridge')?.claimedBy?.runId).toBe('run-new');
    expect(byId.get('first_double_arch')?.claimedBy?.runId).toBe('run-new');
    expect(byId.get('first_clean_sweep')?.claimedBy).toBeNull();

    let sawHallOfFamePrompt = false;
    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      const text = String(body?.messages?.[0]?.content || '');
      if (text.includes('Hall of Fame') && text.includes('Skybridge')) {
        sawHallOfFamePrompt = true;
      }
      const isName = text.includes('coastal harbour village name');
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: isName ? '{"name":"Covebay"}' : '{"directives":[{"op":"leave_alone"}]}' } }],
          usage: { prompt_tokens: 400, completion_tokens: 60 },
        }),
        { status: 200 },
      );
    };

    await advanceHarbourSprint({
      currentStore: null,
      currentGallery: null,
      secrets: { openrouterApiKey: 'k-or' },
      now: new Date('2027-01-02T00:00:00Z'),
      fetchImpl: mockFetch,
    });
    expect(sawHallOfFamePrompt).toBe(true);
  });
});
