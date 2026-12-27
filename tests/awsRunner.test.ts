import { describe, expect, it } from 'vitest';
import {
  advanceHarbourSprint,
  BUDGET_CAP_USD,
  MAX_TURNS,
  sanitizeDirectives,
  sanitizeHarbourName,
  type ExtendedDripStore,
  type GalleryStore,
} from '../aws/runnerCore.js';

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

  it('runs a full 12-turn 3-day sprint with daily supervisor reviews, archives to gallery, and rotates', async () => {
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
    const baseMs = Date.parse('2026-12-27T02:00:00Z');

    // Run 12 turns (3 days × 4 runs/day every 6 hours)
    for (let t = 1; t <= MAX_TURNS; t++) {
      const res = await advanceHarbourSprint({
        currentStore: store,
        currentGallery: gallery,
        secrets: { openrouterApiKey: 'k-or' },
        now: new Date(baseMs + t * 6 * 3600_000),
        fetchImpl: mockFetch,
      });
      store = res.store;
      expect(store.meta.currentDay).toBe(t);
    }

    expect(MAX_TURNS).toBe(12);
    expect(store!.valeA.modelName).toBe('Gemini Flash');
    expect(store!.valeB.modelName).toBe('gpt-oss-120b');
    expect(store!.valeA.days.at(-1)?.turnLabel).toBe('Day 3 · R4');
    // Daily supervisor ran at end of Day 1, Day 2, Day 3 (3 reviews × 2 harbours = 6 calls)
    expect(supervisorCalls).toBe(6);
    expect(store!.valeA.supervisorNotes?.length).toBe(3);
    expect(store!.valeA.supervisorNotes?.[0].steer).toContain('waterfront lighthouse');

    // Tick 13 (6 hours after Day 3 R4): archives Sprint 1 pair to gallery and rotates to Sprint 2 pair!
    const rotated = await advanceHarbourSprint({
      currentStore: store,
      currentGallery: gallery,
      secrets: { openrouterApiKey: 'k-or' },
      now: new Date(baseMs + 13 * 6 * 3600_000),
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
  });
});
