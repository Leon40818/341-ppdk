import { ErrorDetails } from '../../components/ErrorDetails';
import { useState } from 'react';
import { api } from '../../api/client';
import { useQuery } from '../../api/useQuery';
import { Button } from '../../components/Button';
import { ActivityThumbnail, Identity, Notice, Panel, Popover } from '../../components/ui';
import { localeBadge, localeLabel } from '../shared/ActivityPresentation';
import { QuickPreview } from './QuickPreview';
export function Catalog() {
  const [locale, setLocale] = useState<'en' | 'ms'>(() =>
    new URLSearchParams(location.search).get('locale') === 'ms' ? 'ms' : 'en',
  );
  const [type, setType] = useState('ALL');
  const result = useQuery('catalog:' + locale, () => api.activities(locale));
  function switchLocale(nextLocale: 'en' | 'ms') {
    setLocale(nextLocale);
    const params = new URLSearchParams(location.search);
    params.set('locale', nextLocale);
    history.replaceState(history.state, '', location.pathname + '?' + params.toString());
  }
  const items = result.data?.items.filter((a) => type === 'ALL' || a.type === type);
  return (
    <>
      <Identity
        title="Activity library"
        subtitle="Explore bilingual curriculum activities in English or Bahasa Melayu."
      >
        <Popover label="Filter activities" surfaceId="S-05">
          <div className="stack">
            <label>
              Activity type
              <select value={type} onChange={(e) => setType(e.target.value)}>
                <option value="ALL">All types</option>
                <option value="SELECT_ONE">Choose a picture</option>
                <option value="ORDER_STEPS">Put in order</option>
              </select>
            </label>
            <label>
              Preview language
              <select
                value={locale}
                onChange={(e) => switchLocale(e.target.value === 'ms' ? 'ms' : 'en')}
              >
                <option value="en">English (EN)</option>
                <option value="ms">Bahasa Melayu (BM)</option>
              </select>
            </label>
            <Button
              variant="quiet"
              onClick={() => {
                setType('ALL');
                switchLocale('en');
              }}
            >
              Reset filters
            </Button>
            <p>{items?.length ?? '—'} matching activities</p>
          </div>
        </Popover>
      </Identity>
      <div className="locale-filter" role="group" aria-label="Preview curriculum language">
        {(
          [
            ['en', 'English (EN)'],
            ['ms', 'Bahasa Melayu (BM)'],
          ] as const
        ).map(([value, label]) => (
          <Button
            key={value}
            variant="quiet"
            aria-pressed={locale === value}
            onClick={() => switchLocale(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      {result.loading && <p role="status">Loading activities…</p>}
      {result.error && (
        <Notice
          tone="danger"
          title="Library unavailable"
          action={<Button onClick={result.reload}>Retry</Button>}
        >
          <ErrorDetails error={result.error} />
        </Notice>
      )}
      <div className="catalog-grid">
        {items?.map((activity) => (
          <Panel key={activity.id} className="activity-card">
            <ActivityThumbnail activity={activity} variant="cover" />
            <div className="activity-card-meta">
              <span className="eyebrow">
                {activity.type === 'ORDER_STEPS' ? 'PUT IN ORDER' : 'CHOOSE ONE'}
              </span>
              <span
                className="badge locale-badge"
                aria-label={`Language: ${localeLabel(activity.locale)}`}
              >
                {localeBadge(activity.locale)}
              </span>
              <span className="badge" aria-label="Available in English and Bahasa Melayu">
                EN · BM
              </span>
            </div>
            <h2 lang={activity.locale === 'ms' ? 'ms' : undefined}>{activity.title}</h2>
            <p className="muted">
              {activity.itemCount} questions · {localeLabel(activity.locale)}
            </p>
            <Popover label={`Preview ${activity.title}`} surfaceId="S-06">
              <QuickPreview activityId={activity.id} version={activity.version} locale={locale} />
            </Popover>
          </Panel>
        ))}
      </div>
      {items?.length === 0 && (
        <Panel>
          <div className="empty">
            <h2>No matching activities</h2>
            <Button
              onClick={() => {
                setType('ALL');
                switchLocale('en');
              }}
            >
              Clear filters
            </Button>
          </div>
        </Panel>
      )}
    </>
  );
}
