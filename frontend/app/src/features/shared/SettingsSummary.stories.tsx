import type { Meta, StoryObj } from '@storybook/react-vite';
import { SettingsSummary } from './SettingsSummary';
import { settings } from '../../../.storybook/fixtures';

const meta = {
  title: 'PPDK/Settings Summary',
  component: SettingsSummary,
  args: { settings },
} satisfies Meta<typeof SettingsSummary>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Detail: Story = {};
export const Compact: Story = { args: { variant: 'compact' } };
export const CompactEnabled: Story = {
  args: {
    variant: 'compact',
    settings: {
      optionCount: 3,
      soundEnabled: true,
      celebrationEnabled: true,
      rewardKind: 'LEAF',
      language: 'en',
    },
  },
};
