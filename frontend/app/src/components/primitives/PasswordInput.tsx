import {
  useEffect,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
  type Ref,
} from 'react';
import { Icon } from '../Icon';

export interface PasswordInputProps extends Omit<ComponentPropsWithoutRef<'input'>, 'type'> {
  ref?: Ref<HTMLInputElement>;
  visible?: boolean;
  onVisibleChange?: (visible: boolean) => void;
  toggleLabel?: string;
  showLockIcon?: boolean;
  leadingIcon?: ReactNode;
}

export function PasswordInput({
  ref,
  visible,
  onVisibleChange,
  toggleLabel = 'Show password',
  showLockIcon = true,
  leadingIcon,
  disabled,
  className,
  ...rest
}: PasswordInputProps) {
  const [internalVisible, setInternalVisible] = useState(false);
  const isControlled = visible !== undefined;
  const isVisible = isControlled ? visible : internalVisible;

  useEffect(() => () => setInternalVisible(false), []);

  let resolvedLeadingIcon: ReactNode = null;
  if (leadingIcon !== undefined) {
    resolvedLeadingIcon = leadingIcon;
  } else if (showLockIcon) {
    resolvedLeadingIcon = <Icon name="lock" size={24} />;
  }

  return (
    <div
      className={[
        'password-input-wrap',
        resolvedLeadingIcon ? 'input-with-icon' : '',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {resolvedLeadingIcon && (
        <span className="input-icon" aria-hidden="true">
          {resolvedLeadingIcon}
        </span>
      )}
      <input {...rest} ref={ref} disabled={disabled} type={isVisible ? 'text' : 'password'} />
      <button
        type="button"
        className="password-eye-toggle"
        disabled={disabled}
        aria-label={toggleLabel}
        aria-pressed={isVisible}
        data-visible={isVisible ? 'true' : 'false'}
        onClick={() => {
          const next = !isVisible;
          if (!isControlled) setInternalVisible(next);
          onVisibleChange?.(next);
        }}
      >
        <svg
          className="password-eye-svg"
          viewBox="0 0 24 24"
          width="22"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M2.4 12C4.4 16.6 7.9 19 12 19C16.1 19 19.6 16.6 21.6 12" />
          <path
            className="password-eye-upper"
            d="M2.4 12C4.4 7.4 7.9 5 12 5C16.1 5 19.6 7.4 21.6 12"
          />
          <circle className="password-eye-pupil" cx="12" cy="12" r="3.1" />
          <g className="password-eye-lashes">
            <path d="M6.8 16.2L5.4 18.7" />
            <path d="M12 17.6V20.3" />
            <path d="M17.2 16.2L18.6 18.7" />
          </g>
        </svg>
      </button>
    </div>
  );
}
