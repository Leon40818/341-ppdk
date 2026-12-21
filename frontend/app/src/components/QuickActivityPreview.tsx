import { useEffect, useState } from 'react';
import type { Activity } from '../api/types';
import { Button } from './Button';
import { Icon } from './Icon';
import { playAudio, stopAudio } from '../media/audio';
import { CachedImage } from '../media/CachedImage';
import { registerContentResources } from '../media/content-cache';
import { visibleChoices } from '../features/learning/evidence';
import { localeBadge, localeLabel } from '../features/shared/ActivityPresentation';
/** Exact supplied version. This preview never constructs personal evidence or marks readiness. */
export function QuickActivityPreview({
  activity,
  optionCount = 3,
  returnTo,
}: {
  activity: Activity;
  optionCount?: 2 | 3;
  returnTo?: string;
}) {
  const [audioMessage, setAudioMessage] = useState('');
  const [played, setPlayed] = useState(false);
  useEffect(() => () => stopAudio(), []);
  registerContentResources(activity.resources);
  const item = activity.items[0];
  const choices = item.type === 'SELECT_ONE' ? visibleChoices(item, optionCount) : item.cards;
  const contentLang = activity.locale === 'ms' ? 'ms' : undefined;
  const badge = localeBadge(activity.locale);
  const previewParams = new URLSearchParams();
  if (activity.locale === 'en' || activity.locale === 'ms')
    previewParams.set('locale', activity.locale);
  if (returnTo) previewParams.set('returnTo', returnTo);
  const previewHref = `/teacher/activities/${activity.id}/versions/${activity.version}/preview${
    previewParams.size ? '?' + previewParams.toString() : ''
  }`;
  async function playPreviewAudio() {
    setAudioMessage('');
    try {
      await playAudio(item.instructionAudioUrl);
      setPlayed(true);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setAudioMessage('Audio preview could not play on this device.');
    }
  }
  return (
    <div className="stack">
      <div>
        <div className="activity-row-heading">
          <h3 lang={contentLang}>{activity.title}</h3>
          <span
            className="badge locale-badge"
            aria-label={`Language: ${localeLabel(activity.locale)}`}
          >
            {badge}
          </span>
        </div>
        <p className="muted">
          {activity.type === 'SELECT_ONE' ? 'Choose a picture' : 'Put in order'} ·{' '}
          {localeLabel(activity.locale)} · {activity.itemCount} questions
        </p>
      </div>
      <p lang={contentLang}>{item.instruction}</p>
      <div className="preview-thumbnails" lang={contentLang}>
        {choices.map((choice) => (
          <figure key={choice.id}>
            <CachedImage url={choice.imageUrl} />
            <figcaption>{choice.label}</figcaption>
          </figure>
        ))}
      </div>
      <div className="actions">
        <Button variant="secondary" onClick={() => void playPreviewAudio()}>
          <Icon name="sound" /> {played ? `Replay ${badge} audio` : `Play ${badge} audio`}
        </Button>
      </div>
      {audioMessage && <p className="muted">{audioMessage}</p>}
      <a className="button primary" href={previewHref}>
        Open full preview
      </a>
    </div>
  );
}
