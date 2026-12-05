import {
  API_PATHS,
  emptyPowerShellModel,
  FILE_LABELS,
  validatePowerShellModel,
  type PowerShellBlockModel,
  type PowerShellFileId,
  type PowerShellFileView,
  type SavePreview,
  type SaveResult,
} from '@dev-toolchain/term-config';
import { RotateCwIcon, TriangleAlertIcon } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useInventory } from '../../app/shell-data';
import { StatePanel } from '../../components/state-panel';
import { Button } from '../../components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { useToast } from '../../components/ui/toast';
import { describeError, useApi } from '../../lib/api';
import { LazyCodeEditor } from '../monaco/lazy-editors';
import { PageBody, PageHeader } from '../page-header';
import { SaveBar } from '../save/save-bar';
import { SaveReviewDialog } from '../save/save-review-dialog';
import { useUnsavedChangesGuard } from '../save/unsaved-changes';
import { useSaveFlow } from '../save/use-save-flow';
import { SchemaField } from '../schema-form/schema-field';
import type { FieldDescriptor } from '../schema-form/types';
import {
  INVALID_FIELDS_REASON,
  useInvalidFields,
} from '../schema-form/use-invalid-fields';
import {
  normalizePowerShellModel,
  PSREADLINE_FIELDS,
  psReadLineValue,
  withPSReadLine,
} from './powershell-model';

type Mode = 'config' | 'monaco';

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

const FIELDS = {
  aliases: {
    id: 'aliases',
    label: 'Aliases',
    kind: 'pairs',
    partLabels: ['Name', 'Command'],
    summary:
      'Each becomes a function: gs → git status runs git status with the arguments you add.',
  },
  env: {
    id: 'env',
    label: 'Variables',
    kind: 'pairs',
    partLabels: ['Name', 'Value'],
    summary: 'Set as $env:NAME to the literal text (nothing is expanded).',
  },
  prompt: {
    id: 'prompt',
    label: 'Prompt',
    kind: 'text',
    placeholder: '"PS $($PWD.Path)> "',
    summary:
      'Body of function prompt { … }: one line of PowerShell that returns the prompt text. Empty keeps the default prompt.',
  },
} satisfies Record<string, FieldDescriptor>;

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col rounded-lg border bg-card px-4 py-3"
    >
      <h2 className="font-mono text-sm font-semibold">{title}</h2>
      {description && (
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      )}
      <div className="flex min-w-0 flex-col divide-y">{children}</div>
    </section>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div
      role="note"
      className="flex items-start gap-3 rounded-md border border-warn/40 p-3"
    >
      <TriangleAlertIcon
        className="mt-0.5 size-4 shrink-0 text-warn"
        aria-hidden
      />
      <p className="min-w-0 text-sm">{children}</p>
    </div>
  );
}

/** Config mode: aliases, variables, prompt and PSReadLine options. */
export function PowerShellConfigForm({
  model,
  saved,
  onChange,
  onValidityChange,
}: {
  model: PowerShellBlockModel;
  saved: PowerShellBlockModel;
  onChange: (model: PowerShellBlockModel) => void;
  onValidityChange?: (id: string, invalid: boolean) => void;
}) {
  const validity = (id: string) =>
    onValidityChange
      ? (invalid: boolean) => onValidityChange(id, invalid)
      : undefined;
  const set = (patch: Partial<PowerShellBlockModel>) =>
    onChange({ ...model, ...patch });
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Section
        title="Aliases"
        description="Written to the term-dashboard block of this profile."
      >
        <SchemaField
          onValidityChange={validity(FIELDS.aliases.id)}
          field={FIELDS.aliases}
          value={model.aliases.map((a): [string, string] => [
            a.name,
            a.command,
          ])}
          modified={!same(model.aliases, saved.aliases)}
          onReset={() => set({ aliases: saved.aliases })}
          onChange={(v) =>
            set({
              aliases: (v as [string, string][]).map(([name, command]) => ({
                name,
                command,
              })),
            })
          }
        />
      </Section>
      <Section title="Environment">
        <SchemaField
          onValidityChange={validity(FIELDS.env.id)}
          field={FIELDS.env}
          value={model.env.map((e): [string, string] => [e.name, e.value])}
          modified={!same(model.env, saved.env)}
          onReset={() => set({ env: saved.env })}
          onChange={(v) =>
            set({
              env: (v as [string, string][]).map(([name, value]) => ({
                name,
                value,
              })),
            })
          }
        />
      </Section>
      <Section title="Prompt">
        <SchemaField
          onValidityChange={validity(FIELDS.prompt.id)}
          field={FIELDS.prompt}
          value={model.prompt ?? ''}
          modified={(model.prompt ?? '') !== (saved.prompt ?? '')}
          onReset={() => set({ prompt: saved.prompt })}
          onChange={(v) => set({ prompt: String(v) })}
        />
      </Section>
      <Section
        title="PSReadLine"
        description="Line editing options (Set-PSReadLineOption). default leaves PSReadLine's own setting."
      >
        {PSREADLINE_FIELDS.map((f) => (
          <SchemaField
            key={f.id}
            onValidityChange={validity(f.id)}
            field={f}
            value={psReadLineValue(model.psReadLine, f.id)}
            modified={
              psReadLineValue(model.psReadLine, f.id) !==
              psReadLineValue(saved.psReadLine, f.id)
            }
            onReset={() =>
              set({
                psReadLine: withPSReadLine(
                  model.psReadLine,
                  f.id,
                  psReadLineValue(saved.psReadLine, f.id),
                ),
              })
            }
            onChange={(v) =>
              set({ psReadLine: withPSReadLine(model.psReadLine, f.id, v) })
            }
          />
        ))}
      </Section>
      {(model.extra ?? []).length > 0 && (
        <Section
          title="Other lines in the block"
          description="Lines td does not manage; they are kept as they are. Edit them in Monaco mode."
        >
          <pre className="overflow-auto py-2 font-mono text-xs">
            {(model.extra ?? []).join('\n')}
          </pre>
        </Section>
      )}
    </div>
  );
}

