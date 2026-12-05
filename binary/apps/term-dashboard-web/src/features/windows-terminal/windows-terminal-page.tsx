import {
  API_PATHS,
  appearanceValueError,
  isWtColor,
  WT_APPEARANCE_KEYS,
  WT_SCHEME_COLORS,
  type SavePreview,
  type SaveResult,
  type WindowsTerminalAppearanceKey,
  type WindowsTerminalFileId,
  type WindowsTerminalSchemeView,
  type WindowsTerminalView,
} from '@dev-toolchain/term-config';
import {
  PlusIcon,
  RotateCwIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useInventory } from '../../app/shell-data';
import { StatePanel } from '../../components/state-panel';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';
import { useToast } from '../../components/ui/toast';
import { describeError, useApi } from '../../lib/api';
import { PageBody, PageHeader } from '../page-header';
import { SaveBar } from '../save/save-bar';
import { SaveReviewDialog } from '../save/save-review-dialog';
import { useUnsavedChangesGuard } from '../save/unsaved-changes';
import { useSaveFlow } from '../save/use-save-flow';
import { SchemaField } from '../schema-form/schema-field';
import {
  INVALID_FIELDS_REASON,
  useInvalidFields,
} from '../schema-form/use-invalid-fields';
import {
  computeEdits,
  emptyDrafts,
  fieldOf,
  initialValue,
  savedAppearance,
  toField,
  toJson,
  type Appearance,
  type Drafts,
  type TargetKey,
} from './windows-terminal-edits';

const SPECS = new Map(WT_APPEARANCE_KEYS.map((s) => [s.key, s]));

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
      className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card px-4 py-3"
    >
      <h2 className="font-mono text-sm font-semibold">{title}</h2>
      {description && (
        <p className="text-sm text-muted-foreground">{description}</p>
      )}
      {children}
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

