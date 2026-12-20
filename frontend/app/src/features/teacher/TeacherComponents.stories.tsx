import type { Meta, StoryObj } from '@storybook/react-vite';
import { PageFrame } from '../../components/PageFrame';
import { Button } from '../../components/Button';
import { ActivityRow } from '../shared/ActivityPresentation';
import { Checklist, Stepper } from './HandoffPresentation';
import { Notice } from '../../components/primitives/Notice';
import { Panel } from '../../components/primitives/Panel';
import { SettingsSummary } from '../shared/SettingsSummary';
import { activities, settings } from '../../../.storybook/fixtures';

const meta = { title: 'PPDK/Components', parameters: { layout: 'fullscreen' } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
export const Cmp03HandoffStepper: Story = {
  render: () => (
    <PageFrame className="teacher-main stack">
      <Stepper step={1} />
      <Stepper step={2} />
    </PageFrame>
  ),
};

export const Cmp04ReadinessChecklist: Story = {
  render: () => (
    <PageFrame className="teacher-main">
      <Panel title="Device checks">
        <Checklist
          checks={[
            { label: 'Resources', state: 'checking', detail: '8 of 20 verified' },
            { label: 'Storage', state: 'ready', detail: 'Storage ready' },
            { label: 'Learning lock', state: 'waiting' },
            {
              label: 'Media',
              state: 'failed',
              detail: 'Required audio could not decode. Retry this check.',
            },
          ]}
        />
      </Panel>
    </PageFrame>
  ),
};

export const Cmp05FrozenActivities: Story = {
  render: () => (
    <PageFrame className="teacher-main">
      <Panel title="Frozen activities">
        {activities.map((activity, index) => (
          <ActivityRow activity={activity} index={index} key={activity.id}>
            <Button variant="secondary" aria-label={`Preview ${activity.title}`}>
              Preview
            </Button>
          </ActivityRow>
        ))}
      </Panel>
    </PageFrame>
  ),
};

export const Cmp06FrozenSettings: Story = {
  render: () => (
    <PageFrame className="teacher-main two-column">
      <Panel title="This learning session">
        <SettingsSummary settings={settings} />
      </Panel>
      <Panel title="Another frozen configuration">
        <SettingsSummary
          settings={{
            optionCount: 3,
            soundEnabled: true,
            celebrationEnabled: true,
            rewardKind: 'LEAF',
            language: 'ms',
          }}
        />
      </Panel>
    </PageFrame>
  ),
};

export const Cmp03PreparationStates: Story = {
  render: () => (
    <PageFrame className="teacher-main stack">
      {['Waiting', 'Checking', 'Ready', 'Checking session'].map((label, index) => (
        <Panel title={label} key={label}>
          <Stepper step={index < 2 ? 1 : 2} />
          <Notice title={label} tone={index === 2 ? 'success' : 'info'}>
            {index === 3
              ? 'No success is confirmed until the original session is verified.'
              : 'Preparation status supplied by the controller.'}
          </Notice>
        </Panel>
      ))}
    </PageFrame>
  ),
};

export const Cmp04ChecklistStates: Story = {
  render: () => (
    <PageFrame className="teacher-main stack">
      {(['waiting', 'checking', 'ready', 'failed'] as const).map((state) => (
        <Panel title={state} key={state}>
          <Checklist
            checks={['Resources', 'Storage', 'Learning lock', 'Media'].map((label) => ({
              label,
              state,
              detail:
                state === 'failed'
                  ? 'This check did not finish. Original records are kept.'
                  : state,
            }))}
          />
          {state === 'failed' && <Button variant="secondary">Retry this check</Button>}
        </Panel>
      ))}
      <Notice title="Unavailable" tone="neutral">
        This device has not checked readiness. Unknown is not a successful check.
      </Notice>
    </PageFrame>
  ),
};

export const Cmp06NextHandoverNotice: Story = {
  render: () => (
    <PageFrame className="teacher-main">
      <SettingsSummary settings={settings} />
      <Notice title="Changes apply next time" tone="info">
        This learning session keeps its original settings.
      </Notice>
    </PageFrame>
  ),
};
