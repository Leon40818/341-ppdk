import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Activity, Counts, DTO, Item, Student } from '../../api/types';
import { ReportMetrics } from '../../components/ReportMetrics';
import { TeacherShell } from '../../components/TeacherShell';
import { Notice } from '../../components/primitives/Notice';
import { buildPaginationItems, Pagination } from '../../components/primitives/Pagination';
import enContent from '../../mocks/activities.json';
import msContent from '../../mocks/activities_ms.json';
import fixtures from '../../mocks/fixtures.json';
import { MockProblem, MockRepository } from '../../mocks/repository';
import {
  __resetAudioForTest,
  decodeAudio,
  isAudioPlaying,
  playAudio,
  stopAudio,
  subscribeAudioPlayback,
} from '../../media/audio';
import { LearningStage } from '../learning/LearningStage';
import { splitInstructionKeyword } from '../learning/instruction-keyword';
import { learnerCopy } from '../learning/learner-copy';
import { PromptReplaySvg, SoundToggle, SpeakerWaveSvg } from '../learning/useSound';
import { BatchActivities } from '../teacher/Students';
import { Report } from './Report';
import { ReportCharts } from './ReportCharts';

const enActivities = enContent.activities as Activity[];
const msActivities = msContent.activities as Activity[];

const baseCounts: Counts = {
  plannedItems: 15,
  resolvedItems: 11,
  skippedItems: 2,
  unfinishedItems: 1,
  unattemptedItems: 1,
  firstSubmitted: 12,
  firstCorrectUnassisted: 8,
  hintedItems: 3,
  demonstratedItems: 1,
  replayCount: 4,
};

const sampleSummary: DTO['Summary'] = {
  studentId: fixtures.readStudent.id,
  generatedAt: '2026-12-07T08:00:00Z',
  latestReceivedAt: '2026-12-07T07:55:00Z',
  from: null,
  to: null,
  counts: baseCounts,
  completedCount: 2,
  finishedWithSkipsCount: 1,
  endedEarlyCount: 0,
  rewardCount: 3,
  completionRate: 2 / 3,
  firstCorrectRate: 8 / 12,
  responseCoverage: 12 / 15,
  resolutionRate: 11 / 15,
  adultAssistance: 'UNKNOWN',
  otherDeviceSyncState: 'UNKNOWN',
  plannedActivityCount: 4,
  completedActivityCount: 3,
  unstartedActivityCount: 1,
  sessionCompletionRate: 0.75,
};

