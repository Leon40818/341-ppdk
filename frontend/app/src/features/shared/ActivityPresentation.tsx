import type { ReactNode } from 'react';
import type { Activity, DTO } from '../../api/types';
import { ActivityCoverSvg } from './ActivityArtwork';

export function localeBadge(locale?: string): 'EN' | 'BM' {
  return locale === 'ms' ? 'BM' : 'EN';
}

export function localeLabel(locale?: string): string {
  return locale === 'ms' ? 'Bahasa Melayu' : 'English';
}

export function ActivityThumbnail({
  activity,
  variant = 'compact',
}: {
  activity: Pick<Activity, 'id' | 'type'>;
  variant?: 'compact' | 'cover';
}) {
  return (
    <span
      className={`activity-thumbnail ${variant === 'cover' ? 'activity-cover' : ''}`}
      aria-hidden="true"
    >
      <ActivityCoverSvg activity={activity} variant={variant} />
    </span>
  );
}
export type ActivityRowInput = Omit<DTO['ActivitySummary'], 'availableLocales'> & {
  availableLocales?: ('en' | 'ms')[];
};

export function ActivityRow({
  activity,
  children,
  index,
}: {
  activity: ActivityRowInput;
  children?: ReactNode;
  index?: number;
}) {
  const badge = localeBadge(activity.locale);
  const language = localeLabel(activity.locale);
  const bilingual =
    activity.availableLocales?.includes('en') && activity.availableLocales?.includes('ms');
  return (
    <div className="activity-row">
      {index !== undefined && <span className="step-number">{index + 1}</span>}
      <ActivityThumbnail activity={activity} />
      <div className="grow">
        <div className="activity-row-heading">
          <h3>{activity.title}</h3>
          <span className="badge locale-badge" aria-label={`Language: ${language}`}>
            {badge}
          </span>
          {bilingual && (
            <span className="badge" aria-label="Available in English and Bahasa Melayu">
              EN · BM
            </span>
          )}
        </div>
        <p className="muted">
          Version {activity.version} · {activity.itemCount} items · {language} ·{' '}
          {activity.type === 'ORDER_STEPS' ? 'Put in order' : 'Choose a picture'}
        </p>
      </div>
      {children}
    </div>
  );
}
