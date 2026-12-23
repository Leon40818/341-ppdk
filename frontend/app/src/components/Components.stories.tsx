import type { Meta, StoryObj } from '@storybook/react-vite';
import { PageFrame } from './PageFrame';
import { Button } from './Button';
import { TeacherShell } from './TeacherShell';
import { ActivityRow } from '../features/shared/ActivityPresentation';
import { Popover } from './primitives/overlays';
import { Identity } from '../features/shared/Identity';
import { Notice } from './primitives/Notice';
import { Panel } from './primitives/Panel';
import { SettingsSummary } from '../features/shared/SettingsSummary';
import { activities, settings, noAction } from '../../.storybook/fixtures';

const meta = { title: 'PPDK/Components', parameters: { layout: 'fullscreen' } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function ClassroomDispatchHost() {
  return (
    <TeacherShell active="Classroom" classroomHelpCount={1} onLogout={noAction}>
      <div className="breadcrumb">
        <a href="#students">Students</a>
        <span>Demo learner 01</span>
        <span>Classroom tablets</span>
      </div>
      <Identity title="Classroom tablets" alias="Demo learner 01" avatarKey="AVATAR_1" />
      <div className="two-column">
        <Panel title="Planned activities">
          {activities.slice(0, 2).map((activity, index) => (
            <ActivityRow key={activity.id} activity={activity} index={index}>
              <Popover label="Preview">
                <p>{activity.items[0].instruction}</p>
                <p>Read only · No records saved</p>
              </Popover>
            </ActivityRow>
          ))}
        </Panel>
        <Panel title="Learning supports">
          <SettingsSummary settings={settings} />
          <div className="actions">
            <Popover label="Review settings">
              <SettingsSummary settings={settings} />
            </Popover>
          </div>
        </Panel>
      </div>
      <div className="section-gap">
        <Panel title="Paired student tablet">
          <Notice title="Tablet 1 · Online and ready" tone="success">
            Activities download automatically on the paired student tablet when dispatched.
          </Notice>
        </Panel>
      </div>
      <div className="actions between">
        <Button variant="secondary">Back</Button>
        <Button>Assign to tablet</Button>
      </div>
    </TeacherShell>
  );
}

export const Cmp01TeacherShell: Story = { render: () => <ClassroomDispatchHost /> };

export const Cmp02IdentityHeader: Story = {
  render: () => (
    <PageFrame className="teacher-main">
      <Identity title="Classroom dispatch" alias="Demo learner 01" avatarKey="AVATAR_1" />
      <Identity title="Progress" alias={'A virtual learner alias of forty letters!'} />
    </PageFrame>
  ),
};

export const Cmp01ActivitiesActive: Story = {
  render: () => (
    <TeacherShell active="Activities" onLogout={noAction}>
      <Identity title="Activity library" />
      <p>Active navigation and the same account menu.</p>
    </TeacherShell>
  ),
};

export const Cmp01SyncActive: Story = {
  render: () => (
    <TeacherShell active="Sync" onLogout={noAction}>
      <Identity title="This device’s sync" />
      <p>Current teacher · All dates · Other devices unknown</p>
    </TeacherShell>
  ),
};

export const Cmp02IdentityStates: Story = {
  render: () => (
    <PageFrame className="teacher-main stack">
      {['Current profile', 'This learning session', 'Archived · Read-only history'].map((label) => (
        <Panel title={label} key={label}>
          <Identity title="Demo learner 01" alias="A virtual learner alias of forty letters!" />
          <p>Saved profile changes apply to the next session.</p>
        </Panel>
      ))}
    </PageFrame>
  ),
};
