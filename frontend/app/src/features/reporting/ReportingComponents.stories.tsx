import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { PageFrame } from '../../components/PageFrame';
import { Button } from '../../components/Button';
import { Identity } from '../shared/Identity';
import { Notice } from '../../components/primitives/Notice';
import { Panel } from '../../components/primitives/Panel';
import { ReportFilter } from '../../components/ReportFilter';
import { ReportMetrics } from '../../components/ReportMetrics';
import { AttemptList } from '../../components/AttemptList';
import { DeviceSyncStatus } from '../../components/DeviceSyncStatus';
import { defaultFilter, type ReportFilter as Filter } from './filters';
import { type DTO } from '../../api/types';
import { activities, summary, noAction, fixtures } from '../../../.storybook/fixtures';

const meta = { title: 'PPDK/Components', parameters: { layout: 'fullscreen' } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
function FilterHost({ initialOpen = false }: { initialOpen?: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  const [filter, setFilter] = useState<Filter>(defaultFilter);
  return (
    <PageFrame className="teacher-main">
      <Identity title="Progress" alias="Demo learner 01">
        <Button onClick={() => setOpen(true)}>Filters</Button>
      </Identity>
      <p>
        Applied period:{' '}
        {filter.range === 'custom'
          ? `${filter.start} – ${filter.end} (UTC+8)`
          : { '7': 'Last 7 days', '30': 'Last 30 days', all: 'All dates' }[filter.range]}{' '}
        · {filter.activityId || 'All activities'}
      </p>
      {open && (
        <ReportFilter
          applied={filter}
          catalog={activities}
          onApply={(value) => {
            setFilter(value);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </PageFrame>
  );
}

export const Cmp12ReportFilter: Story = { render: () => <FilterHost /> };

export const Cmp13ReportMetrics: Story = {
  render: () => (
    <PageFrame className="teacher-main">
      <ReportMetrics summary={summary} />
    </PageFrame>
  ),
};

export const Cmp13ZeroDenominator: Story = {
  render: () => (
    <PageFrame className="teacher-main">
      <ReportMetrics
        summary={{
          ...summary,
          counts: Object.fromEntries(
            Object.keys(summary.counts).map((key) => [key, 0]),
          ) as DTO['Counts'],
          completedCount: 0,
          finishedWithSkipsCount: 0,
          endedEarlyCount: 0,
          rewardCount: 0,
          completionRate: null,
          firstCorrectRate: null,
          responseCoverage: null,
          resolutionRate: null,
          plannedActivityCount: 0,
          completedActivityCount: 0,
          unstartedActivityCount: 0,
          sessionCompletionRate: null,
        }}
      />
    </PageFrame>
  ),
};

export const Cmp14AttemptList: Story = {
  render: () => (
    <PageFrame className="teacher-main">
      <Panel title="Attempts (confirmed results only)">
        <AttemptList
          items={fixtures.listAttempts.items as DTO['AttemptListItem'][]}
          catalog={activities}
          onQuickView={noAction}
        />
      </Panel>
    </PageFrame>
  ),
};

export const Cmp16DeviceSync: Story = {
  render: () => (
    <PageFrame className="teacher-main">
      <Identity
        title="This device’s sync"
        subtitle="Review open device sessions and upload saved practices."
      />
      <DeviceSyncStatus
        counts={{ pending: 2, sending: 1, synced: 3, needs_auth: 1, conflict: 1, invalid: 1 }}
      />
    </PageFrame>
  ),
};

export const Cmp12OpenDraft: Story = { render: () => <FilterHost initialOpen /> };

export const Cmp16Unknown: Story = {
  render: () => (
    <PageFrame className="teacher-main">
      <Identity title="This device’s sync" subtitle="Current teacher · All dates" />
      <Notice title="Local status: Unknown" tone="warning" action={<Button>Retry status</Button>}>
        Local records could not be read. No count is assumed to be zero.
      </Notice>
    </PageFrame>
  ),
};
