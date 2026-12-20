import type { Settings } from '../../api/types';
import { Icon } from '../../components/Icon';

export function SettingsSummary({
  settings,
  basis = 'This learning session',
  variant = 'detail',
}: {
  settings: Settings;
  basis?: string;
  variant?: 'detail' | 'compact';
}) {
  const compact = variant === 'compact';
  const sound = settings.soundEnabled ? 'On' : 'Off';
  const celebration = settings.celebrationEnabled ? 'On' : 'Off';
  const languageCode = settings.language === 'ms' ? 'ms' : 'en';
  const languageText = languageCode === 'ms' ? 'Bahasa Melayu (BM)' : 'English (EN)';
  const compactLanguageText = languageCode === 'ms' ? 'BM · Bahasa Melayu' : 'EN · English';
  return (
    <div>
      {!compact && <p className="eyebrow">{basis}</p>}
      <dl
        className={'settings-summary' + (compact ? ' settings-summary--compact' : '')}
        aria-label={compact ? basis : undefined}
      >
        <div>
          <dt>
            <Icon name="student" />
            <span className="settings-summary-term">Language</span>
          </dt>
          <dd>{compact ? compactLanguageText : languageText}</dd>
        </div>
        <div>
          <dt>
            <Icon name="menu" />
            <span className="settings-summary-term">Options</span>
          </dt>
          <dd>
            {settings.optionCount} options
            {!compact && <small>(sorting always uses 3 cards)</small>}
          </dd>
        </div>
        <div>
          <dt>
            <Icon name={settings.soundEnabled ? 'sound' : 'sound-off'} />
            <span className="settings-summary-term">Sound</span>
          </dt>
          <dd>{compact ? `Sound ${sound.toLowerCase()}` : sound}</dd>
        </div>
        <div>
          <dt>
            <Icon name="celebration" />
            <span className="settings-summary-term">Celebration</span>
          </dt>
          <dd>{compact ? `Celebration ${celebration.toLowerCase()}` : celebration}</dd>
        </div>
        <div>
          <dt>
            <Icon name={settings.rewardKind === 'LEAF' ? 'leaf' : 'star'} />
            <span className="settings-summary-term">Reward</span>
          </dt>
          <dd>{settings.rewardKind === 'LEAF' ? 'Leaf' : 'Star'}</dd>
        </div>
      </dl>
      {compact && <p className="settings-summary-note">Sorting activities always use 3 cards.</p>}
    </div>
  );
}
