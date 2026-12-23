import type { Meta, StoryObj } from '@storybook/react-vite';
import { PageFrame } from '../../components/PageFrame';
import { Button } from '../../components/Button';
import { ActivityRow } from '../shared/ActivityPresentation';
import { Notice } from '../../components/primitives/Notice';
import { Panel } from '../../components/primitives/Panel';
import { SettingsSummary } from '../shared/SettingsSummary';
import { KioskAskTeacherCard, KioskStandby } from '../learning/KioskChrome';
import { activities, noAction, settings } from '../../../.storybook/fixtures';

const meta = { title: 'PPDK/Components', parameters: { layout: 'fullscreen' } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Cmp03HandoffStepper: Story = {
  render: () => (
    <PageFrame className="learner-main">
      <KioskStandby deviceLabel="Tablet 1" online />
    </PageFrame>
  ),
};

export const Cmp04ReadinessChecklist: Story = {
  render: () => (
    <PageFrame className="learner-main">
      <KioskAskTeacherCard
        locale="en"
        studentAlias="Demo learner 01"
        helpRequest={{ status: 'ACKNOWLEDGED' }}
        busy={false}
        onContinueLearning={noAction}
      />
    </PageFrame>
  ),
};

export const Cmp05FrozenActivities: Story = {
  render: () => (
    <PageFrame className="teacher-main">
      <Panel title="Planned activities">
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
      {['Standby', 'Preparing', 'Active', 'Needs help'].map((label, index) => {
        let tone: 'info' | 'success' | 'warning' = 'info';
        if (index === 2) tone = 'success';
        else if (index === 3) tone = 'warning';
        return (
          <Panel title={label} key={label}>
            <Notice title={label} tone={tone}>
              {index === 3
                ? 'Student tapped Ask teacher on the paired classroom tablet.'
                : 'Live tablet status synchronized from the classroom event stream.'}
            </Notice>
          </Panel>
        );
      })}
    </PageFrame>
  ),
};

export const Cmp04ChecklistStates: Story = {
  render: () => (
    <PageFrame className="teacher-main stack">
      {(['Standby', 'Downloading bundle', 'Active stage', 'Releasing'] as const).map((state) => (
        <Panel title={state} key={state}>
          <Notice title={state} tone={state === 'Active stage' ? 'success' : 'info'}>
            Tablet status reported to the teacher’s Classroom monitor grid.
          </Notice>
        </Panel>
      ))}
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