describe('PPDK R1–R9 Full-Stack UX, Recharts Analytics, Audio Motion & Students Search/Sort/Pagination', () => {
  beforeEach(() => {
    vi.stubGlobal('location', new URL('http://127.0.0.1:43129/teacher/students'));
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
  });

  afterEach(() => {
    __resetAudioForTest();
    vi.unstubAllGlobals();
  });

  it('R1 & R2: Progress places filter toolbar below StudentWorkspaceNav and removes legacy provenance/device banners', () => {
    const html = renderToStaticMarkup(
      createElement(Report, {
        studentId: fixtures.readStudent.id,
        path: `/teacher/students/${fixtures.readStudent.id}/progress`,
      }),
    );
    const navIdx = html.indexOf('aria-label="Student workspace"');
    const toolbarIdx = html.indexOf('class="row report-toolbar report-toolbar-bar"');
    const recordsIdx = html.indexOf('id="confirmed-practices"');
    expect(navIdx).toBeGreaterThan(-1);
    expect(toolbarIdx).toBeGreaterThan(navIdx);
    expect(recordsIdx).toBeGreaterThan(toolbarIdx);

    expect(html).not.toContain('report-provenance');
    expect(html).not.toContain('report-device');
    expect(html).not.toContain('View confirmed practices');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('Confirmed practices');
    expect(html).toContain('Unconfirmed on this device');
  });

  it('R3: ReportCharts renders all 4 SPED-actionable charts with real DTO fields, neutral UNKNOWN badge and graceful empty states', () => {
    const catalog = (fixtures.listActivities as DTO['ActivityCatalog']).items;
    const attemptsPage: DTO['AttemptPage'] = {
      page: 0,
      pageSize: 20,
      total: 2,
      items: [
        {
          attemptId: '11111111-1111-4111-8111-111111111111',
          contextId: '22222222-2222-4222-8222-222222222222',
          activityId: 'object-recognition',
          activityVersion: 1,
          state: 'completed',
          occurredAt: '2026-12-06T09:00:00Z',
          receivedAt: '2026-12-06T09:05:00Z',
          activeMs: 42000,
          counts: {
            plannedItems: 5,
            resolvedItems: 5,
            skippedItems: 0,
            unfinishedItems: 0,
            unattemptedItems: 0,
            firstSubmitted: 5,
            firstCorrectUnassisted: 4,
            hintedItems: 1,
            demonstratedItems: 0,
            replayCount: 1,
          },
        },
        {
          attemptId: '33333333-3333-4333-8333-333333333333',
          contextId: '44444444-4444-4444-8444-444444444444',
          activityId: 'daily-sequences',
          activityVersion: 1,
          state: 'finished_with_skips',
          occurredAt: '2026-12-07T09:00:00Z',
          receivedAt: '2026-12-07T09:05:00Z',
          activeMs: 55000,
          counts: {
            plannedItems: 3,
            resolvedItems: 2,
            skippedItems: 1,
            unfinishedItems: 0,
            unattemptedItems: 0,
            firstSubmitted: 2,
            firstCorrectUnassisted: 1,
            hintedItems: 0,
            demonstratedItems: 1,
            replayCount: 2,
          },
        },
      ],
    };

    const html = renderToStaticMarkup(
      createElement(ReportCharts, {
        summary: sampleSummary,
        attempts: attemptsPage,
        catalog,
      }),
    );
    expect(html).toContain('data-testid="report-charts"');
    expect(html).toContain('Planned session completion');
    expect(html).toContain('75%');
    expect(html).toContain('Question mastery balance');
    expect(html).toContain('Independent first try: <strong>8</strong>');
    expect(html).toContain('Resolved with support: <strong>3</strong>');
    expect(html).toContain('Scaffolding &amp; prompt dependence');
    expect(html).toContain('Recent practice trajectory &amp; activity comparison');
    expect(html).toContain('Adult assistance: Not recorded');

    const emptySummary: DTO['Summary'] = {
      ...sampleSummary,
      counts: {
        plannedItems: 0,
        resolvedItems: 0,
        skippedItems: 0,
        unfinishedItems: 0,
        unattemptedItems: 0,
        firstSubmitted: 0,
        firstCorrectUnassisted: 0,
        hintedItems: 0,
        demonstratedItems: 0,
        replayCount: 0,
      },
      plannedActivityCount: 0,
      completedActivityCount: 0,
      unstartedActivityCount: 0,
      sessionCompletionRate: null,
    };
    const emptyHtml = renderToStaticMarkup(
      createElement(ReportCharts, {
        summary: emptySummary,
        attempts: { page: 0, pageSize: 20, total: 0, items: [] },
        catalog,
      }),
    );
    expect(emptyHtml).toContain('No closed planned sessions in this period');
    expect(emptyHtml).toContain('No confirmed questions in this period');
    expect(emptyHtml).toContain('No support events recorded yet');
    expect(emptyHtml).toContain('No confirmed practices on this page');
  });

  it('R7: ReportMetrics uses tight-viewBox 0 0 20 20 inline SVG circle-i icon instead of padded info.png', () => {
    const html = renderToStaticMarkup(createElement(ReportMetrics, { summary: sampleSummary }));
    expect(html).toContain('class="metric-info-svg"');
    expect(html).toContain('viewBox="0 0 20 20"');
    expect(html).not.toContain('info.png');
  });

  it('R4: audio.ts exposes reactive isAudioPlaying lifecycle and dual icons reflect wave ripple, ring spin and muted shake without auto-unmuting', async () => {
    const states: boolean[] = [];
    const unsubscribe = subscribeAudioPlayback((playing) => states.push(playing));

    const capture: { ended: (() => void) | null } = { ended: null };
    class FakeAudioContext {
      state: AudioContextState = 'running';
      currentTime = 0;
      destination = {} as AudioDestinationNode;
      private stateListeners: (() => void)[] = [];
      addEventListener(type: string, cb: () => void) {
        if (type === 'statechange') this.stateListeners.push(cb);
      }
      async resume() {
        this.state = 'running';
      }
      async decodeAudioData() {
        return {} as AudioBuffer;
      }
      createBufferSource() {
        const node = {
          buffer: null as AudioBuffer | null,
          onended: null as (() => void) | null,
          connect() {},
          disconnect() {},
          start() {
            capture.ended = node.onended;
          },
          stop() {},
        };
        return node as unknown as AudioBufferSourceNode;
      }
      suspendForTest() {
        this.state = 'suspended';
        for (const cb of this.stateListeners) cb();
      }
    }

    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('window', {});
    await decodeAudio('/test/clip.wav', new ArrayBuffer(8));
    expect(isAudioPlaying()).toBe(false);

    await playAudio('/test/clip.wav');
    expect(isAudioPlaying()).toBe(true);
    capture.ended?.();
    expect(isAudioPlaying()).toBe(false);

    await playAudio('/test/clip.wav');
    expect(isAudioPlaying()).toBe(true);
    stopAudio();
    expect(isAudioPlaying()).toBe(false);
    expect(states).toEqual([true, false, true, false]);
    unsubscribe();

    const playingWave = renderToStaticMarkup(
      createElement(SpeakerWaveSvg, { active: true, playing: true }),
    );
    expect(playingWave).toContain('data-active="true"');
    expect(playingWave).toContain('data-playing="true"');
    expect(playingWave).toContain('speaker-wave-inner');
    expect(playingWave).toContain('speaker-wave-outer');

    const mutedShakeWave = renderToStaticMarkup(
      createElement(SpeakerWaveSvg, { active: false, playing: false, mutedCueSeq: 2 }),
    );
    expect(mutedShakeWave).toContain('data-active="false"');
    expect(mutedShakeWave).toContain('speaker-mute-slash-cue');
    expect(mutedShakeWave).toContain('data-muted-cue="2"');

    const spinningReplay = renderToStaticMarkup(
      createElement(PromptReplaySvg, { active: true, playing: true }),
    );
    expect(spinningReplay).toContain('data-playing="true"');
    expect(spinningReplay).toContain('class="prompt-replay-ring"');
    expect(spinningReplay).toContain('class="prompt-replay-triangle"');

    const ms = learnerCopy('ms');
    const mutedToggleHtml = renderToStaticMarkup(
      createElement(SoundToggle, {
        sound: {
          enabled: false,
          ready: true,
          busy: false,
          error: '',
          isPlaying: false,
          mutedCueSeq: 1,
          remindMuted: vi.fn(),
          toggle: vi.fn(),
          enable: vi.fn(),
        },
        iconOnly: true,
        label: ms.sound.label,
        onLabel: ms.sound.on,
        offLabel: ms.sound.off,
        mutedNoticeLabel: ms.sound.mutedNotice,
      }),
    );
    expect(mutedToggleHtml).toContain('Bunyi disenyapkan');
    expect(mutedToggleHtml).toContain('aria-live="polite"');
  });

  it('R5: Notice hideIcon removes notice-icon and 2-option SELECT_ONE Step 1 highlights target keyword across all 18 EN & 18 BM items', () => {
    const withoutIcon = renderToStaticMarkup(
      createElement(
        Notice,
        { title: 'Try looking again', tone: 'neutral', hideIcon: true },
        'Body',
      ),
    );
    expect(withoutIcon).not.toContain('notice-icon');

    const activeIds = new Set([
      'object-recognition',
      'quantity-one-five',
      'everyday-communication',
      'social-greetings',
    ]);
    const enSelectItems = enActivities
      .filter((a) => activeIds.has(a.id))
      .flatMap((a) => a.items)
      .filter((item): item is Extract<Item, { type: 'SELECT_ONE' }> => item.type === 'SELECT_ONE');
    const msSelectItems = msActivities
      .filter((a) => activeIds.has(a.id))
      .flatMap((a) => a.items)
      .filter((item): item is Extract<Item, { type: 'SELECT_ONE' }> => item.type === 'SELECT_ONE');

    expect(enSelectItems).toHaveLength(18);
    expect(msSelectItems).toHaveLength(18);

    for (const item of [...enSelectItems, ...msSelectItems]) {
      const split = splitInstructionKeyword(item);
      expect(split.keyword.length).toBeGreaterThan(0);
      expect(split.before + split.keyword + split.after).toBe(item.instruction);
      expect(split.keyword.endsWith('.')).toBe(false);
    }

    const fallbackSplit = splitInstructionKeyword({
      id: 'custom-unmapped',
      type: 'SELECT_ONE',
      instruction: 'Point to the lantern.',
      instructionAudioUrl: '/content/custom.wav',
      choices: [
        { id: 'c1', label: 'Umbrella', imageUrl: '/a.svg' },
        { id: 'c2', label: 'Bicycle', imageUrl: '/b.svg' },
      ],
      correctChoiceId: 'c1',
    });
    expect(fallbackSplit.keyword).toBe('lantern');
    expect(fallbackSplit.before + fallbackSplit.keyword + fallbackSplit.after).toBe(
      'Point to the lantern.',
    );

    const en = learnerCopy('en');
    const ms = learnerCopy('ms');
    const step1TwoOptEn = renderToStaticMarkup(
      createElement(LearningStage, {
        item: enSelectItems[0],
        optionCount: 2,
        order: [],
        hinted: true,
        demonstrated: false,
        helpStep: 1,
        terminal: false,
        copy: en.stage,
        onChoose: vi.fn(),
        onUndo: vi.fn(),
        onCheck: vi.fn(),
        onExampleDone: vi.fn(),
      }),
    );
    expect(step1TwoOptEn).toContain('<mark class="instruction-keyword">cup</mark>');
    expect(step1TwoOptEn).toContain('Look closely at the highlighted word.');
    expect(step1TwoOptEn).not.toContain('notice-icon');

    const step1TwoOptMs = renderToStaticMarkup(
      createElement(LearningStage, {
        item: msSelectItems.find((i) => i.id === 'count-3')!,
        optionCount: 2,
        order: [],
        hinted: true,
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
    expect(step1TwoOptMs).toContain('<mark class="instruction-keyword">tiga</mark>');
    expect(step1TwoOptMs).toContain('Lihat perkataan yang diserlahkan.');
  });

  it('R6: TeacherShell consolidates displayName into S-01 trigger with fallback and places Sign out + Close inside .popover-actions', () => {
    const withDisplay = renderToStaticMarkup(
      createElement(TeacherShell, {
        onLogout: vi.fn(),
        displayName: 'Cikgu Aisyah Binti Rahman',
        username: 'aisyah',
        children: createElement('p', null, 'Body'),
      }),
    );
    expect(withDisplay).not.toContain('teacher-identity-chip');
    expect(withDisplay).toContain('data-testid="teacher-display-name"');
    expect(withDisplay).toContain('title="Cikgu Aisyah Binti Rahman"');
    expect(withDisplay).toContain('aria-label="Cikgu Aisyah Binti Rahman · Teacher session"');
    expect(withDisplay).toMatch(
      /<div class="popover-actions">[\s\S]*Sign out[\s\S]*Close[\s\S]*<\/div>/,
    );

    const fallbackToUsername = renderToStaticMarkup(
      createElement(TeacherShell, {
        onLogout: vi.fn(),
        username: 'teacher- fallback',
        children: createElement('p', null, 'Body'),
      }),
    );
    expect(fallbackToUsername).toContain('>teacher- fallback<');

    const fallbackToTeacher = renderToStaticMarkup(
      createElement(TeacherShell, {
        onLogout: vi.fn(),
        children: createElement('p', null, 'Body'),
      }),
    );
    expect(fallbackToTeacher).toContain('>Teacher<');
  });

  it('R8: BatchActivities removes top Selected students disclosure', () => {
    const s1 = fixtures.readStudent as Student;
    const s2: Student = { ...s1, id: '99999999-9999-4999-8999-999999999999', alias: 'demo second' };
    const html = renderToStaticMarkup(
      createElement(BatchActivities, { students: [s1, s2], onClose: vi.fn() }),
    );
    expect(html).toContain('Set activities for 2 students');
    expect(html).not.toContain('Selected students (2)');
  });

  it('R9: Pagination ellipsis/jump controls and MockRepository student search, multi-sort, NULLS LAST and 400 validation match backend contract', async () => {
    expect(buildPaginationItems(0, 5)).toEqual([0, 1, 2, 3, 4]);
    expect(buildPaginationItems(4, 10)).toEqual([0, 'ellipsis', 3, 4, 5, 'ellipsis', 9]);
    expect(buildPaginationItems(0, 10)).toEqual([0, 1, 2, 3, 'ellipsis', 9]);
    expect(buildPaginationItems(9, 10)).toEqual([0, 'ellipsis', 6, 7, 8, 9]);

    const paginationHtml = renderToStaticMarkup(
      createElement(Pagination, {
        page: 4,
        pageSize: 10,
        total: 100,
        position: 'top',
        onPage: vi.fn(),
        onPageSize: vi.fn(),
      }),
    );
    expect(paginationHtml).toContain('pagination--top');
    expect(paginationHtml).toContain('10 per page');
    expect(paginationHtml).toContain('20 per page');
    expect(paginationHtml).toContain('50 per page');
    expect(paginationHtml).toContain('aria-current="page"');
    expect(paginationHtml).toContain('Go to page');
    expect(paginationHtml).toContain('>Go<');

    const repo = new MockRepository(false);
    await repo.dispatch(
      'login',
      new Request('http://localhost/api/v1/auth/login', {
        method: 'POST',
        headers: { 'X-CSRF-TOKEN': repo.state.csrf, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'teacher', password: 'password123' }),
      }),
      {},
    );
    const postStudent = async (alias: string) => {
      const res = await repo.dispatch(
        'createStudent',
        new Request('http://localhost/api/v1/students', {
          method: 'POST',
          headers: { 'X-CSRF-TOKEN': repo.state.csrf, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            alias,
            avatarKey: fixtures.readStudent.avatarKey,
            settings: fixtures.readStudent.settings,
          }),
        }),
        {},
      );
      return res.body as Student;
    };

    const zara = await postStudent('demo zara_100%');
    const adam = await postStudent('demo adam');

    // Attach confirmed attempt activity timestamps to adam (newer) and seeded student (older), leaving zara null
    const seededId = fixtures.readStudent.id;
    repo.state.attempts['a1'] = {
      ...(fixtures.readAttempt as DTO['AttemptDetail']),
      occurredAt: '2026-12-01T10:00:00Z',
      receipt: {
        ...(fixtures.readAttempt as DTO['AttemptDetail']).receipt,
        attemptId: '11111111-1111-4111-8111-111111111111',
        studentId: seededId,
      },
    };
    repo.state.attempts['a2'] = {
      ...(fixtures.readAttempt as DTO['AttemptDetail']),
      occurredAt: '2026-12-05T10:00:00Z',
      receipt: {
        ...(fixtures.readAttempt as DTO['AttemptDetail']).receipt,
        attemptId: '22222222-2222-4222-8222-222222222222',
        studentId: adam.id,
      },
    };

    const list = async (qs: string) =>
      (
        await repo.dispatch(
          'listStudents',
          new Request('http://localhost/api/v1/students' + qs),
          {},
        )
      ).body as DTO['StudentPage'];

    // Literal wildcard search
    const wildcardSearch = await list('?q=_100%25');
    expect(wildcardSearch.total).toBe(1);
    expect(wildcardSearch.items[0].id).toBe(zara.id);

    // Alias ascending (includes case-insensitive match on seeded "Demo 01")
    const aliasAsc = await list('?sortBy=alias&sortDir=asc&q=demo');
    expect(aliasAsc.items.map((s) => s.alias)).toEqual(['Demo 01', 'demo adam', 'demo zara_100%']);

    // lastActivityAt desc & asc both keep NULLS LAST
    const activityDesc = await list('?sortBy=lastActivityAt&sortDir=desc');
    expect(activityDesc.items[0].id).toBe(adam.id);
    expect(activityDesc.items[0].lastActivityAt).toBe('2026-12-05T10:00:00Z');
    expect(activityDesc.items[1].id).toBe(seededId);
    expect(activityDesc.items[2].id).toBe(zara.id);
    expect(activityDesc.items[2].lastActivityAt).toBeUndefined();

    const activityAsc = await list('?sortBy=lastActivityAt&sortDir=asc');
    expect(activityAsc.items[0].id).toBe(seededId);
    expect(activityAsc.items[1].id).toBe(adam.id);
    expect(activityAsc.items[2].id).toBe(zara.id);

    // 400 rejection on >40 chars or invalid sortBy/sortDir
    await expect(list('?q=' + 'a'.repeat(41))).rejects.toMatchObject({
      status: 400,
      code: 'MALFORMED_REQUEST',
    } satisfies Partial<MockProblem>);
    await expect(list('?sortBy=invalid')).rejects.toMatchObject({
      status: 400,
      code: 'MALFORMED_REQUEST',
    } satisfies Partial<MockProblem>);
    await expect(list('?sortDir=sideways')).rejects.toMatchObject({
      status: 400,
      code: 'MALFORMED_REQUEST',
    } satisfies Partial<MockProblem>);
  });
});
