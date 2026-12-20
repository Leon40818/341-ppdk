import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { PageFrame } from '../../components/PageFrame';
import { Button } from '../../components/Button';
import { Notice } from '../../components/primitives/Notice';
import { LearningStage, LearningSupports } from './LearningStage';
import { isTerminal, replayItem } from './evidence';
import { PauseStopGate, type PausePanel } from '../../components/PauseStopGate';
import { type DTO } from '../../api/types';
import { activities, noAction } from '../../../.storybook/fixtures';

const meta = { title: 'PPDK/Components', parameters: { layout: 'fullscreen' } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
function LearningHost({
  ordering = false,
  optionCount = 2,
  longContent = false,
}: {
  ordering?: boolean;
  optionCount?: 2 | 3;
  longContent?: boolean;
}) {
  const activity = activities.find((a) => a.type === (ordering ? 'ORDER_STEPS' : 'SELECT_ONE'))!;
  const original = activity.items[0];
  let item = original;
  if (longContent && original.type === 'SELECT_ONE')
    item = {
      ...original,
      instruction: 'Find '.repeat(16) + 'the picture.',
      choices: original.choices.map((choice) => ({
        ...choice,
        label: choice.label + 'LongUnbrokenLabel'.repeat(6),
      })),
    };
  if (longContent && original.type === 'ORDER_STEPS')
    item = {
      ...original,
      instruction: 'Order '.repeat(12) + 'the pictures.',
      cards: original.cards.map((card) => ({
        ...card,
        label: card.label + 'LongUnbrokenLabel'.repeat(6),
      })),
    };
  const [events, setEvents] = useState<DTO['EvidenceEvent'][]>([]);
  const [order, setOrder] = useState<string[]>([]);
  const [selected, setSelected] = useState<string>();
  const [resourceFailed, setResourceFailed] = useState(false);
  const outcome = replayItem(
    item,
    { itemId: item.id, visited: true, activeMs: 0, events },
    optionCount,
  );
  const terminal = isTerminal(outcome.outcome);
  function event(
    input: Omit<DTO['SupportEvent'], 'seq'> | { kind: 'ANSWER'; answer: DTO['Answer'] },
  ) {
    setEvents((current) => [
      ...current,
      { ...input, seq: current.length + 1 } as DTO['EvidenceEvent'],
    ]);
  }
  const answerCount = events.filter((e) => e.kind === 'ANSWER').length;
  let feedback = outcome.firstSubmitted ? 'Try again' : '';
  if (terminal) feedback = "That's right";
  return (
    <PageFrame className="learner-main">
      <div className="learner-top">
        <div>
          <p className="learner-activity-title">{activity.title}</p>
          <p className="muted">Question 1 of {activity.itemCount}</p>
        </div>
        <p className="badge">Component preview · No records saved</p>
      </div>
      <LearningStage
        onResourceFailure={() => setResourceFailed(true)}
        locked={resourceFailed}
        item={item}
        optionCount={optionCount}
        selected={selected}
        order={order}
        hinted={outcome.hinted}
        demonstrated={outcome.demonstrated}
        terminal={terminal}
        feedback={feedback}
        feedbackSeq={answerCount}
        onChoose={(id) => {
          if (item.type === 'SELECT_ONE') {
            setSelected(id);
            event({ kind: 'ANSWER', answer: { type: 'SELECT_ONE', selectedChoiceId: id } });
          } else setOrder((current) => [...current, id]);
        }}
        onUndo={() => setOrder((current) => current.slice(0, -1))}
        onCheck={() => {
          event({ kind: 'ANSWER', answer: { type: 'ORDER_STEPS', orderedCardIds: order } });
        }}
        onExampleDone={() => event({ kind: 'DEMO_COMPLETED' })}
      />
      {resourceFailed ? (
        <Notice title="Pictures unavailable" tone="warning">
          Ask an adult to check the pictures before practicing. No records are saved in this
          preview.
        </Notice>
      ) : (
        <LearningSupports
          helpUsed={outcome.hinted || outcome.demonstrated}
          disabled={terminal}
          onHelp={() => event({ kind: ordering ? 'DEMO_REVEALED' : 'HINT_REVEALED' })}
          onBreak={noAction}
        />
      )}
      <div className="actions">
        <Button
          learner
          variant="quiet"
          onClick={() => {
            setEvents([]);
            setOrder([]);
            setSelected(undefined);
          }}
        >
          Reset component preview
        </Button>
      </div>
    </PageFrame>
  );
}

export const Cmp08LearnerFrame: Story = { render: () => <LearningHost /> };

export const Cmp09ChoiceGrid: Story = { render: () => <LearningHost optionCount={2} /> };

export const Cmp09ThreeChoices: Story = { render: () => <LearningHost optionCount={3} /> };

export const Cmp09Ordering: Story = { render: () => <LearningHost ordering /> };

export const Cmp09LongContent: Story = {
  render: () => <LearningHost optionCount={3} longContent />,
};

export const Cmp09OrderLongContent: Story = {
  render: () => <LearningHost ordering longContent />,
};

function PauseHost({ initial = 'pause' }: { initial?: PausePanel }) {
  const [panel, setPanel] = useState<PausePanel>(initial);
  return (
    <PageFrame className="learner-main">
      <PauseStopGate
        panel={panel}
        online
        disabled={false}
        onPanel={setPanel}
        onContinue={() => setPanel('pause')}
        onStop={noAction}
        onTeacher={noAction}
      />
    </PageFrame>
  );
}

export const Cmp11PauseStopGate: Story = { render: () => <PauseHost /> };

export const Cmp07LearnerDisabled: Story = {
  render: () => (
    <PageFrame className="learner-main">
      <LearningSupports helpUsed={false} disabled onHelp={noAction} onBreak={noAction} />
      <p role="status">Saving on this device…</p>
    </PageFrame>
  ),
};

function ChoiceState({
  hinted = false,
  saving = false,
  failed = false,
}: {
  hinted?: boolean;
  saving?: boolean;
  failed?: boolean;
}) {
  const item = activities[0].items[0];
  return (
    <PageFrame className="learner-main">
      <p>Component state preview · No personal records saved</p>
      <LearningStage
        item={item}
        optionCount={2}
        selected={saving || failed ? 'c1' : undefined}
        order={[]}
        hinted={hinted}
        demonstrated={false}
        terminal={saving || failed}
        locked={saving || failed}
        feedback={saving || failed ? "That's right" : undefined}
        onChoose={noAction}
        onUndo={noAction}
        onCheck={noAction}
        onExampleDone={noAction}
      />
      {saving && <p role="status">Saving on this device…</p>}
      {failed && (
        <Notice title="Not saved yet" tone="warning" action={<Button learner>Retry saving</Button>}>
          Keep this page open. The controller retains the same candidate.
        </Notice>
      )}
    </PageFrame>
  );
}

export const Cmp09HintRevealed: Story = { render: () => <ChoiceState hinted /> };

export const Cmp09SelectedPending: Story = { render: () => <ChoiceState saving /> };

export const Cmp09SaveFailure: Story = { render: () => <ChoiceState failed /> };

export const Cmp11StopConfirmation: Story = { render: () => <PauseHost initial="stop" /> };

export const Cmp11TeacherReturn: Story = { render: () => <PauseHost initial="teacher" /> };
