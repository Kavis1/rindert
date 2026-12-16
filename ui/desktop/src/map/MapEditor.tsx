import { useEffect, useState, type FormEvent } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import { defineMessages, useIntl } from '../i18n';
import { Button } from '../components/ui/button';
import { MapViewport } from './MapViewport';
import {
  mapPartSchema,
  type MapEdit,
  type MapEditResult,
  type MapPart,
  type MapState,
} from './schema';

const messages = defineMessages({
  canvas: { id: 'rindert.map.canvas', defaultMessage: 'Map viewport' },
  fit: { id: 'rindert.map.fit', defaultMessage: 'Frame map' },
  add: { id: 'rindert.map.add', defaultMessage: 'New part' },
  empty: { id: 'rindert.map.empty', defaultMessage: 'No parts in this map.' },
  select: { id: 'rindert.map.select', defaultMessage: 'Select a part to edit it.' },
  parts: { id: 'rindert.map.parts', defaultMessage: 'Map parts' },
  name: { id: 'rindert.map.name', defaultMessage: 'Part ID' },
  shape: { id: 'rindert.map.shape', defaultMessage: 'Shape' },
  block: { id: 'rindert.map.block', defaultMessage: 'Block' },
  ball: { id: 'rindert.map.ball', defaultMessage: 'Ball' },
  cylinder: { id: 'rindert.map.cylinder', defaultMessage: 'Cylinder' },
  position: { id: 'rindert.map.position', defaultMessage: 'Position (studs)' },
  size: { id: 'rindert.map.size', defaultMessage: 'Size (studs)' },
  rotation: { id: 'rindert.map.rotation', defaultMessage: 'Rotation (degrees)' },
  axis: { id: 'rindert.map.axis', defaultMessage: '{label}, {axis} axis' },
  color: { id: 'rindert.map.color', defaultMessage: 'Color' },
  save: { id: 'rindert.map.save', defaultMessage: 'Validate and place' },
  pending: { id: 'rindert.map.pending', defaultMessage: 'Checking placement…' },
  remove: { id: 'rindert.map.remove', defaultMessage: 'Remove part' },
  saved: { id: 'rindert.map.saved', defaultMessage: 'Map saved.' },
  conflict: { id: 'rindert.map.conflict', defaultMessage: 'Objects on the map overlap.' },
  collision: { id: 'rindert.map.collision', defaultMessage: '{part} overlaps {other}' },
  stale: {
    id: 'rindert.map.stale',
    defaultMessage: 'The map changed. Select the part again to edit the latest version.',
  },
  missing: { id: 'rindert.map.missing', defaultMessage: 'This part is no longer in the map.' },
  invalid: {
    id: 'rindert.map.invalid',
    defaultMessage: 'Check the part ID, dimensions and coordinates.',
  },
  validation_unavailable: {
    id: 'rindert.map.validationUnavailable',
    defaultMessage: 'Could not check collisions. Try again.',
  },
  readError: { id: 'rindert.map.readError', defaultMessage: 'The map file could not be read.' },
  writeError: { id: 'rindert.map.writeError', defaultMessage: 'The map could not be saved.' },
  modelError: {
    id: 'rindert.map.robloxLoadError',
    defaultMessage: 'A Roblox model could not be loaded.',
  },
  modelId: { id: 'rindert.map.robloxAssetId', defaultMessage: 'Roblox Asset ID: {id}' },
  graphicsError: {
    id: 'rindert.map.graphicsError',
    defaultMessage: 'The 3D viewport requires WebGL. You can still edit parts in the list.',
  },
});

const axisNames = ['X', 'Y', 'Z'] as const;
const transformFields = ['position', 'size', 'rotation'] as const;
const mapShapes = mapPartSchema.shape.shape.options;
const fieldStyle =
  'min-w-0 w-full rounded border border-border-primary bg-background-primary px-2 py-1 text-sm';
const emptyParts: MapPart[] = [];

type Draft = { part: MapPart; revision: number; isNew: boolean };

