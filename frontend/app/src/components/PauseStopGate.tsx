import { useEffect, useRef, type ReactNode, type Ref } from 'react';
import { Button } from './Button';
import { Dialog, Icon } from './ui';
import type { Activity } from '../api/types';
import './PauseStopGate.css';

export type PausePanel = 'pause' | 'stop' | 'teacher';
export type PauseGateCopy = {
  pauseTitle: string;
  pauseBody: string;
  stopTitle: string;
  stopBody: string;
  teacherTitle: string;
  continueLearning: string;
  askTeacher: string;
  stopThisActivity: string;
  keepLearning: string;
  stopActivity: string;
  stayHere: string;
  onlineRequired: string;
};
export const defaultPauseGateCopy: PauseGateCopy = {
  pauseTitle: 'Take a little break',
  pauseBody: 'Take your time. Continue when you are ready.',
  stopTitle: 'Stop this activity?',
  stopBody: 'What you did is kept. This activity will end early.',
  teacherTitle: 'Ask your teacher for help',
  continueLearning: 'Continue learning',
  askTeacher: 'Ask teacher',
  stopThisActivity: 'Stop this activity',
  keepLearning: 'Keep learning',
  stopActivity: 'Stop activity',
  stayHere: 'Stay here',
  onlineRequired: 'Classroom Wi-Fi is needed to notify your teacher. Your work stays saved.',
};
type Props = {
  panel: PausePanel;
  disabled: boolean;
  continueDisabled?: boolean;
  online: boolean;
  onPanel: (panel: PausePanel) => void;
  onContinue: () => void;
  onStop: () => void;
  onTeacher: () => void;
  modal?: boolean;
  onDismiss?: () => void;
  notice?: ReactNode;
  status?: string;
  activity?: Pick<Activity, 'id' | 'type' | 'title'>;
  copy?: PauseGateCopy;
};
function panelInfoFor(panel: PausePanel, copy: PauseGateCopy) {
  return {
    pause: { surface: 'S-13', title: copy.pauseTitle },
    stop: { surface: 'S-14', title: copy.stopTitle },
    teacher: { surface: 'S-18', title: copy.teacherTitle },
  }[panel];
}

export function PauseStopGate(props: Props) {
  const {
    panel,
    disabled,
    onPanel,
    modal = false,
    onDismiss,
    notice,
    copy = defaultPauseGateCopy,
  } = props;
  const contentRef = useRef<HTMLElement>(null);
  const hadRetry = useRef(false);
  useEffect(() => {
    if (!modal) {
      contentRef.current
        ?.querySelector<HTMLButtonElement>('[data-safe], .pause-gate-actions > button')
        ?.focus();
      return;
    }
    const dialog = contentRef.current?.closest('dialog[open]');
    (
      dialog?.querySelector<HTMLButtonElement>('[data-retry-save]') ??
      dialog?.querySelector<HTMLButtonElement>('[data-safe]')
    )?.focus();
  }, [modal, panel]);
  useEffect(() => {
    const retry = modal
      ? contentRef.current
          ?.closest('dialog[open]')
          ?.querySelector<HTMLButtonElement>('[data-retry-save]')
      : null;
    if (retry && !hadRetry.current) retry.focus();
    hadRetry.current = Boolean(retry);
  }, [modal, notice]);
  const info = panelInfoFor(panel, copy);

  if (modal)
    return (
      <Dialog
        learner
        presentation="learning-pause"
        headingIcon={<Icon name={'pause'} size={64} />}
        title={info.title}
        surfaceId={info.surface}
        busy={disabled}
        onClose={() => {
          if (panel === 'pause') onDismiss?.();
          else onPanel('pause');
        }}
      >
        <PauseContent {...props} copy={copy} contentRef={contentRef} />
      </Dialog>
    );
  return <PauseContent {...props} copy={copy} contentRef={contentRef} />;
}

function PauseContent({
  contentRef,
  copy = defaultPauseGateCopy,
  ...props
}: Props & { contentRef: Ref<HTMLElement> }) {
  const { panel, modal = false, notice, status, activity } = props;
  const info = panelInfoFor(panel, copy);
  return (
    <section
      ref={contentRef}
      className={`pause-gate ${modal ? 'pause-gate-modal' : 'pause-gate-page'}`}
      data-surface={info.surface}
    >
      {!modal && (
        <PausePageIntro panel={panel} title={info.title} activity={activity} copy={copy} />
      )}
      {panel === 'stop' && <p>{copy.stopBody}</p>}
      {notice && <div className="pause-gate-notice">{notice}</div>}
      {status && <p role="status">{status}</p>}
      <PauseActions {...props} copy={copy} />
    </section>
  );
}

function PausePageIntro({
  panel,
  title,
  activity,
  copy,
}: Pick<Props, 'panel' | 'activity'> & { title: string; copy: PauseGateCopy }) {
  return (
    <>
      <h1 tabIndex={-1}>{title}</h1>
      {panel === 'pause' && <p>{copy.pauseBody}</p>}
      {panel === 'pause' && activity && (
        <div className="pause-activity panel">
          <h2>{activity.title}</h2>
          <Icon name={activity.type === 'ORDER_STEPS' ? 'sunrise' : 'cup'} size={144} />
        </div>
      )}
    </>
  );
}

function PauseActions({
  panel,
  disabled,
  continueDisabled,
  online,
  copy = defaultPauseGateCopy,
  onPanel,
  onContinue,
  onStop,
  onTeacher,
}: Props) {
  return (
    <div className="pause-gate-actions">
      {panel === 'pause' && (
        <>
          <Button learner data-safe disabled={disabled || continueDisabled} onClick={onContinue}>
            {copy.continueLearning}
          </Button>
          <Button learner variant="secondary" disabled={disabled || !online} onClick={onTeacher}>
            {copy.askTeacher}
          </Button>
          <Button learner variant="quiet" disabled={disabled} onClick={() => onPanel('stop')}>
            {copy.stopThisActivity}
          </Button>
          {!online && <p className="muted">{copy.onlineRequired}</p>}
        </>
      )}
      {panel === 'stop' && (
        <>
          <Button
            learner
            variant="secondary"
            data-safe
            disabled={disabled}
            onClick={() => onPanel('pause')}
          >
            {copy.keepLearning}
          </Button>
          <Button learner disabled={disabled} onClick={onStop}>
            {copy.stopActivity}
          </Button>
        </>
      )}
      {panel === 'teacher' && (
        <>
          <Button
            learner
            variant="secondary"
            data-safe
            disabled={disabled}
            onClick={() => onPanel('pause')}
          >
            {copy.stayHere}
          </Button>
          <Button learner disabled={disabled || !online} onClick={onTeacher}>
            {copy.askTeacher}
          </Button>
          <p>{copy.onlineRequired}</p>
        </>
      )}
    </div>
  );
}
