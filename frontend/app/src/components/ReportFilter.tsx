import { useId, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { DTO } from '../api/types';
import { Button } from './Button';
import { AdaptivePopover, FieldValidationCallout } from './ui';
import { defaultFilter, filterQuery, type ReportFilter } from '../features/reporting/filters';
export function ReportFilter({
  applied,
  catalog,
  onClose,
  onApply,
  initialRange,
}: {
  applied: ReportFilter;
  catalog: Pick<DTO['ActivitySummary'], 'id' | 'version' | 'title'>[];
  onClose: () => void;
  onApply: (filter: ReportFilter) => void;
  initialRange?: ReportFilter['range'];
}) {
  const [draft, setDraft] = useState(() =>
    initialRange ? { ...applied, range: initialRange } : applied,
  );
  const [error, setError] = useState('');
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);
  function apply() {
    try {
      filterQuery(draft);
      setError('');
      onApply(draft);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check the dates.');
      const inverted = Boolean(draft.start && draft.end && draft.start > draft.end);
      if (!draft.start || inverted) startRef.current?.focus();
      else endRef.current?.focus();
    }
  }
  return (
    <AdaptivePopover title="Report filters" surfaceId="S-09" onClose={onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <p className="muted">
          Dates use local time (UTC+8). Your end date is included. Changes apply only when you
          choose Apply.
        </p>
        <fieldset className="report-period">
          <legend>Period</legend>
          <div className="report-period-options">
            {(
              [
                ['7', 'Last 7 days'],
                ['30', 'Last 30 days'],
                ['all', 'All dates'],
                ['custom', 'Custom'],
              ] as const
            ).map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="report-period"
                  value={value}
                  checked={draft.range === value}
                  onChange={() => {
                    setDraft({ ...draft, range: value });
                    setError('');
                  }}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {draft.range === 'custom' && (
          <ReportDateFields
            draft={draft}
            setDraft={setDraft}
            error={error}
            setError={setError}
            startRef={startRef}
            endRef={endRef}
          />
        )}
        <label className="field">
          Activity
          <select
            aria-label="Activity"
            value={draft.activityId}
            onChange={(e) => setDraft({ ...draft, activityId: e.target.value })}
          >
            <option value="">All activities</option>
            {catalog.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
          </select>
        </label>
        <div className="actions">
          <Button type="submit">Apply</Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setDraft(defaultFilter);
              setError('');
            }}
          >
            Reset
          </Button>
          <Button type="button" variant="quiet" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </AdaptivePopover>
  );
}

function dateErrorProps(invalid: boolean, id: string) {
  return invalid ? { 'aria-invalid': true, 'aria-describedby': id } : {};
}
function ReportDateFields({
  draft,
  setDraft,
  error,
  setError,
  startRef,
  endRef,
}: {
  draft: ReportFilter;
  setDraft: Dispatch<SetStateAction<ReportFilter>>;
  error: string;
  setError: Dispatch<SetStateAction<string>>;
  startRef: RefObject<HTMLInputElement | null>;
  endRef: RefObject<HTMLInputElement | null>;
}) {
  const errorId = useId();
  const inverted = Boolean(draft.start && draft.end && draft.start > draft.end);
  const startInvalid = Boolean(error && (!draft.start || inverted));
  const endInvalid = Boolean(error && (!draft.end || inverted));
  return (
    <>
      <label className="field">
        Start date
        <input
          ref={startRef}
          type="date"
          value={draft.start}
          {...dateErrorProps(startInvalid, errorId)}
          onChange={(e) => {
            setDraft({ ...draft, start: e.target.value });
            setError('');
          }}
        />
      </label>
      <label className="field">
        End date
        <input
          ref={endRef}
          type="date"
          value={draft.end}
          {...dateErrorProps(endInvalid, errorId)}
          onChange={(e) => {
            setDraft({ ...draft, end: e.target.value });
            setError('');
          }}
        />
      </label>
      <FieldValidationCallout id={errorId} message={error} />
    </>
  );
}