export default function MapEditor({ directory }: { directory: string }) {
  const intl = useIntl();
  const t = intl.formatMessage;
  const [state, setState] = useState<MapState>();
  const [draft, setDraft] = useState<Draft>();
  const [frame, setFrame] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'readError' | 'writeError' | 'invalid'>();
  const [result, setResult] = useState<MapEditResult>();
  const [unavailable, setUnavailable] = useState(false);
  const [modelError, setModelError] = useState(false);

  useEffect(() => {
    let running = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const next = await window.electron.readProjectMap(directory);
        if (!running) return;
        setState((previous) =>
          JSON.stringify(previous) === JSON.stringify(next) ? previous : next
        );
        setError((current) => (current === 'readError' ? undefined : current));
      } catch {
        if (running) setError('readError');
      } finally {
        if (running) timer = setTimeout(refresh, 750);
      }
    };
    void refresh();
    return () => {
      running = false;
      clearTimeout(timer);
    };
  }, [directory]);

  const parts = state?.scene.parts ?? emptyParts;
  const feedback = result?.revision === state?.scene.revision ? result : state?.lastResult;

  function select(id: string) {
    const part = parts.find((object) => object.id === id);
    if (!part || !state || busy) return;
    setError(undefined);
    setResult(undefined);
    setDraft({ part, revision: state.scene.revision, isNew: false });
  }

  function add() {
    if (!state) return;
    setError(undefined);
    setResult(undefined);
    setDraft({
      revision: state.scene.revision,
      isNew: true,
      part: {
        id: `part-${window.crypto.randomUUID().slice(0, 8)}`,
        shape: 'block',
        position: [0, 2, 0],
        size: [4, 4, 4],
        rotation: [0, 0, 0],
        color: '#78b49d',
      },
    });
  }

  function update(part: MapPart) {
    if (draft) setDraft({ ...draft, part });
  }

  async function apply(request: MapEdit) {
    setBusy(true);
    setError(undefined);
    try {
      const response = await window.electron.editProjectMap(directory, request);
      setResult(response);
      if (response.status === 'saved') {
        setDraft(
          request.action === 'put'
            ? { part: request.part, revision: response.revision, isNew: false }
            : undefined
        );
      }
      setState(await window.electron.readProjectMap(directory));
    } catch {
      setError('writeError');
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || busy) return;
    const parsed = mapPartSchema.safeParse(draft.part);
    if (!parsed.success || (draft.isNew && parts.some(({ id }) => id === parsed.data.id))) {
      setError('invalid');
      return;
    }
    void apply({ action: 'put', revision: draft.revision, part: parsed.data });
  }

  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-border-primary bg-background-primary p-3">
      <header className="flex flex-wrap justify-end gap-1">
        <Button
          size="sm"
          variant="ghost"
          disabled={unavailable}
          onClick={() => setFrame(frame + 1)}
        >
          <Maximize aria-hidden="true" /> {t(messages.fit)}
        </Button>
        <Button size="sm" variant="outline" disabled={!state || busy} onClick={add}>
          <Plus aria-hidden="true" /> {t(messages.add)}
        </Button>
      </header>
      <div className="h-64 overflow-hidden rounded-md">
        {unavailable ? (
          <p role="status" className="p-3 text-sm text-text-secondary">
            {t(messages.graphicsError)}
          </p>
        ) : (
          <MapViewport
            directory={directory}
            parts={parts}
            selected={draft?.part.id}
            title={t(messages.canvas)}
            frame={frame}
            onSelect={select}
            onUnavailable={() => setUnavailable(true)}
            onModelError={setModelError}
          />
        )}
      </div>
      {modelError && (
        <p role="status" className="text-sm">
          {t(messages.modelError)}
        </p>
      )}
      <div role="status" className="text-sm break-words">
        {busy
          ? t(messages.pending)
          : error
            ? t(messages[error])
            : feedback
              ? t(messages[feedback.status])
              : null}
        {!busy && !error && feedback?.status === 'conflict' && (
          <ul className="mt-1 max-h-24 overflow-y-auto list-disc ps-4">
            {feedback.conflicts.map(({ partId, otherId }) => (
              <li key={JSON.stringify([partId, otherId])}>
                {t(messages.collision, { part: partId, other: otherId })}
              </li>
            ))}
          </ul>
        )}
      </div>
      {parts.length ? (
        <ul
          aria-label={t(messages.parts)}
          className="flex max-h-28 flex-wrap gap-1 overflow-y-auto"
        >
          {parts.map(({ id }) => (
            <li key={id} className="max-w-full">
              <Button
                className="max-w-full"
                size="sm"
                variant={draft?.part.id === id ? 'secondary' : 'ghost'}
                aria-pressed={draft?.part.id === id}
                disabled={busy}
                onClick={() => select(id)}
              >
                <span className="truncate">{id}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-text-secondary">{t(messages.empty)}</p>
      )}
      {draft ? (
        <form onSubmit={save} className="grid gap-3 text-sm">
          <fieldset disabled={busy} className="grid grid-cols-2 gap-2">
            <label>
              {t(messages.name)}
              <input
                className={fieldStyle}
                value={draft.part.id}
                readOnly={!draft.isNew}
                onChange={(event) => update({ ...draft.part, id: event.target.value })}
              />
            </label>
            {draft.part.robloxModel ? (
              <span>{t(messages.modelId, { id: draft.part.robloxModel.assetId })}</span>
            ) : (
              <label>
                {t(messages.shape)}
                <select
                  className={fieldStyle}
                  value={draft.part.shape}
                  onChange={(event) =>
                    update({ ...draft.part, shape: event.target.value as MapPart['shape'] })
                  }
                >
                  {mapShapes.map((shape) => (
                    <option key={shape} value={shape}>
                      {t(messages[shape])}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {transformFields.map((field) => (
              <fieldset key={field} className="col-span-2 grid grid-cols-3 gap-2">
                <legend>{t(messages[field])}</legend>
                {axisNames.map((axis, index) => (
                  <label key={axis} className="flex min-w-0 items-center gap-1">
                    {axis}
                    <input
                      type="number"
                      step="any"
                      className={fieldStyle}
                      aria-label={t(messages.axis, { label: t(messages[field]), axis })}
                      value={
                        Number.isFinite(draft.part[field][index]) ? draft.part[field][index] : ''
                      }
                      onChange={(event) => {
                        const vector: MapPart[typeof field] = [...draft.part[field]];
                        vector[index] = event.target.valueAsNumber;
                        update({ ...draft.part, [field]: vector });
                      }}
                    />
                  </label>
                ))}
              </fieldset>
            ))}
            {!draft.part.robloxModel && (
              <label className="col-span-2 flex items-center gap-2">
                {t(messages.color)}
                <input
                  type="color"
                  value={draft.part.color}
                  onChange={(event) => update({ ...draft.part, color: event.target.value })}
                />
              </label>
            )}
            <div className="col-span-2 flex flex-wrap gap-2">
              <Button size="sm" type="submit">
                {t(messages.save)}
              </Button>
              {!draft.isNew && (
                <Button
                  size="sm"
                  type="button"
                  variant="ghost"
                  onClick={() =>
                    void apply({ action: 'remove', revision: draft.revision, id: draft.part.id })
                  }
                >
                  <Minus aria-hidden="true" /> {t(messages.remove)}
                </Button>
              )}
            </div>
          </fieldset>
        </form>
      ) : (
        parts.length > 0 && <p className="text-sm text-text-secondary">{t(messages.select)}</p>
      )}
    </section>
  );
}
