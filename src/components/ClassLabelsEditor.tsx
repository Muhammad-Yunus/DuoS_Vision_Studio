import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  LABEL_PRESETS,
  normalizeClassLabels,
  normalizeEnabledClassIds,
  parseClassLabelsInput,
  serializeClassLabels,
} from '../shared/classLabels.ts';

interface ClassLabelsEditorProps {
  classLabels: unknown;
  enabledClassIds: unknown;
  numClasses: number;
  onChange: (patch: {
    classLabels: string[];
    enabledClassIds?: number[];
    classes: string;
    numClasses?: number;
  }) => void;
}

function buildClassesSummary(labels: string[], enabledIds: number[] | null): string {
  if (labels.length === 0) return 'all';
  if (enabledIds === null) return 'all';
  if (enabledIds.length === 0) return '';
  return enabledIds
    .map((id) => labels[id])
    .filter(Boolean)
    .join(',');
}

export function ClassLabelsEditor({
  classLabels,
  enabledClassIds,
  numClasses,
  onChange,
}: ClassLabelsEditorProps) {
  const labels = useMemo(() => normalizeClassLabels(classLabels), [classLabels]);
  const enabledList = useMemo(
    () => normalizeEnabledClassIds(enabledClassIds, labels.length),
    [enabledClassIds, labels.length]
  );

  const [mode, setMode] = useState<'filter' | 'edit'>(() =>
    labels.length > 0 ? 'filter' : 'edit'
  );
  const [draftText, setDraftText] = useState(() => serializeClassLabels(labels));
  const [search, setSearch] = useState('');
  const [presetValue, setPresetValue] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Sync textarea draft when external updates happen (e.g., Extract Labels or Bind TPU)
  useEffect(() => {
    setDraftText(serializeClassLabels(labels));
  }, [labels]);

  // Keep enabled set derived cleanly from labels
  const enabledSet = useMemo(() => {
    if (enabledList === null) return new Set(labels.map((_, idx) => idx));
    return new Set(enabledList);
  }, [enabledList, labels]);

  const countMatches = labels.length > 0 && labels.length === numClasses;
  const countMismatch = labels.length > 0 && labels.length !== numClasses;
  const activeCount = enabledList === null ? labels.length : enabledList.length;

  const commitLabels = (nextLabels: string[], nextEnabled?: number[] | null, syncNum = false) => {
    const clean = nextLabels.map((s) => s.trim()).filter(Boolean);
    const normalizedEnabled =
      nextEnabled === undefined
        ? normalizeEnabledClassIds(enabledClassIds, clean.length)
        : nextEnabled === null
          ? null
          : normalizeEnabledClassIds(nextEnabled, clean.length);
    const patch: {
      classLabels: string[];
      enabledClassIds?: number[];
      classes: string;
      numClasses?: number;
    } = {
      classLabels: clean,
      enabledClassIds: normalizedEnabled ?? undefined,
      classes: buildClassesSummary(clean, normalizedEnabled),
    };
    if (syncNum && clean.length > 0) {
      patch.numClasses = clean.length;
    }
    onChange(patch);
  };

  const applyDraftText = () => {
    const parsed = parseClassLabelsInput(draftText);
    commitLabels(parsed, null);
    setDraftText(serializeClassLabels(parsed));
    setStatusMsg(parsed.length > 0 ? `Saved ${parsed.length} labels` : 'Labels cleared');
    if (parsed.length > 0) setMode('filter');
  };

  const handlePresetChange = (presetId: string) => {
    setPresetValue('');
    if (!presetId) return;
    if (presetId === 'clear') {
      commitLabels([], null);
      setDraftText('');
      setMode('edit');
      setStatusMsg('Cleared labels');
      return;
    }
    const preset = LABEL_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    commitLabels(preset.labels, null, preset.labels.length === numClasses);
    setDraftText(serializeClassLabels(preset.labels));
    setMode('filter');
    setStatusMsg(`Loaded preset: ${preset.label}`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseClassLabelsInput(text);
      if (parsed.length === 0) {
        setStatusMsg(`No valid labels found in ${file.name}`);
        return;
      }
      commitLabels(parsed, null);
      setDraftText(serializeClassLabels(parsed));
      setMode('filter');
      setStatusMsg(`Imported ${parsed.length} labels from ${file.name}`);
    } catch (err) {
      setStatusMsg(`Import failed: ${(err as Error).message}`);
    }
  };

  const toggleClass = (idx: number) => {
    const next = new Set(enabledSet);
    if (next.has(idx)) next.delete(idx);
    else next.add(idx);
    const sorted = Array.from(next).sort((a, b) => a - b);
    commitLabels(labels, sorted.length === labels.length ? null : sorted);
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return labels
      .map((label, idx) => ({ idx, label }))
      .filter((item) => !q || item.label.toLowerCase().includes(q) || String(item.idx).includes(q));
  }, [labels, search]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-600">Class Labels & Filter</span>
        <span
          className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums font-medium ${
            countMatches
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              : countMismatch
                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                : 'bg-slate-100 text-slate-600 border border-slate-200'
          }`}
        >
          {labels.length}/{numClasses}
        </span>
      </div>

      {/* Controls: preset + import + view toggle */}
      <div className="flex items-center gap-1">
        <select
          value={presetValue}
          onChange={(e) => handlePresetChange(e.target.value)}
          aria-label="Load label preset"
          className="flex-1 min-w-0 h-7 px-2 text-[11px] bg-white border border-slate-300 rounded text-slate-700 outline-none focus:border-[#107C41]"
        >
          <option value="">Preset...</option>
          {LABEL_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          <option value="clear">Clear All</option>
        </select>

        <input
          ref={fileRef}
          type="file"
          accept=".txt,.names,.json"
          onChange={(e) => void handleImportFile(e)}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="h-7 px-2 text-[10.5px] font-medium bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-50 whitespace-nowrap"
        >
          Import
        </button>

        <div className="flex rounded border border-slate-300 overflow-hidden shrink-0">
          <button
            type="button"
            onClick={() => setMode('filter')}
            className={`h-7 px-2 text-[10.5px] font-medium ${
              mode === 'filter'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            Filter
          </button>
          <button
            type="button"
            onClick={() => setMode('edit')}
            className={`h-7 px-2 text-[10.5px] font-medium border-l border-slate-300 ${
              mode === 'edit'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            Text
          </button>
        </div>
      </div>

      {countMismatch && (
        <div className="flex items-center justify-between gap-2 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] text-amber-900">
          <span>
            {labels.length} labels ≠ Num Classes ({numClasses})
          </span>
          <button
            type="button"
            onClick={() => onChange({ classLabels: labels, enabledClassIds: enabledList ?? undefined, classes: buildClassesSummary(labels, enabledList), numClasses: labels.length })}
            className="shrink-0 font-semibold underline hover:text-amber-950"
          >
            Sync ({labels.length})
          </button>
        </div>
      )}

      {mode === 'edit' ? (
        <div className="space-y-1">
          <textarea
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            rows={6}
            placeholder={'person\nbicycle\ncar\n(1 label per line, JSON array, or Ultralytics dict)'}
            className="w-full p-2 font-mono text-[10.5px] leading-snug bg-white border border-slate-300 rounded text-slate-800 outline-none focus:border-[#107C41] resize-y"
          />
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <span className="text-slate-500">
              {parseClassLabelsInput(draftText).length} parsed line(s)
            </span>
            <button
              type="button"
              onClick={applyDraftText}
              className="h-6 px-2.5 rounded bg-[#107C41] hover:bg-[#0D6B37] text-white font-medium text-[10.5px]"
            >
              Apply Labels
            </button>
          </div>
        </div>
      ) : labels.length === 0 ? (
        <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-2.5 py-2.5 text-[10.5px] text-slate-500 text-center">
          No labels set yet (firmware will display <code>cls0</code>, <code>cls1</code>...). Pick a preset, import <code>.txt/.names/.json</code>, edit text, or extract labels in <strong>Models</strong>.
        </div>
      ) : (
        <div className="border border-slate-200 rounded bg-white overflow-hidden">
          <div className="flex items-center gap-1.5 px-2 py-1 border-b border-slate-100 bg-slate-50/70">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search labels..."
              className="flex-1 min-w-0 h-5 px-1.5 text-[10.5px] bg-white border border-slate-200 rounded outline-none focus:border-[#107C41]"
            />
            <button
              type="button"
              onClick={() => commitLabels(labels, null)}
              className="text-[10px] font-medium text-emerald-700 hover:underline shrink-0"
            >
              All
            </button>
            <button
              type="button"
              onClick={() => commitLabels(labels, [])}
              className="text-[10px] font-medium text-slate-500 hover:underline shrink-0"
            >
              None
            </button>
          </div>
          <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
            {filteredItems.map((item) => (
              <label
                key={item.idx}
                className="flex items-center gap-2 px-2 py-1 text-[10.5px] cursor-pointer hover:bg-slate-50 select-none"
              >
                <input
                  type="checkbox"
                  checked={enabledSet.has(item.idx)}
                  onChange={() => toggleClass(item.idx)}
                  className="w-3.5 h-3.5 accent-[#107C41] rounded shrink-0"
                />
                <span className="font-mono text-[10px] text-slate-400 w-5 text-right tabular-nums shrink-0">
                  {item.idx}
                </span>
                <span className="font-mono text-slate-800 truncate">{item.label}</span>
              </label>
            ))}
            {filteredItems.length === 0 && (
              <div className="px-2 py-2 text-[10px] text-slate-400 text-center">
                No matching labels
              </div>
            )}
          </div>
          <div className="px-2 py-1 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between text-[10px] text-slate-500">
            <span>
              {activeCount === labels.length
                ? `All ${labels.length} classes active`
                : `${activeCount} / ${labels.length} classes active`}
            </span>
            <button
              type="button"
              onClick={() => setMode('edit')}
              className="text-slate-600 hover:text-slate-900 underline"
            >
              Edit list
            </button>
          </div>
        </div>
      )}

      {statusMsg && (
        <div className="text-[10px] text-slate-500 leading-tight">{statusMsg}</div>
      )}
    </div>
  );
}
