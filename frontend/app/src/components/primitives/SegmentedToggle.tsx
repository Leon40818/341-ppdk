import type { CSSProperties } from 'react';

export type SegmentedOption<T extends string> = {
  value: T;
  label: string;
  ariaLabel?: string;
  disabled?: boolean;
  title?: string;
};

/**
 * Accessible two-or-more-option sliding pill toggle backed by GPU-only translateX
 * and native button[aria-pressed] semantics.
 */
export function SegmentedToggle<T extends string>({
  value,
  options,
  ariaLabel,
  onChange,
  disabled = false,
  className,
  size = 'default',
  title,
}: {
  value: T;
  options: readonly SegmentedOption<T>[];
  ariaLabel: string;
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
  size?: 'default' | 'compact';
  title?: string;
}) {
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const style = {
    '--segmented-count': options.length,
    '--segmented-index': activeIndex,
  } as CSSProperties;

  return (
    <div
      className={[
        'segmented-slider',
        size === 'compact' && 'segmented-slider--compact',
        disabled && 'segmented-slider--disabled',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      role="group"
      aria-label={ariaLabel}
      title={title}
      style={style}
    >
      <span className="segmented-slider-thumb" aria-hidden="true" />
      {options.map((option) => {
        const active = option.value === value;
        const isDisabled = disabled || Boolean(option.disabled);
        return (
          <button
            key={option.value}
            type="button"
            className="segmented-slider-option"
            aria-label={option.ariaLabel}
            aria-pressed={active}
            disabled={isDisabled}
            title={option.title}
            onClick={() => {
              if (!active && !isDisabled) onChange(option.value);
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