type ViewState =
  | { status: 'loading' }
  | { status: 'ready'; view: PowerShellFileView }
  | { status: 'error'; error: Error };

function useProfile(fileId: PowerShellFileId) {
  const api = useApi();
  const [state, setState] = useState<ViewState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    api.get<PowerShellFileView>(API_PATHS.powershellFile(fileId)).then(
      (view) => active && setState({ status: 'ready', view }),
      (error: unknown) =>
        active &&
        setState({
          status: 'error',
          error: error instanceof Error ? error : new Error(String(error)),
        }),
    );
    return () => {
      active = false;
    };
  }, [api, fileId, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const replace = useCallback(
    (view: PowerShellFileView) => setState({ status: 'ready', view }),
    [],
  );
  return { state, reload, replace };
}

/**
 * A PowerShell profile (`CurrentUserAllHosts`): Config mode edits the
 * `# >>> term-dashboard >>>` block, Monaco mode the whole file. Saves are
 * checked by the edition's PowerShell parser.
 */
export function PowerShellPage({ fileId }: { fileId: PowerShellFileId }) {
  const api = useApi();
  const toast = useToast();
  const inventory = useInventory();
  const info =
    inventory.status === 'ready'
      ? inventory.data.powershell?.find((p) => p.fileId === fileId)
      : undefined;
  const title = info?.label ?? FILE_LABELS[fileId];

  const [mode, setMode] = useState<Mode>('config');
  const { state, reload, replace } = useProfile(fileId);
  const view = state.status === 'ready' ? state.view : null;
  const [model, setModel] = useState<PowerShellBlockModel | null>(null);
  const [raw, setRaw] = useState('');

  // Keep a draft typed during a reload; reset it when it equals the old view.
  // During render, not in an effect, so no frame pairs the new view with
  // stale drafts.
  const [base, setBase] = useState<PowerShellFileView | null>(null);
  if (view && view !== base) {
    const prev = base;
    setBase(view);
    const prevModel = prev?.model ? normalizePowerShellModel(prev.model) : null;
    setModel((m) =>
      !prev || same(m, prevModel)
        ? view.model
          ? normalizePowerShellModel(view.model)
          : null
        : m,
    );
    setRaw((r) => (!prev || r === prev.content ? view.content : r));
  }

  const readOnly = view?.readOnly;
  const effectiveMode: Mode = view?.model && !readOnly ? mode : 'monaco';
  const saved = view?.model
    ? normalizePowerShellModel(view.model)
    : emptyPowerShellModel();
  const configDirty = Boolean(view && model && !same(model, saved));
  const rawDirty = Boolean(view && raw !== view.content);
  const dirty = effectiveMode === 'config' ? configDirty : rawDirty;
  const guard = useUnsavedChangesGuard(dirty);
  const flow = useSaveFlow();
  const { invalid, onValidityChange } = useInvalidFields();
  const problems =
    model && effectiveMode === 'config' ? validatePowerShellModel(model) : [];
  const blocked = Boolean(readOnly) || problems.length > 0 || invalid.size > 0;

  const resetDrafts = () => {
    if (!view) return;
    setModel(view.model ? normalizePowerShellModel(view.model) : null);
    setRaw(view.content);
  };

  const switchMode = (next: Mode) => {
    if (next === effectiveMode) return;
    guard.confirmDiscard(() => {
      resetDrafts();
      setMode(next);
    });
  };

  const afterSave = (
    result: SaveResult,
    previews: SavePreview[],
    savedModel: PowerShellBlockModel | null,
  ) => {
    if (view) {
      const written = previews.find((p) => p.fileId === result.fileId);
      replace({
        ...view,
        exists: true,
        mtimeMs: result.mtimeMs,
        content: written?.candidate ?? view.content,
        model: savedModel ?? view.model,
      });
    }
    toast({
      tone: 'success',
      title: `${title} profile saved`,
      description: result.backup
        ? `Backup: ${result.backup.path}. Open a new PowerShell to load it.`
        : 'Open a new PowerShell to load it.',
    });
    reload();
  };

  const review = () => {
    if (!view || view.readOnly) return;
    const base = { fileId, baseMtimeMs: view.mtimeMs };
    const config = effectiveMode === 'config' && model;
    const body = config ? { ...base, model } : { ...base, content: raw };
    const path = (action: 'preview' | 'save') =>
      config
        ? API_PATHS.powershellConfig(action)
        : API_PATHS.powershellRaw(action);
    void flow.start({
      title: `Save the ${title} profile${config ? ' (Config mode)' : ''}`,
      description: config
        ? 'Only the term-dashboard block changes. Review the diff before applying.'
        : undefined,
      language: 'powershell',
      preview: async () => ({
        previews: [
          await api.request<SavePreview>('POST', path('preview'), body),
        ],
      }),
      apply: async (previews) =>
        afterSave(
          await api.request<SaveResult>('POST', path('save'), body),
          previews,
          config ? model : null,
        ),
    });
  };

  return (
    <PageBody>
      <PageHeader
        title={title}
        description={
          <>
            {view?.path ?? info?.path ?? FILE_LABELS[fileId]}
            {view && !view.exists && ' (does not exist yet; saving creates it)'}
          </>
        }
      />
      {info && !info.installed && (
        <Note>
          {title} is not installed. td can still edit its profile, which it
          loads once installed.
        </Note>
      )}

      <Tabs
        value={effectiveMode}
        onValueChange={(v) => switchMode(v as Mode)}
        activationMode="manual"
      >
        <TabsList aria-label="Editing mode">
          <TabsTrigger
            value="config"
            disabled={!view?.model || Boolean(readOnly)}
          >
            Config
          </TabsTrigger>
          <TabsTrigger value="monaco">Monaco</TabsTrigger>
        </TabsList>
      </Tabs>

      {state.status === 'loading' && (
        <StatePanel tone="loading" title="Reading the profile…" />
      )}
      {state.status === 'error' && (
        <StatePanel
          tone="error"
          title="Could not read the profile"
          action={
            <Button variant="outline" size="sm" onClick={reload}>
              <RotateCwIcon aria-hidden />
              Retry
            </Button>
          }
        >
          {describeError(state.error, 'PowerShell profiles')}
        </StatePanel>
      )}
      {readOnly && (
        <Note>
          Read-only: {readOnly}. td shows the file but will not save it.
        </Note>
      )}
      {view?.modelError && !readOnly && (
        <Note>
          Config mode is off for this profile: {view.modelError}. Fix the
          markers in Monaco mode.
        </Note>
      )}

      {view && effectiveMode === 'config' && model && (
        <PowerShellConfigForm
          model={model}
          saved={saved}
          onChange={(m) => setModel(normalizePowerShellModel(m))}
          onValidityChange={onValidityChange}
        />
      )}
      {view && effectiveMode === 'monaco' && (
        <LazyCodeEditor
          value={raw}
          onChange={readOnly ? undefined : setRaw}
          readOnly={Boolean(readOnly)}
          height="60vh"
          language="powershell"
          ariaLabel={`${title} profile editor`}
        />
      )}

      {problems.length > 0 && (
        <ul
          role="alert"
          className="flex flex-col gap-1 rounded-md border border-destructive/50 p-3 text-sm text-destructive"
        >
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      <SaveBar
        count={dirty ? 1 : 0}
        label="file with unsaved changes"
        busy={flow.previewing}
        disabled={blocked}
        disabledReason={
          readOnly
            ? 'td will not save this file (see the note above).'
            : problems.length > 0
              ? 'Fix the problems above to save.'
              : invalid.size > 0
                ? INVALID_FIELDS_REASON
                : undefined
        }
        onDiscard={() => guard.confirmDiscard(resetDrafts)}
        onReview={review}
      />
      <SaveReviewDialog {...flow.dialog} />
      {guard.dialog}
    </PageBody>
  );
}
