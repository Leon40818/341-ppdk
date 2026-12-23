import type { ButtonHTMLAttributes, Ref } from 'react';
type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  ref?: Ref<HTMLButtonElement>;
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  learner?: boolean;
  pending?: boolean;
  layout?: 'default' | 'learner-support';
};
export function Button({
  variant = 'primary',
  learner = false,
  pending = false,
  layout = 'default',
  className = '',
  children,
  disabled,
  ...props
}: Props) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      className={`button ${variant} ${learner ? 'learner-button' : ''} ${layout === 'learner-support' ? 'button-learner-support' : ''} ${className}`}
    >
      {children}
      {pending && <span aria-hidden="true" className="spinner" />}
    </button>
  );
}
