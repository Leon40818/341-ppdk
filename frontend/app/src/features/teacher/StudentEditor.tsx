import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { DTO, Student } from '../../api/types';
import { Button } from '../../components/Button';
import { navigate } from '../../routes/navigation';
import { useNavigationGuard, type NavigationIntent } from '../../routes/useNavigationGuard';
import {
  Avatar,
  Dialog,
  FieldValidationCallout,
  Icon,
  Notice,
  SettingsSummary,
} from '../../components/ui';

const defaults: DTO['StudentCreate'] = {
  alias: '',
  avatarKey: 'AVATAR_1',
  settings: {
    optionCount: 3,
    soundEnabled: false,
    celebrationEnabled: false,
    rewardKind: 'STAR',
    language: 'en',
  },
};
export function StudentEditor({
  student,
  onClose,
  onSaved,
}: {
  student?: Student;
  onClose: () => void;
  onSaved: (student: Student) => void;
}) {
  const initial = student
    ? {
        alias: student.alias,
        avatarKey: student.avatarKey,
        settings: { ...student.settings, language: student.settings.language ?? 'en' },
      }
    : defaults;
  const [baseline, setBaseline] = useState(() => structuredClone(initial));
  const [fieldErrors, setFieldErrors] = useState<{ path: string; message: string }[]>([]);
  const [candidate, setCandidate] = useState<DTO['StudentCreate']>(() => structuredClone(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [aliasError, setAliasError] = useState('');
  const aliasInput = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [stale, setStale] = useState(false);
  const [latest, setLatest] = useState<Student>();
  useEffect(() => {
    if (stale) {
      formRef.current?.querySelector('.profile-editor-body')?.scrollTo({ top: 0 });
      formRef.current?.querySelector<HTMLElement>('[data-conflict-reload]')?.focus();
    }
  }, [stale]);
  const [leaving, setLeaving] = useState(false);
  const dirty = JSON.stringify(baseline) !== JSON.stringify(candidate);
  const allowNavigation = useRef(false);
  const destination = useRef<NavigationIntent | undefined>(undefined);
  useNavigationGuard(
    () => !allowNavigation.current && (busy || dirty),
    (intent) => {
      if (busy) return;
      destination.current = intent;
      setLeaving(true);
    },
  );
  function leave() {
    allowNavigation.current = true;
    const next = destination.current;
    onClose();
    if (next?.resume) next.resume();
    else if (next) navigate(next.path, next.replace);
  }
  const update = (patch: Partial<DTO['StudentCreate']>) =>
    setCandidate((current) => ({ ...current, ...patch }));
  const settings = (patch: Partial<DTO['SupportSettings']>) =>
    setCandidate((current) => ({ ...current, settings: { ...current.settings, ...patch } }));
  async function save() {
    if (busy || stale) return;
    if (!candidate.alias.trim() || [...candidate.alias].length > 40) {
      setAliasError('Enter an alias of 1–40 characters.');
      aliasInput.current?.focus();
      return;
    }
    setBusy(true);
    setError('');
    setAliasError('');
    setFieldErrors([]);
    try {
      const saved = student
        ? await api.updateStudent(student.id, { ...candidate, alias: candidate.alias.trim() })
        : await api.createStudent({ ...candidate, alias: candidate.alias.trim() });
      allowNavigation.current = true;
      onSaved(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save. Your input is kept.');
      if (e instanceof ApiError && [400, 422].includes(e.status)) {
        const fields = e.problem.fieldErrors ?? [];
        setFieldErrors(fields);
        const alias = fields.find((field) => field.path.replace(/^[/$.]+/, '') === 'alias');
        if (alias) setAliasError(alias.message);
        const field = fields[0]?.path.split(/[./]/).at(-1);
        const allowed = [
          'alias',
          'avatarKey',
          'language',
          'optionCount',
          'soundEnabled',
          'celebrationEnabled',
          'rewardKind',
        ];
        if (field && allowed.includes(field))
          requestAnimationFrame(() =>
            formRef.current
              ?.querySelector<HTMLInputElement>(`[data-field="${field}"] input`)
              ?.focus(),
          );
      }
      if (e instanceof ApiError && [412, 428].includes(e.status)) {
        setError('');
        setStale(true);
      }
    } finally {
      setBusy(false);
    }
  }
  async function reload() {
    setBusy(true);
    setLatest(undefined);
    try {
      setLatest(await api.student(student!.id));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to reload. Your input is kept.');
    } finally {
      setBusy(false);
    }
  }
  const formTitle = student ? 'Edit profile & supports' : 'Add a student';
  const formSurface = student ? 'S-03' : 'S-02';
  let saveLabel = student ? 'Save changes' : 'Save student';
  if (busy) saveLabel = 'Saving…';
  return (
    <Dialog
      size={leaving ? 'default' : 'wide'}
      initialFocus={leaving ? 'safe-action' : 'heading'}
      title={leaving ? 'Leave without saving?' : formTitle}
      surfaceId={leaving ? 'S-21' : formSurface}
      busy={busy}
      onClose={() => {
        if (dirty && !leaving) setLeaving(true);
        else if (!leaving) onClose();
        else setLeaving(false);
      }}
    >
      {leaving ? (
        <>
          <p>Your profile changes have not been saved. Learning records will be kept.</p>
          <div className="actions">
            <Button data-safe variant="secondary" onClick={() => setLeaving(false)}>
              Stay
            </Button>
            <Button variant="quiet" onClick={leave}>
              Leave
            </Button>
          </div>
        </>
      ) : (
        <form
          className="profile-editor-form"
          ref={formRef}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="profile-editor-body">
            {stale && (
              <Notice tone="warning" live="alert" title="Review the current version">
                <p>
                  Someone saved changes first. Your edits are still here. Load the saved version for
                  comparison before saving.
                </p>
                {!latest && (
                  <Button
                    variant="secondary"
                    data-conflict-reload
                    onClick={() => void reload()}
                    pending={busy}
                  >
                    Reload current version
                  </Button>
                )}
                {latest && (
                  <>
                    <p>
                      Current alias: {latest.alias} · version {latest.version}
                    </p>
                    <SettingsSummary settings={latest.settings} basis="Latest saved supports" />
                    <p>
                      Latest avatar: {latest.avatarKey === 'AVATAR_1' ? 'Avatar 1' : 'Avatar 2'}.
                      Your edits remain in the form below.
                    </p>
                    <Button
                      variant="quiet"
                      onClick={() => {
                        const saved = {
                          alias: latest.alias,
                          avatarKey: latest.avatarKey,
                          settings: structuredClone(latest.settings),
                        };
                        setCandidate(saved);
                        setBaseline(saved);
                        setStale(false);
                        setLatest(undefined);
                      }}
                    >
                      Use saved version (discard my edits)
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setStale(false);
                        setLatest(undefined);
                      }}
                    >
                      Keep my edits; enable Save
                    </Button>
                  </>
                )}
              </Notice>
            )}
            <fieldset disabled={busy}>
              <div className="field" data-field="alias">
                <label htmlFor="alias">Alias</label>
                <input
                  id="alias"
                  ref={aliasInput}
                  required
                  value={candidate.alias}
                  onChange={(e) => {
                    update({ alias: e.target.value });
                    setAliasError('');
                  }}
                  aria-describedby={`alias-count${aliasError ? ' alias-error' : ''}`}
                  aria-invalid={Boolean(aliasError)}
                  autoComplete="off"
                />
                <FieldValidationCallout id="alias-error" message={aliasError} />
                <small id="alias-count" className="muted">
                  {[...candidate.alias].length} / 40 characters
                </small>
              </div>
              <fieldset data-field="avatarKey">
                <legend>Avatar</legend>
                <FieldFeedback errors={fieldErrors} path="avatarKey" />
                <div className="student-editor-avatars">
                  {(['AVATAR_1', 'AVATAR_2'] as const).map((key, index) => (
                    <label className="choice-pill" key={key}>
                      <input
                        type="radio"
                        name="avatar"
                        checked={candidate.avatarKey === key}
                        onChange={() => update({ avatarKey: key })}
                      />
                      <Avatar avatarKey={key} large />
                      <span>Avatar {index + 1}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset data-field="language">
                <legend>Instructional language</legend>
                <FieldFeedback errors={fieldErrors} path="language" />
                <div className="student-editor-pairs">
                  {(
                    [
                      ['en', 'English (EN)'],
                      ['ms', 'Bahasa Melayu (BM)'],
                    ] as const
                  ).map(([lang, label]) => (
                    <label className="choice-pill" key={lang}>
                      <input
                        type="radio"
                        name="language"
                        checked={(candidate.settings.language ?? 'en') === lang}
                        onChange={() => settings({ language: lang })}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset data-field="optionCount">
                <legend>Picture choices</legend>
                <FieldFeedback errors={fieldErrors} path="optionCount" />
                <div className="student-editor-pairs">
                  <label className="choice-pill">
                    <input
                      type="radio"
                      name="options"
                      checked={candidate.settings.optionCount === 2}
                      onChange={() => settings({ optionCount: 2 })}
                    />
                    Two options
                  </label>
                  <label className="choice-pill">
                    <input
                      type="radio"
                      name="options"
                      checked={candidate.settings.optionCount === 3}
                      onChange={() => settings({ optionCount: 3 })}
                    />
                    Three options
                  </label>
                </div>
                <p className="muted">Sorting activities always use three cards.</p>
              </fieldset>
              <fieldset>
                <legend>Learning supports</legend>
                <FieldFeedback errors={fieldErrors} path="soundEnabled" />
                <FieldFeedback errors={fieldErrors} path="celebrationEnabled" />
                <label className="toggle-row" data-field="soundEnabled">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={candidate.settings.soundEnabled}
                    onChange={(e) => settings({ soundEnabled: e.target.checked })}
                  />
                  <Icon name={candidate.settings.soundEnabled ? 'sound' : 'sound-off'} />
                  <span>Sound · {candidate.settings.soundEnabled ? 'On' : 'Off'}</span>
                </label>
                <label className="toggle-row" data-field="celebrationEnabled">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={candidate.settings.celebrationEnabled}
                    onChange={(e) => settings({ celebrationEnabled: e.target.checked })}
                  />
                  <Icon name="celebration" />
                  <span>Celebration · {candidate.settings.celebrationEnabled ? 'On' : 'Off'}</span>
                </label>
              </fieldset>
              <fieldset data-field="rewardKind">
                <legend>Participation reward</legend>
                <FieldFeedback errors={fieldErrors} path="rewardKind" />
                <div className="student-editor-pairs">
                  {(['STAR', 'LEAF'] as const).map((kind) => (
                    <label className="choice-pill" key={kind}>
                      <input
                        type="radio"
                        name="reward"
                        checked={candidate.settings.rewardKind === kind}
                        onChange={() => settings({ rewardKind: kind })}
                      />
                      <Icon name={kind === 'STAR' ? 'star' : 'leaf'} />
                      {kind === 'STAR' ? 'Star' : 'Leaf'}
                    </label>
                  ))}
                </div>
              </fieldset>
            </fieldset>
            {error && (
              <div id="profile-error">
                <Notice tone="danger" title="Profile not saved">
                  {error}
                </Notice>
              </div>
            )}
          </div>
          <div className="actions profile-editor-footer">
            <Button
              data-safe
              variant="quiet"
              onClick={() => (dirty ? setLeaving(true) : onClose())}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button type="submit" pending={busy} disabled={stale}>
              {saveLabel}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function FieldFeedback({
  errors,
  path,
}: {
  errors: { path: string; message: string }[];
  path: string;
}) {
  const matching = errors.filter((error) => error.path.split(/[./]/).at(-1) === path);
  return matching.length ? (
    <FieldValidationCallout messages={matching.map((entry) => entry.message)} />
  ) : null;
}
