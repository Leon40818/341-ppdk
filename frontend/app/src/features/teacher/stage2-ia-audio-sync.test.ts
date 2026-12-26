import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeviceSyncStatus } from '../../components/DeviceSyncStatus';
import { QuickActivityPreview } from '../../components/QuickActivityPreview';
import { ReportMetrics } from '../../components/ReportMetrics';
import { SegmentedToggle } from '../../components/primitives/SegmentedToggle';
import { TeacherShell } from '../../components/TeacherShell';
import { KioskAskTeacherCard } from '../learning/KioskChrome';
import { LearningStage, LearningSupports } from '../learning/LearningStage';
import { learnerCopy } from '../learning/learner-copy';
import { DetailContent, QuickContent } from '../reporting/AttemptDetail';
import { ActivitySelection } from './PlanEditor';
import { ProfilePanels } from './ProfilePresentation';
import { StudentEditor } from './StudentEditor';
import content from '../../mocks/activities.json';
import fixtures from '../../mocks/fixtures.json';
import type { Activity, DTO, Student } from '../../api/types';

const activities = content.activities as Activity[];

describe('Stage 2 Two-Column IA, Unified Sync, Preview Bar, Auto-Audio Speaker, QuickView & De-Cluttering', () => {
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
    vi.unstubAllGlobals();
  });

  it('ActivitySelection renders two-column workspace without inline language filter clutter (#8, #10)', () => {
    const catalog = fixtures.listActivities as DTO['ActivityCatalog'];
    const html = renderToStaticMarkup(
      createElement(ActivitySelection, {
        entries: [{ activityId: catalog.items[0].id, activityVersion: catalog.items[0].version }],
        catalog,
        onChange: vi.fn(),
        children: createElement('div', { className: 'task-action-bar' }, 'Save bar'),
      }),
    );
    expect(html).toContain('class="plan-workspace-grid"');
    expect(html).toContain('class="plan-column-available"');
    expect(html).toContain('class="stack plan-column-selected"');
    expect(html).not.toContain('Preview available activities by language');
    expect(html).toContain('Save bar');
  });

  it('ProfilePanels renders balanced two-column layout and removes duplicate View progress CTA (#14)', () => {
    const student = fixtures.readStudent as Student;
    const plan = fixtures.readPlan as DTO['Plan'];
    const catalog = fixtures.listActivities as DTO['ActivityCatalog'];
    const html = renderToStaticMarkup(
      createElement(ProfilePanels, {
        student,
        studentId: student.id,
        data: { plan, catalog },
        onEdit: vi.fn(),
        onAssignTablet: vi.fn(),
      }),
    );
    expect(html).toContain('class="profile-panels profile-columns"');
    expect(html).toContain('Learning supports');
    expect(html).toContain('Next session activities');
    expect(html).toContain('Assign to tablet');
    expect(html).not.toContain('View progress');
    expect(html).not.toContain('keeps its frozen activities and settings');
  });

  it('LearningStage renders inline borderless speaker button on h1 row and declutters LearningSupports (#12)', () => {
    const en = learnerCopy('en');
    const ms = learnerCopy('ms');

    const enStage = renderToStaticMarkup(
      createElement(LearningStage, {
        item: activities[0].items[0],
        optionCount: 3,
        order: [],
        hinted: false,
        demonstrated: false,
        terminal: false,
        sound: true,
        replayLabel: en.supports.replay,
        turnOnAndReplayLabel: en.supports.turnOnAndReplay,
        onReplay: vi.fn(),
        onEnableAndReplay: vi.fn(),
        onChoose: vi.fn(),
        onUndo: vi.fn(),
        onCheck: vi.fn(),
        onExampleDone: vi.fn(),
      }),
    );
    expect(enStage).toContain('class="learner-instruction-row"');
    expect(enStage).toContain('class="learner-instruction"');
    expect(enStage).toContain('class="instruction-speaker-button"');
    expect(enStage).toContain('aria-label="Replay"');
    expect(enStage).toContain('data-sound-active="true"');
    expect(enStage).toContain('class="prompt-replay-svg"');
    expect(enStage).not.toContain('class="speaker-wave-svg"');

    const onReplay = vi.fn();
    const onMutedReplay = vi.fn();
    const onEnableAndReplay = vi.fn();
    const mutedMsStage = renderToStaticMarkup(
      createElement(LearningStage, {
        item: activities.find((a) => a.locale === 'ms')!.items[0],
        optionCount: 3,
        order: [],
        hinted: false,
        demonstrated: false,
        terminal: false,
        sound: false,
        replayLabel: ms.supports.replay,
        turnOnAndReplayLabel: ms.supports.turnOnAndReplay,
        onReplay,
        onMutedReplay,
        onEnableAndReplay,
        onChoose: vi.fn(),
        onUndo: vi.fn(),
        onCheck: vi.fn(),
        onExampleDone: vi.fn(),
      }),
    );
    expect(mutedMsStage).toContain('aria-label="Ulang"');
    expect(mutedMsStage).not.toContain('Hidupkan bunyi');
    expect(mutedMsStage).toContain('data-sound-active="false"');
    expect(mutedMsStage).not.toContain('disabled=""');

    const supportsHtml = renderToStaticMarkup(
      createElement(LearningSupports, {
        copy: en.supports,
        onHelp: vi.fn(),
        onBreak: vi.fn(),
      }),
    );
    expect(supportsHtml).toContain('>Help<');
    expect(supportsHtml).toContain('>Break<');
    expect(supportsHtml).not.toContain('Replay');
    expect(supportsHtml).not.toContain('Ask teacher');

    const fourButtonHtml = renderToStaticMarkup(
      createElement(LearningSupports, {
        copy: ms.supports,
        skipLabel: ms.attempt.skipQuestion,
        onHelp: vi.fn(),
        onAskTeacher: vi.fn(),
        onBreak: vi.fn(),
        onSkip: vi.fn(),
      }),
    );
    expect(fourButtonHtml).toContain('learner-support--four');
    expect(fourButtonHtml).toContain('learner-support-teacher');
    expect(fourButtonHtml).toContain('>Minta bantuan<');
    expect(fourButtonHtml).toContain('>Minta bantuan guru<');
    expect(fourButtonHtml).toContain('>Rehat<');
    expect(fourButtonHtml).toContain('>Langkau soalan ini<');

    const sliderHtml = renderToStaticMarkup(
      createElement(SegmentedToggle<'2' | '3'>, {
        ariaLabel: 'Preview choices',
        value: '2',
        options: [
          { value: '2', label: '2', ariaLabel: 'Preview with 2 choices' },
          { value: '3', label: '3', ariaLabel: 'Preview with 3 choices' },
        ],
        onChange: vi.fn(),
      }),
    );
    expect(sliderHtml).toContain('role="group"');
    expect(sliderHtml).toContain('aria-label="Preview choices"');
    expect(sliderHtml).toContain('--segmented-index:0');
    expect(sliderHtml).toContain('segmented-slider-thumb');
    expect(sliderHtml).toContain('aria-pressed="true"');
  });

  it('QuickContent, DetailContent, DeviceSyncStatus, QuickActivityPreview & shell strip defensive jargon (#9, #11, #15, #16)', () => {
    const detail = fixtures.readAttempt as DTO['AttemptDetail'];
    const quickHtml = renderToStaticMarkup(createElement(QuickContent, { detail }));
    expect(quickHtml).toContain('class="quick-view-hero"');
    expect(quickHtml).toContain('class="quick-view-stats"');
    expect(quickHtml).toContain('class="quick-view-items"');
    expect(quickHtml).not.toContain('UTC+8');
    expect(quickHtml).not.toContain('Confirmed practice. Full detail contains');

    const fullDetailHtml = renderToStaticMarkup(createElement(DetailContent, { detail }));
    expect(fullDetailHtml).toContain('Session details');
    expect(fullDetailHtml).not.toContain('Adult assistance: Unknown');
    expect(fullDetailHtml).not.toContain('Provenance');

    const syncStatusHtml = renderToStaticMarkup(
      createElement(DeviceSyncStatus, {
        counts: { pending: 1, sending: 0, synced: 2, needs_auth: 0, conflict: 0, invalid: 0 },
        activeSessionCount: 2,
      }),
    );
    expect(syncStatusHtml).toContain('2 open sessions on this device');
    expect(syncStatusHtml).not.toContain('Only this browser, for this teacher');

    const quickPreviewHtml = renderToStaticMarkup(
      createElement(QuickActivityPreview, { activity: activities[0] }),
    );
    expect(quickPreviewHtml).not.toContain('No personal records or rewards saved');

    const shellHtml = renderToStaticMarkup(
      createElement(TeacherShell, {
        onLogout: vi.fn(),
        displayName: 'Cikgu Farah',
        username: 'farah',
        children: createElement('p', null, 'Main body'),
      }),
    );
    expect(shellHtml).toContain('Classroom workspace');
    expect(shellHtml).not.toContain('Mock prototype');
    expect(shellHtml).not.toContain('This browser only');

    const editorHtml = renderToStaticMarkup(
      createElement(StudentEditor, { onClose: vi.fn(), onSaved: vi.fn() }),
    );
    expect(editorHtml).not.toContain('Use a virtual alias only');

    const summary = fixtures.readSummary as DTO['Summary'];
    const metricsHtml = renderToStaticMarkup(createElement(ReportMetrics, { summary }));
    expect(metricsHtml).not.toContain('not a measure of mastery');
    expect(metricsHtml).not.toContain('adult assistance is unknown');

    const askHtml = renderToStaticMarkup(
      createElement(KioskAskTeacherCard, {
        locale: 'en',
        helpRequest: { status: 'OPEN' },
        busy: false,
        onContinueLearning: vi.fn(),
      }),
    );
    expect(askHtml).toContain('Your teacher has been notified');
    expect(askHtml).not.toContain('type="password"');
  });
});
