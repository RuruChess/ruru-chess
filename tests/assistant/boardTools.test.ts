import { describe, expect, it } from 'vitest';
import { START_FEN } from '../../src/core/chess.ts';
import type { AssistantUiAction, ConfirmationCard } from '../../src/core/assistant/types.ts';
import { createBoardTools, parseMoveTokens, resolveNagToken } from '../../src/server/assistant/boardTools.ts';
import type { ToolRunContext } from '../../src/server/assistant/registry.ts';

function makeCtx(overrides: Partial<ToolRunContext> = {}): ToolRunContext & { uiActions: AssistantUiAction[] } {
  return {
    lang: 'el',
    seenFens: new Set([START_FEN]),
    confirmations: [] as ConfirmationCard[],
    badges: [],
    uiActions: [] as AssistantUiAction[],
    board: {
      fen: START_FEN,
      pgn: '1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 *',
      ply: 0,
      totalPlies: 7,
      tabId: 'game-1',
      white: 'Alpha',
      black: 'Beta',
    },
    virtualFen: START_FEN,
    ...overrides,
  };
}

describe('Phase 1 Full-Hands Assistant: board & navigation tools', () => {
  const tools = new Map(createBoardTools().map((t) => [t.schema.name, t]));

  it('parses SAN/UCI tokens and resolves Greek/English NAG aliases cleanly', () => {
    expect(parseMoveTokens('1. e4! c5 2. Nf3?! d6 1-0')).toEqual(['e4', 'c5', 'Nf3', 'd6']);
    expect(resolveNagToken('!')).toBe(1);
    expect(resolveNagToken('!!')).toBe(3);
    expect(resolveNagToken('□')).toBe(7);
    expect(resolveNagToken('+=')).toBe(14);
    expect(resolveNagToken('blunder')).toBe(4);
    expect(resolveNagToken('μοναδική')).toBe(7);
    expect(resolveNagToken('$146')).toBe(146);
  });

  it('board_play_moves verifies legality, advances virtualFen, and attaches optional comment + symbols', async () => {
    const ctx = makeCtx();
    const res = await tools.get('board_play_moves')!.execute(
      { moves: ['e4', 'c5', 'Nf3'], comment: 'Sicilian Open', symbols: ['!', '+='] },
      ctx,
    );
    expect(res.ok).toBe(true);
    expect(res.playedSan).toEqual(['e4', 'c5', 'Nf3']);
    expect(res.playedUci).toEqual(['e2e4', 'c7c5', 'g1f3']);
    expect(ctx.virtualFen).toBe(res.resultingFen);
    expect(ctx.uiActions).toEqual([
      { kind: 'play_moves', ucis: ['e2e4', 'c7c5', 'g1f3'] },
      { kind: 'set_comment', text: 'Sicilian Open', mode: 'replace' },
      { kind: 'set_nags', nags: [1, 14], mode: 'add' },
    ]);

    // Illegal move must be rejected without emitting any UI action
    const ctxBad = makeCtx();
    const bad = await tools.get('board_play_moves')!.execute({ moves: ['e4', 'Ke2'] }, ctxBad);
    expect(bad.ok).toBe(false);
    expect(ctxBad.uiActions).toEqual([]);
  });

  it('board_navigate jumps by ply or moveNumber and updates virtualFen from PGN', async () => {
    const ctx = makeCtx();
    const res = await tools.get('board_navigate')!.execute({ target: 'ply', moveNumber: 2, side: 'white' }, ctx);
    expect(res.ok).toBe(true);
    expect(res.ply).toBe(3);
    expect(res.currentPly).toBe(3);
    expect(ctx.virtualFen).toContain('5N2');
    expect(ctx.uiActions[0]).toEqual({ kind: 'navigate', target: 'ply', ply: 3 });
  });

  it('board_annotate sets comments and NAG symbols (add/replace/clear)', async () => {
    const ctx = makeCtx();
    const r1 = await tools.get('board_annotate')!.execute(
      { comment: 'Strong center control', commentMode: 'append', symbols: ['!!', '+-'] },
      ctx,
    );
    expect(r1.ok).toBe(true);
    expect(ctx.uiActions).toEqual([
      { kind: 'set_comment', text: 'Strong center control', mode: 'append' },
      { kind: 'set_nags', nags: [3, 18], mode: 'add' },
    ]);

    const ctxClear = makeCtx();
    const r2 = await tools.get('board_annotate')!.execute({ nagMode: 'clear' }, ctxClear);
    expect(r2.ok).toBe(true);
    expect(ctxClear.uiActions).toEqual([{ kind: 'set_nags', nags: [], mode: 'clear' }]);
  });

  it('board_draw_shapes validates squares, supports arrows/highlights/clearFirst, and rejects bad coords', async () => {
    const ctx = makeCtx();
    const res = await tools.get('board_draw_shapes')!.execute(
      {
        arrows: [{ from: 'e4', to: 'd5', color: 'green' }],
        squares: [{ square: 'f7', color: 'red' }],
        clearFirst: true,
      },
      ctx,
    );
    expect(res.ok).toBe(true);
    expect(res.drawn).toBe(2);
    expect(ctx.uiActions).toEqual([
      {
        kind: 'draw_shapes',
        clearFirst: true,
        shapes: [
          { color: 'G', from: 0x34, to: 0x43 },
          { color: 'R', from: 0x65, to: 0x65 },
        ],
      },
    ]);

    const ctxBad = makeCtx();
    const bad = await tools.get('board_draw_shapes')!.execute({ squares: [{ square: 'z9' }] }, ctxBad);
    expect(bad.ok).toBe(false);
    expect(ctxBad.uiActions).toEqual([]);
  });

  it('board_edit_game validates FEN/PGN, filters headers, and supports tree ops', async () => {
    const ctx = makeCtx();
    const ok = await tools.get('board_edit_game')!.execute(
      {
        loadFen: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1',
        headers: { White: 'Player A', Black: 'Player B', UnsafeTag: 'drop' },
        treeOp: 'promote',
      },
      ctx,
    );
    expect(ok.ok).toBe(true);
    expect(ctx.uiActions).toEqual([
      { kind: 'load_game', fen: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1' },
      { kind: 'set_headers', headers: { White: 'Player A', Black: 'Player B' } },
      { kind: 'edit_tree', op: 'promote' },
    ]);

    const ctxBad = makeCtx();
    const bad = await tools.get('board_edit_game')!.execute({ loadFen: 'not-a-fen' }, ctxBad);
    expect(bad.ok).toBe(false);
    expect(ctxBad.uiActions).toEqual([]);
  });

  it('board_controls and open_app_section emit clean UI actions', async () => {
    const ctx = makeCtx();
    const c1 = await tools.get('board_controls')!.execute(
      { flip: true, openEngine: true, startFullAnalysis: true, analysisPreset: 'normal' },
      ctx,
    );
    expect(c1.ok).toBe(true);
    expect(ctx.uiActions[0]).toEqual({
      kind: 'board_view',
      flip: true,
      panes: { engine: true, review: true },
      startFullAnalysis: { preset: 'normal', sides: 'both' },
    });

    const c2 = await tools.get('open_app_section')!.execute({ section: 'otb' }, ctx);
    expect(c2.ok).toBe(true);
    expect(ctx.uiActions[1]).toEqual({ kind: 'open_app_tab', tab: 'otb' });

    const ctxLayout = makeCtx();
    const c3 = await tools.get('board_controls')!.execute(
      { layoutMode: 'below', boardSize: 'max', gameHeader: false, pdfPanel: true },
      ctxLayout,
    );
    expect(c3.ok).toBe(true);
    expect(ctxLayout.uiActions[0]).toEqual({
      kind: 'board_view',
      layoutMode: 'below',
      boardSize: 'max',
      pdfPanel: true,
      uiPatch: { gameHeader: false },
    });

    const ctxSet = makeCtx();
    const c4 = await tools.get('change_app_settings')!.execute(
      { theme: 'dark', showCoordinates: true, notation: 'figurine' },
      ctxSet,
    );
    expect(c4.ok).toBe(true);
    expect(ctxSet.uiActions[0]).toEqual({
      kind: 'update_settings',
      patch: { showCoordinates: true },
      uiPatch: { theme: 'dark', notation: 'figurine' },
    });
  });

  it('save_active_game NEVER auto-executes and always emits a 1-click ConfirmationCard', async () => {
    const ctx = makeCtx();
    const res = await tools.get('save_active_game')!.execute({}, ctx);
    expect(res.queuedForConfirmation).toBe(true);
    expect(ctx.uiActions).toEqual([]);
    expect(ctx.confirmations.length).toBe(1);
    expect(ctx.confirmations[0].kind).toBe('save_active_game');
    expect(ctx.confirmations[0].status).toBe('pending');

    const ctxNoBoard = makeCtx({ board: undefined });
    const resNo = await tools.get('save_active_game')!.execute({}, ctxNoBoard);
    expect(resNo.ok).toBe(false);
  });
});
