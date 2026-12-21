import type { ReactNode } from 'react';
import { Artwork } from '../../components/Artwork';
import type { ArtworkId } from '../../components/artwork-assets';

export function Avatar({
  avatarKey = 'AVATAR_1',
  large = false,
}: {
  avatarKey?: string;
  large?: boolean;
}) {
  const assetId = ('avatar-' +
    (['AVATAR_1', 'AVATAR_2'].includes(avatarKey) ? avatarKey.at(-1) : '1')) as ArtworkId;
  return (
    <Artwork
      assetId={assetId}
      size={large ? 72 : 56}
      maxPixelScale={1}
      className={`avatar ${large ? 'large' : ''}`}
    />
  );
}
function BackArrowSvg() {
  return (
    <svg
      className="identity-back-svg"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M19 12H5M5 12L11.5 5.5M5 12L11.5 18.5"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Identity({
  title,
  alias,
  avatarKey,
  subtitle,
  children,
  loading = false,
  backHref,
  onBack,
  backLabel = 'Back to students',
  backDisabled = false,
}: {
  title: string;
  alias?: string;
  avatarKey?: string;
  subtitle?: string;
  children?: ReactNode;
  loading?: boolean;
  backHref?: string;
  onBack?: () => void;
  backLabel?: string;
  backDisabled?: boolean;
}) {
  return (
    <div className="identity">
      <div className="identity-main">
        {onBack ? (
          <button
            type="button"
            className="identity-back"
            aria-label={backLabel}
            title={backLabel}
            disabled={backDisabled}
            onClick={onBack}
          >
            <BackArrowSvg />
          </button>
        ) : (
          backHref && (
            <a className="identity-back" href={backHref} aria-label={backLabel} title={backLabel}>
              <BackArrowSvg />
            </a>
          )
        )}
        {loading ? (
          <span className="avatar large skeleton-block" aria-hidden="true" />
        ) : (
          alias && <Avatar avatarKey={avatarKey} large />
        )}
        <div>
          <h1 tabIndex={-1}>{title}</h1>
          {(loading || (alias && alias !== title)) && (
            <p className="identity-alias">{loading ? 'Loading profile…' : alias}</p>
          )}
          {subtitle && <p className="muted">{subtitle}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}
