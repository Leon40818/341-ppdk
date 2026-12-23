import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Notice } from '../../components/primitives/Notice';
import { ActivityRow } from '../shared/ActivityPresentation';
import { LearningStage, LearningSupports } from './LearningStage';
import { shouldFocusRetrySave } from './LearningAttempt';
import { learnerCopy } from './learner-copy';
import content from '../../mocks/activities.json';
import type { Activity } from '../../api/types';

const activities = content.activities as Activity[];

describe('UX-04, UX-11, UX-12 accessible markup verification', () => {
  it('Notice renders role according to explicit live prop and danger default', () => {
    expect(
      renderToStaticMarkup(createElement(Notice, { title: 'Saved', tone: 'info' })),
    ).not.toContain('role=');
    expect(
      renderToStaticMarkup(createElement(Notice, { title: 'Failed', tone: 'danger' })),
    ).toContain('role="alert"');
    expect(
      renderToStaticMarkup(
        createElement(Notice, { title: 'Conflict', tone: 'warning', live: 'alert' }),
      ),
    ).toContain('role="alert"');
    expect(
      renderToStaticMarkup(
        createElement(Notice, { title: 'Loaded', tone: 'info', live: 'status' }),
      ),
    ).toContain('role="status"');
    expect(
      renderToStaticMarkup(createElement(Notice, { title: 'Quiet', tone: 'danger', live: 'none' })),
    ).not.toContain('role=');
  });

  it('LearningStage mounts persistent polite live region with incrementing feedbackSeq and Malay copy', () => {
    const msActivity = activities.find((a) => a.id === 'asas-komunikasi-ms')!;
    const ms = learnerCopy('ms');

    const wrongOnce = renderToStaticMarkup(
      createElement(LearningStage, {
        item: msActivity.items[0],
        optionCount: 3,
        order: [],
        hinted: false,
        demonstrated: false,
        terminal: false,
        feedback: ms.attempt.tryAgain,
        feedbackSeq: 1,
        copy: ms.stage,
        onChoose: vi.fn(),
        onUndo: vi.fn(),
        onCheck: vi.fn(),
        onExampleDone: vi.fn(),
      }),
    );
    expect(wrongOnce).toContain('role="status"');
    expect(wrongOnce).toContain('aria-live="polite"');
    expect(wrongOnce).toContain('aria-atomic="true"');
    expect(wrongOnce).toContain('data-feedback-seq="1"');
    expect(wrongOnce).toContain('Cuba lagi');

    const wrongTwice = renderToStaticMarkup(
      createElement(LearningStage, {
        item: msActivity.items[0],
        optionCount: 3,
        order: [],
        hinted: false,
        demonstrated: false,
        terminal: false,
        feedback: ms.attempt.tryAgain,
        feedbackSeq: 2,
        copy: ms.stage,
        onChoose: vi.fn(),
        onUndo: vi.fn(),
        onCheck: vi.fn(),
        onExampleDone: vi.fn(),
      }),
    );
    expect(wrongTwice).toContain('data-feedback-seq="2"');
    expect(wrongTwice).toContain('Cuba lagi');

    const correctHtml = renderToStaticMarkup(
      createElement(LearningStage, {
        item: msActivity.items[0],
        optionCount: 3,
        selected:
          msActivity.items[0].type === 'SELECT_ONE'
            ? msActivity.items[0].correctChoiceId
            : undefined,
        order: [],
        hinted: false,
        demonstrated: false,
        terminal: true,
        feedback: ms.stage.correct,
        feedbackSeq: 3,
        copy: ms.stage,
        onChoose: vi.fn(),
        onUndo: vi.fn(),
        onCheck: vi.fn(),
        onExampleDone: vi.fn(),
      }),
    );
    expect(correctHtml).toContain('Betul!');
    expect(correctHtml).toContain('resolved');
    expect(correctHtml).not.toContain('Well done!');

    const stageWithSpeaker = renderToStaticMarkup(
      createElement(LearningStage, {
        item: msActivity.items[0],
        optionCount: 3,
        order: [],
        hinted: false,
        demonstrated: false,
        terminal: false,
        copy: ms.stage,
        sound: true,
        replayLabel: ms.supports.replay,
        turnOnAndReplayLabel: ms.supports.turnOnAndReplay,
        onReplay: vi.fn(),
        onChoose: vi.fn(),
        onUndo: vi.fn(),
        onCheck: vi.fn(),
        onExampleDone: vi.fn(),
      }),
    );
    expect(stageWithSpeaker).toContain('class="learner-instruction-row"');
    expect(stageWithSpeaker).toContain('class="instruction-speaker-button"');
    expect(stageWithSpeaker).toContain('aria-label="Ulang"');

    const supportsHtml = renderToStaticMarkup(
      createElement(LearningSupports, {
        helpUsed: false,
        copy: ms.supports,
        onHelp: vi.fn(),
        onBreak: vi.fn(),
      }),
    );
    expect(supportsHtml).toContain('Minta bantuan');
    expect(supportsHtml).toContain('Rehat');
    expect(supportsHtml).not.toContain('Ulang');
  });

  it('ActivityRow renders EN and BM language badges accurately across all 6 packs', () => {
    expect(activities).toHaveLength(6);
    const enHtml = renderToStaticMarkup(createElement(ActivityRow, { activity: activities[0] }));
    expect(enHtml).toContain('>EN<');
    expect(enHtml).toContain('English');

    const bmActivity = activities.find((a) => a.locale === 'ms')!;
    const bmHtml = renderToStaticMarkup(createElement(ActivityRow, { activity: bmActivity }));
    expect(bmHtml).toContain('>BM<');
    expect(bmHtml).toContain('Bahasa Melayu');
  });

  it('2-stage Least-to-Most Help dims 1 distractor in Step 1 without disclosing target and highlights target in Step 2', () => {
    const selectItem = activities[0].items[0];
    const orderItem = activities.find((a) => a.type === 'ORDER_STEPS')!.items[0];
    const ms = learnerCopy('ms');

    // SELECT_ONE Step 1 (3 options): 1 non-target distractor dimmed, target label NOT disclosed, button says More help / Lagi bantuan
    const step1Select = renderToStaticMarkup(
      createElement(LearningStage, {
        item: selectItem,
        optionCount: 3,
        order: [],
        hinted: true,
        demonstrated: false,
        helpStep: 1,
        terminal: false,
        onChoose: vi.fn(),
        onUndo: vi.fn(),
        onCheck: vi.fn(),
        onExampleDone: vi.fn(),
      }),
    );
    expect(step1Select.match(/data-help-dimmed="true"/g)).toHaveLength(1);
    expect(step1Select).not.toContain('data-help-target="true"');
    expect(step1Select).not.toContain('Look for Cup.');

    const step1SupportsMs = renderToStaticMarkup(
      createElement(LearningSupports, {
        helpStep: 1,
        copy: ms.supports,
        onHelp: vi.fn(),
        onBreak: vi.fn(),
      }),
    );
    expect(step1SupportsMs).toContain('Lagi bantuan');
    expect(step1SupportsMs).not.toContain('disabled=""');

    // SELECT_ONE Step 2: target highlighted with Hint badge
    const step2Select = renderToStaticMarkup(
      createElement(LearningStage, {
        item: selectItem,
        optionCount: 3,
        order: [],
        hinted: true,
        demonstrated: false,
        helpStep: 2,
        terminal: false,
        onChoose: vi.fn(),
        onUndo: vi.fn(),
        onCheck: vi.fn(),
        onExampleDone: vi.fn(),
      }),
    );
    expect(step2Select).toContain('data-help-target="true"');
    expect(step2Select).toContain('Look for Cup.');

    // ORDER_STEPS Step 1: highlights next unplaced card while keeping Check available
    const step1Order = renderToStaticMarkup(
      createElement(LearningStage, {
        item: orderItem,
        optionCount: 3,
        order: [],
        hinted: false,
        demonstrated: false,
        helpStep: 1,
        terminal: false,
        onChoose: vi.fn(),
        onUndo: vi.fn(),
        onCheck: vi.fn(),
        onExampleDone: vi.fn(),
      }),
    );
    expect(step1Order.match(/data-help-next-step="true"/g)).toHaveLength(1);
    expect(step1Order).toContain('Next step');
    expect(step1Order).toContain('>Check<');

    // ORDER_STEPS Step 1 with all 3 cards already placed still shows localized guidance (EN & BM)
    if (orderItem.type !== 'ORDER_STEPS') throw new Error('Expected ORDER_STEPS item');
    const step1OrderFullEn = renderToStaticMarkup(
      createElement(LearningStage, {
        item: orderItem,
        optionCount: 3,
        order: [...orderItem.correctOrder],
        hinted: false,
        demonstrated: false,
        helpStep: 1,
        terminal: false,
        onChoose: vi.fn(),
        onUndo: vi.fn(),
        onCheck: vi.fn(),
        onExampleDone: vi.fn(),
      }),
    );
    expect(step1OrderFullEn).toContain('Check your order');

    const step1OrderFullMs = renderToStaticMarkup(
      createElement(LearningStage, {
        item: orderItem,
        optionCount: 3,
        order: [...orderItem.correctOrder],
        hinted: false,
        demonstrated: false,
        helpStep: 1,
        terminal: false,
        copy: ms.stage,
        onChoose: vi.fn(),
        onUndo: vi.fn(),
        onCheck: vi.fn(),
        onExampleDone: vi.fn(),
      }),
    );
    expect(step1OrderFullMs).toContain('Semak urutan anda');
  });

  it('MD-SUP-16 shouldFocusRetrySave focuses on initial and consecutive same-message save failures without stealing focus on unrelated updates', () => {
    expect(shouldFocusRetrySave('', 0, 0)).toBe(false);
    // Initial save failure (seq 0 -> 1) focuses Try saving again
    expect(shouldFocusRetrySave('QuotaExceededError', 1, 0)).toBe(true);
    // Unrelated re-render (e.g. offline notice) while same error persists does not steal focus
    expect(shouldFocusRetrySave('QuotaExceededError', 1, 1)).toBe(false);
    // Consecutive retry failure with identical error string (seq 1 -> 2) re-focuses Try saving again
    expect(shouldFocusRetrySave('QuotaExceededError', 2, 1)).toBe(true);
    // Cleared error never requests focus
    expect(shouldFocusRetrySave('', 2, 1)).toBe(false);
  });
});
