import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '../Button';
import { Icon } from '../Icon';

function isClosedDetailsDescendant(element: HTMLElement, boundary: HTMLElement): boolean {
  let node: HTMLElement | null = element;
  while (node && node !== boundary) {
    const parent: HTMLElement | null = node.parentElement;
    if (parent instanceof HTMLDetailsElement && !parent.open) {
      const isDirectSummary =
        node.tagName === 'SUMMARY' && parent.querySelector(':scope > summary') === node;
      if (!isDirectSummary) return true;
    }
    node = parent;
  }
  return false;
}

function isTabbableRadio(element: HTMLElement, boundary: HTMLElement): boolean {
  if (!(element instanceof HTMLInputElement) || element.type !== 'radio' || !element.name)
    return true;
  if (element.checked) return true;
  const group = [
    ...boundary.querySelectorAll<HTMLInputElement>('input[type="radio"]:not(:disabled)'),
  ].filter(
    (radio) =>
      radio.name === element.name &&
      radio.getClientRects().length > 0 &&
      getComputedStyle(radio).visibility !== 'hidden' &&
      !radio.closest('[hidden],[inert]') &&
      !isClosedDetailsDescendant(radio, boundary),
  );
  if (group.some((radio) => radio.checked)) return false;
  return group[0] === element;
}

