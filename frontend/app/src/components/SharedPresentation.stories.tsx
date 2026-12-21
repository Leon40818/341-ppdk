import type { Meta, StoryObj } from '@storybook/react-vite';
import { PageFrame } from './PageFrame';
import { Icon } from './Icon';
import { Artwork } from './Artwork';
import { Notice } from './primitives/Notice';
import { PasswordInput } from './primitives/PasswordInput';
import { ActivityThumbnail } from '../features/shared/ActivityPresentation';
import { activities } from '../../.storybook/fixtures';

const meta = { title: 'Shared presentation', parameters: { layout: 'fullscreen' } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const InputIcons: Story = {
  render: () => (
    <PageFrame className="teacher-main">
      <div className="field">
        <label htmlFor="icon-username">Username</label>
        <div className="input-with-icon">
          <span className="input-icon" aria-hidden="true">
            <Icon name="student" />
          </span>
          <input id="icon-username" defaultValue="teacher-with-a-long-username" />
        </div>
      </div>
      <div className="field">
        <label htmlFor="icon-password">Password</label>
        <PasswordInput id="icon-password" defaultValue="virtual-preview-only" />
      </div>
    </PageFrame>
  ),
};

export const Covers: Story = {
  render: () => (
    <PageFrame className="teacher-main">
      <div className="catalog-grid">
        {activities.map((activity) => (
          <section className="panel" key={activity.id}>
            <ActivityThumbnail activity={activity} variant="cover" />
            <h2>{activity.title}</h2>
          </section>
        ))}
      </div>
      <ActivityThumbnail activity={activities[0]} />
    </PageFrame>
  ),
};

export const ImageFailure: Story = {
  render: () => (
    <PageFrame className="teacher-main">
      <div className="stack">
        <Notice title="Reconnect to prepare this device" tone="warning">
          Your settings are still here. Reconnect and retry the checks.
        </Notice>
        <Artwork assetId="cup" size={144} alt="Cup picture unavailable" />
      </div>
    </PageFrame>
  ),
};