/** The appearance keys a target sets, each with a control and a remove button. */
function AppearanceEditor({
  value,
  saved,
  onChange,
  onValidityChange,
}: {
  value: Appearance;
  saved: Appearance;
  onChange: (next: Appearance) => void;
  onValidityChange: (id: string, invalid: boolean) => void;
}) {
  const setKeys = WT_APPEARANCE_KEYS.filter((s) => s.key in value);
  const unsetKeys = WT_APPEARANCE_KEYS.filter((s) => !(s.key in value));
  const remove = (key: WindowsTerminalAppearanceKey) => {
    const next = { ...value };
    delete next[key];
    onChange(next);
  };
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {setKeys.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No appearance settings here; Windows Terminal uses its defaults.
        </p>
      )}
      <div className="flex min-w-0 flex-col divide-y">
        {setKeys.map((spec) => (
          <div key={spec.key} className="flex min-w-0 items-start gap-2">
            <div className="min-w-0 flex-1">
              <SchemaField
                field={fieldOf(spec)}
                value={toField(value[spec.key])}
                error={appearanceValueError(spec.key, value[spec.key] ?? null)}
                onValidityChange={(bad) => onValidityChange(spec.key, bad)}
                modified={
                  JSON.stringify(value[spec.key]) !==
                  JSON.stringify(saved[spec.key])
                }
                onReset={
                  spec.key in saved
                    ? () => onChange({ ...value, [spec.key]: saved[spec.key] })
                    : undefined
                }
                onChange={(v) =>
                  onChange({ ...value, [spec.key]: toJson(spec, v) })
                }
              />
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="mt-3"
              aria-label={`Remove ${spec.label}`}
              onClick={() => remove(spec.key)}
            >
              <Trash2Icon aria-hidden />
            </Button>
          </div>
        ))}
      </div>
      {unsetKeys.length > 0 && (
        <Select
          value=""
          onValueChange={(key) => {
            const spec = SPECS.get(key as WindowsTerminalAppearanceKey);
            if (spec) onChange({ ...value, [spec.key]: initialValue(spec) });
          }}
        >
          <SelectTrigger aria-label="Add a setting" className="sm:max-w-xs">
            <SelectValue placeholder="Add a setting…" />
          </SelectTrigger>
          <SelectContent>
            {unsetKeys.map((s) => (
              <SelectItem key={s.key} value={s.key}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

function SchemesEditor({
  schemes,
  saved,
  onChange,
  onValidityChange,
}: {
  schemes: WindowsTerminalSchemeView[];
  saved: WindowsTerminalSchemeView[];
  onChange: (next: WindowsTerminalSchemeView[]) => void;
  onValidityChange: (id: string, invalid: boolean) => void;
}) {
  const [name, setName] = useState('');
  const trimmed = name.trim();
  const taken = schemes.some((s) => s.name === trimmed);
  const setColor = (i: number, color: string, v: string) =>
    onChange(
      schemes.map((s, j) =>
        j === i
          ? {
              ...s,
              colors: {
                ...s.colors,
                [color]: /^[0-9a-f]{6}$/i.test(v) ? `#${v}` : v,
              },
            }
          : s,
      ),
    );
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {schemes.map((scheme, i) => {
        const before = saved.find((s) => s.name === scheme.name);
        return (
          <details key={scheme.name} className="rounded-md border px-3 py-2">
            <summary className="flex cursor-pointer items-center gap-2 font-mono text-sm">
              <span className="flex gap-0.5" aria-hidden>
                {(
                  ['background', 'foreground', 'red', 'green', 'blue'] as const
                ).map((c) => (
                  <span
                    key={c}
                    className="inline-block size-3 rounded-sm border"
                    style={{ background: scheme.colors[c] ?? 'transparent' }}
                  />
                ))}
              </span>
              {scheme.name}
              {!before && (
                <span className="text-xs text-muted-foreground">(new)</span>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto"
                aria-label={`Remove scheme ${scheme.name}`}
                onClick={(e) => {
                  e.preventDefault();
                  onChange(schemes.filter((_, j) => j !== i));
                }}
              >
                <Trash2Icon aria-hidden />
              </Button>
            </summary>
            <div className="flex min-w-0 flex-col divide-y">
              {WT_SCHEME_COLORS.map((color) => {
                const id = `scheme:${scheme.name}:${color}`;
                const v = scheme.colors[color] ?? '';
                return (
                  <SchemaField
                    key={color}
                    field={{ id, label: color, kind: 'color' }}
                    value={v}
                    error={v === '' || isWtColor(v) ? null : 'Use #rrggbb'}
                    onValidityChange={(bad) => onValidityChange(id, bad)}
                    modified={
                      before !== undefined && v !== (before.colors[color] ?? '')
                    }
                    onReset={
                      before?.colors[color]
                        ? () =>
                            setColor(i, color, before.colors[color] as string)
                        : undefined
                    }
                    onChange={(next) => setColor(i, color, String(next))}
                  />
                );
              })}
            </div>
          </details>
        );
      })}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Input
          aria-label="New scheme name"
          placeholder="New scheme name"
          value={name}
          className="sm:max-w-xs"
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          variant="outline"
          disabled={trimmed === '' || taken}
          onClick={() => {
            onChange([...schemes, { name: trimmed, colors: {} }]);
            setName('');
          }}
        >
          <PlusIcon aria-hidden />
          Add scheme
        </Button>
        {taken && (
          <span className="text-xs text-destructive">
            A scheme with that name exists.
          </span>
        )}
      </div>
    </div>
  );
}

type ViewState =
  | { status: 'loading' }
  | { status: 'ready'; data: WindowsTerminalView }
  | { status: 'error'; error: Error };

/** settings.json of `fileId`, loaded again on `reload` and on a file switch. */
function useSettingsView(fileId: WindowsTerminalFileId | null) {
  const api = useApi();
  const [view, setView] = useState<ViewState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!fileId) return;
    let active = true;
    api.get<WindowsTerminalView>(API_PATHS.windowsTerminal(fileId)).then(
      (data) => active && setView({ status: 'ready', data }),
      (error: unknown) =>
        active &&
        setView({
          status: 'error',
          error: error instanceof Error ? error : new Error(String(error)),
        }),
    );
    return () => {
      active = false;
    };
  }, [api, fileId, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { view, reload };
}

/**
 * Windows Terminal: appearance settings of `profiles.defaults` and of each
 * profile, and color schemes. Everything else in settings.json (and every
 * comment) is left as it is; each save shows the diff first.
 */
export function WindowsTerminalPage() {
  const api = useApi();
  const toast = useToast();
  const inventory = useInventory();
  const files =
    inventory.status === 'ready'
      ? (inventory.data.windowsTerminal?.files ?? [])
      : [];
  const installed = files.filter((f) => f.exists);
  const [fileId, setFileId] = useState<WindowsTerminalFileId | null>(null);
  const current = fileId ?? installed[0]?.id ?? null;

  const { view, reload } = useSettingsView(current);
  const data = view.status === 'ready' ? view.data : null;
  const [drafts, setDrafts] = useState<Drafts>(emptyDrafts);
  const [target, setTarget] = useState<TargetKey>('defaults');
  // A new or reloaded file starts without drafts, on a target it has.
  useEffect(() => {
    setDrafts(emptyDrafts());
    if (!data) return;
    setTarget((t) => {
      const ok =
        t === 'defaults'
          ? data.defaultsSupported
          : data.profiles.some((p) => p.guid === t);
      if (ok) return t;
      return data.defaultsSupported
        ? 'defaults'
        : (data.profiles.find((p) => p.guid)?.guid ?? 'defaults');
    });
  }, [data]);

  const edits = useMemo(
    () => (data ? computeEdits(data, drafts) : []),
    [data, drafts],
  );
  const guard = useUnsavedChangesGuard(edits.length > 0);
  const flow = useSaveFlow();
  const { invalid, onValidityChange } = useInvalidFields();

  if (inventory.status === 'ready' && installed.length === 0) {
    return (
      <PageBody>
        <PageHeader title="Windows Terminal" />
        <StatePanel tone="empty" title="Windows Terminal settings not found">
          td looks for settings.json of Windows Terminal, Windows Terminal
          Preview and an unpackaged install. Start Windows Terminal once so it
          writes its settings.
        </StatePanel>
      </PageBody>
    );
  }

  const appearance =
    data && (drafts.targets[target] ?? savedAppearance(data, target));
  const schemes = data ? (drafts.schemes ?? data.schemes) : [];
  const editable = Boolean(
    data && data.exists && !data.parseError && !data.readOnly,
  );

  const review = () => {
    if (!data || !current || edits.length === 0) return;
    const body = { edits, baseMtimeMs: data.mtimeMs };
    void flow.start({
      title: `Save ${data.label} settings`,
      description:
        'Only the appearance keys and schemes you changed are written; comments and every other setting stay as they are.',
      language: 'javascript',
      preview: async () => ({
        previews: [
          await api.request<SavePreview>(
            'POST',
            API_PATHS.windowsTerminalAction(current, 'preview'),
            body,
          ),
        ],
      }),
      apply: async () => {
        const result = await api.request<SaveResult>(
          'POST',
          API_PATHS.windowsTerminalAction(current, 'save'),
          body,
        );
        toast({
          tone: 'success',
          title: `${data.label} settings saved`,
          description: result.backup
            ? `Backup: ${result.backup.path}. Windows Terminal applies them right away.`
            : 'Windows Terminal applies them right away.',
        });
        reload();
      },
    });
  };

  return (
    <PageBody>
      <PageHeader
        title="Windows Terminal"
        description={data?.path ?? 'settings.json'}
      />
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center">
        {installed.length > 1 && (
          <Select
            value={current ?? undefined}
            onValueChange={(v) =>
              guard.confirmDiscard(() => setFileId(v as WindowsTerminalFileId))
            }
          >
            <SelectTrigger aria-label="Install" className="sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {installed.map((f) => (
                <SelectItem key={f.id} value={f.id}>
                  {f.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {data && (
          <Select value={target} onValueChange={(v) => setTarget(v)}>
            <SelectTrigger aria-label="Profile" className="sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="defaults" disabled={!data.defaultsSupported}>
                Defaults (every profile)
              </SelectItem>
              {data.profiles
                .filter((p) => p.guid !== null)
                .map((p) => (
                  <SelectItem key={p.guid} value={p.guid as string}>
                    {p.name}
                    {p.hidden ? ' (hidden)' : ''}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {view.status === 'loading' && (
        <StatePanel tone="loading" title="Reading settings.json…" />
      )}
      {view.status === 'error' && (
        <StatePanel
          tone="error"
          title="Could not read settings.json"
          action={
            <Button variant="outline" size="sm" onClick={reload}>
              <RotateCwIcon aria-hidden />
              Retry
            </Button>
          }
        >
          {describeError(view.error, 'Windows Terminal settings')}
        </StatePanel>
      )}
      {data?.parseError && (
        <Note>
          settings.json does not parse ({data.parseError}). Fix it in Windows
          Terminal's settings editor; td edits only a valid file.
        </Note>
      )}
      {data?.readOnly && <Note>Read-only: {data.readOnly}</Note>}
      {data && !data.defaultsSupported && (
        <Note>
          This file lists profiles without a defaults section, so settings for
          every profile are not available; edit profiles one by one.
        </Note>
      )}

      {editable && appearance && data && (
        <Section
          title={
            target === 'defaults'
              ? 'Appearance of every profile'
              : `Appearance of ${data.profiles.find((p) => p.guid === target)?.name ?? 'the profile'}`
          }
          description={
            target === 'defaults'
              ? 'profiles.defaults: a profile setting the same key overrides it.'
              : undefined
          }
        >
          <AppearanceEditor
            value={appearance}
            saved={savedAppearance(data, target)}
            onValidityChange={onValidityChange}
            onChange={(next) =>
              setDrafts((d) => ({
                ...d,
                targets: { ...d.targets, [target]: next },
              }))
            }
          />
        </Section>
      )}
      {editable && data && (
        <Section
          title="Color schemes"
          description="Schemes a profile can name in Color scheme."
        >
          <SchemesEditor
            schemes={schemes}
            saved={data.schemes}
            onValidityChange={onValidityChange}
            onChange={(next) => setDrafts((d) => ({ ...d, schemes: next }))}
          />
        </Section>
      )}

      <SaveBar
        count={edits.length}
        label="unsaved change"
        busy={flow.previewing}
        disabled={invalid.size > 0}
        disabledReason={invalid.size > 0 ? INVALID_FIELDS_REASON : undefined}
        onDiscard={() => guard.confirmDiscard(() => setDrafts(emptyDrafts()))}
        onReview={review}
      />
      <SaveReviewDialog {...flow.dialog} />
      {guard.dialog}
    </PageBody>
  );
}