export function Dialog({
  title,
  children,
  onClose,
  size = 'default',
  initialFocus = 'safe-action',
  busy = false,
  surfaceId,
  learner = false,
  presentation = 'default',
  headingIcon,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  size?: 'default' | 'wide';
  initialFocus?: 'heading' | 'safe-action';
  busy?: boolean;
  surfaceId?: string;
  learner?: boolean;
  presentation?: 'default' | 'learning-pause';
  headingIcon?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = ref.current!;
    for (const popover of document.querySelectorAll<HTMLDetailsElement>(
      'details.popover-host[open]',
    ))
      popover.open = false;
    dialog.showModal();
    return () => {
      dialog.close();
      if (returnTo?.isConnected) returnTo.focus();
      else document.querySelector<HTMLElement>('main h1')?.focus();
    };
  }, []);
  useEffect(() => {
    // Moving between a form and its confirmation keeps the native dialog open.
    // Transfer focus only for an explicit policy or surface transition.
    const selector = initialFocus === 'heading' ? 'h2' : '[data-safe]';
    ref.current?.querySelector<HTMLElement>(selector)?.focus();
  }, [initialFocus, surfaceId]);
  return (
    <dialog
      ref={ref}
      className={[
        size === 'wide' && 'dialog-wide',
        presentation === 'learning-pause' && 'dialog-learning-pause',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-labelledby={titleId}
      data-surface={surfaceId}
      // Repeated native close requests can make cancel non-cancelable. Keep
      // unresolved saves under explicit control instead of hiding their retry.
      closedby={busy ? 'none' : undefined}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const dialogElement = event.currentTarget;
        const controls = [
          ...dialogElement.querySelectorAll<HTMLElement>(
            'button:not(:disabled):not([tabindex="-1"]),a[href]:not([tabindex="-1"]),input:not(:disabled):not([tabindex="-1"]),select:not(:disabled):not([tabindex="-1"]),textarea:not(:disabled):not([tabindex="-1"]),summary:not([tabindex="-1"]),[tabindex="0"]',
          ),
        ].filter(
          (element) =>
            element.getClientRects().length > 0 &&
            getComputedStyle(element).visibility !== 'hidden' &&
            !element.closest('[hidden],[inert]') &&
            !isClosedDetailsDescendant(element, dialogElement) &&
            isTabbableRadio(element, dialogElement),
        );
        const first = controls[0];
        const last = controls.at(-1);
        if (!first || !last) {
          event.preventDefault();
          return;
        }
        const active =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (
          event.shiftKey &&
          (!active ||
            !dialogElement.contains(active) ||
            active === dialogElement ||
            active === first ||
            Boolean(active.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING))
        ) {
          event.preventDefault();
          last.focus();
        } else if (
          !event.shiftKey &&
          (!active ||
            !dialogElement.contains(active) ||
            active === last ||
            Boolean(last.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING))
        ) {
          event.preventDefault();
          first.focus();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) closeRef.current();
      }}
    >
      <div className="dialog-heading">
        {headingIcon ? (
          <div className="dialog-title">
            {headingIcon}
            <h2 id={titleId} tabIndex={initialFocus === 'heading' ? -1 : undefined}>
              {title}
            </h2>
          </div>
        ) : (
          <h2 id={titleId} tabIndex={initialFocus === 'heading' ? -1 : undefined}>
            {title}
          </h2>
        )}
        <Button
          learner={learner}
          variant="quiet"
          aria-label="Close"
          onClick={onClose}
          disabled={busy}
        >
          <Icon name="close" />
        </Button>
      </div>
      {children}
    </dialog>
  );
}
export function Popover({
  label,
  ariaLabel,
  title,
  children,
  actions,
  surfaceId,
  icon,
  iconNode,
  showLabel = false,
  triggerTestId,
  labelTestId,
}: {
  label: string;
  ariaLabel?: string;
  title?: string;
  children: ReactNode;
  actions?: ReactNode;
  surfaceId?: string;
  icon?: string;
  iconNode?: ReactNode;
  showLabel?: boolean;
  triggerTestId?: string;
  labelTestId?: string;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pointerInside = useRef(false);
  const positionRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    const host = ref.current!;
    const content = host.querySelector<HTMLElement>('.popover-content')!;
    const clearPosition = () => {
      content.style.position = '';
      content.style.width = '';
      content.style.margin = '';
      content.style.left = '';
      content.style.right = '';
      content.style.top = '';
    };
    const position = () => {
      if (!host.open || !host.isConnected) {
        clearPosition();
        return;
      }
      const anchor = host.querySelector('summary')!.getBoundingClientRect();
      const maxWidth = Math.max(200, Math.min(400, innerWidth - 32));
      content.style.position = 'fixed';
      content.style.width = maxWidth + 'px';
      content.style.margin = '0';
      content.style.right = 'auto';
      const measuredWidth = content.offsetWidth || maxWidth;
      const preferLeft = anchor.left + measuredWidth <= innerWidth - 16;
      const desiredLeft = preferLeft ? anchor.left : anchor.right - measuredWidth;
      content.style.left =
        Math.max(16, Math.min(desiredLeft, Math.max(16, innerWidth - measuredWidth - 16))) + 'px';
      const measuredHeight = content.offsetHeight;
      const belowTop = anchor.bottom + 12;
      const aboveTop = anchor.top - measuredHeight - 12;
      let desiredTop = belowTop;
      if (belowTop + measuredHeight > innerHeight - 16 && aboveTop >= 16) {
        desiredTop = aboveTop;
      }
      content.style.top =
        Math.max(16, Math.min(desiredTop, Math.max(16, innerHeight - measuredHeight - 16))) + 'px';
    };
    positionRef.current = position;
    const observer = new ResizeObserver(() => position());
    observer.observe(content);
    host.addEventListener('toggle', position);
    addEventListener('resize', position);
    document.addEventListener('scroll', position, true);
    const outside = (event: PointerEvent) => {
      if (ref.current?.open && !ref.current.contains(event.target as Node))
        ref.current.open = false;
    };
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('scroll', position, true);
      removeEventListener('resize', position);
      host.removeEventListener('toggle', position);
      observer.disconnect();
    };
  }, []);
  return (
    <details
      className="popover-host"
      ref={ref}
      data-surface={surfaceId}
      onToggle={(event) => {
        if (event.currentTarget.open) {
          for (const other of document.querySelectorAll<HTMLDetailsElement>(
            'details.popover-host[open]',
          ))
            if (other !== event.currentTarget) other.open = false;
        }
        positionRef.current();
      }}
      onPointerDown={() => {
        pointerInside.current = true;
        requestAnimationFrame(() => {
          pointerInside.current = false;
        });
      }}
      onBlur={(e) => {
        if (
          ref.current?.open &&
          !pointerInside.current &&
          !ref.current.contains(e.relatedTarget as Node | null)
        )
          ref.current.open = false;
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          ref.current!.open = false;
          ref.current!.querySelector('summary')?.focus();
        }
      }}
    >
      <summary
        className="button secondary"
        aria-label={ariaLabel ?? (icon || iconNode ? label : undefined)}
        title={title}
        data-testid={triggerTestId}
      >
        {iconNode ?? (icon ? <Icon name={icon} /> : label)}
        {(icon || iconNode) && showLabel && (
          <span className="popover-trigger-label" data-testid={labelTestId}>
            {label}
          </span>
        )}
      </summary>
      <div className="popover-content">
        {children}
        <div className="popover-actions">
          {actions}
          <Button
            variant="quiet"
            onClick={() => {
              ref.current!.open = false;
              ref.current!.querySelector('summary')?.focus();
            }}
          >
            Close
          </Button>
        </div>
      </div>
    </details>
  );
}
/** Wide-screen nonmodal editor; narrow screens use the same draft in a native modal. */
export function AdaptivePopover({
  title,
  children,
  onClose,
  surfaceId,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  surfaceId: string;
}) {
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 600px)').matches);
  useEffect(() => {
    const query = matchMedia('(max-width: 600px)');
    const change = () => setCompact(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  return compact ? (
    <Dialog title={title} initialFocus="heading" surfaceId={surfaceId} onClose={onClose}>
      {children}
    </Dialog>
  ) : (
    <FloatingEditor title={title} surfaceId={surfaceId} onClose={onClose}>
      {children}
    </FloatingEditor>
  );
}
function FloatingEditor({
  title,
  children,
  onClose,
  surfaceId,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  surfaceId: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const titleId = useId();
  useEffect(() => {
    const element = ref.current!;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const position = () => {
      const anchor = trigger?.getBoundingClientRect();
      const measuredWidth = element.offsetWidth;
      const measuredHeight = element.offsetHeight;
      element.style.left =
        Math.max(
          16,
          Math.min(
            (anchor?.right ?? innerWidth - 16) - measuredWidth,
            innerWidth - measuredWidth - 16,
          ),
        ) + 'px';
      const belowTop = (anchor?.bottom ?? 80) + 12;
      const aboveTop = anchor ? anchor.top - measuredHeight - 12 : belowTop;
      let desiredTop = belowTop;
      if (belowTop + measuredHeight > innerHeight - 16 && aboveTop >= 16) {
        desiredTop = aboveTop;
      }
      element.style.top =
        Math.max(16, Math.min(desiredTop, Math.max(16, innerHeight - measuredHeight - 16))) + 'px';
    };
    element.showPopover();
    position();
    // Draft fields and validation can change the editor height after it opens.
    const sizeObserver = new ResizeObserver(position);
    sizeObserver.observe(element);
    const bodyControl = element.querySelector<HTMLElement>(
      ':scope > :not(.dialog-heading) input:not(:disabled), :scope > :not(.dialog-heading) select:not(:disabled), :scope > :not(.dialog-heading) textarea:not(:disabled), :scope > :not(.dialog-heading) button:not(:disabled)',
    );
    let initialTarget = bodyControl;
    if (
      initialTarget instanceof HTMLInputElement &&
      initialTarget.type === 'radio' &&
      !initialTarget.checked &&
      initialTarget.name
    ) {
      const radioName = initialTarget.name;
      const checkedRadio = [
        ...element.querySelectorAll<HTMLInputElement>('input[type="radio"]:not(:disabled)'),
      ].find((radio) => radio.name === radioName && radio.checked);
      if (checkedRadio) initialTarget = checkedRadio;
    }
    (initialTarget ?? element.querySelector<HTMLElement>('h2'))?.focus();
    const outside = (event: PointerEvent) => {
      if (!element.contains(event.target as Node) && !trigger?.contains(event.target as Node))
        close.current();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    document.addEventListener('scroll', position, true);
    addEventListener('resize', position);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      document.removeEventListener('scroll', position, true);
      removeEventListener('resize', position);
      sizeObserver.disconnect();
      element.hidePopover();
      if (trigger?.isConnected) trigger.focus();
    };
  }, []);
  return (
    <div
      ref={ref}
      popover="manual"
      className="floating-editor"
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-surface={surfaceId}
    >
      <div className="dialog-heading">
        <h2 id={titleId} tabIndex={-1}>
          {title}
        </h2>
        <Button variant="quiet" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </Button>
      </div>
      {children}
    </div>
  );
}
