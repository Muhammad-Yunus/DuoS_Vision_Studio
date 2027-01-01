import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRegular,
  ArrowSyncRegular,
  CheckmarkCircleFilled,
  CubeRegular,
  DismissRegular,
  FolderRegular,
} from '@fluentui/react-icons';

export interface RemoteDirEntry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  sizeBytes: number;
}

interface RemoteModelBrowserModalProps {
  open: boolean;
  initialDir?: string;
  boardIp: string;
  sshUser: string;
  sshPort: number;
  sshOk: boolean;
  onClose: () => void;
  onSelect: (entry: { name: string; path: string; sizeBytes: number }) => void;
}

const QUICK_DIRS = ['/mnt/data/models', '/mnt/data', '/root', '/tmp'];

export function RemoteModelBrowserModal({
  open,
  initialDir = '/mnt/data/models',
  boardIp,
  sshUser,
  sshPort,
  sshOk,
  onClose,
  onSelect,
}: RemoteModelBrowserModalProps) {
  const [currentDir, setCurrentDir] = useState(initialDir);
  const [pathInput, setPathInput] = useState(initialDir);
  const [parentDir, setParentDir] = useState<string | null>(null);
  const [entries, setEntries] = useState<RemoteDirEntry[]>([]);
  const [selected, setSelected] = useState<RemoteDirEntry | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const loadDir = useCallback(
    async (targetDir: string) => {
      if (!sshOk) {
        setError('SSH is not connected. Connect to the Milk-V Duo S over SSH first to browse remote models.');
        setEntries([]);
        return;
      }
      setLoading(true);
      setError(null);
      setNote(null);
      setSelected(null);
      try {
        const resp = await fetch('/api/board/browse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ boardIp, sshUser, sshPort, dir: targetDir }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          currentPath?: string;
          parentPath?: string | null;
          entries?: RemoteDirEntry[];
          fallbackNote?: string;
          error?: string;
        };
        if (!resp.ok || !data.ok) {
          setError(data.error || `Failed to browse ${targetDir} (HTTP ${resp.status})`);
          setEntries([]);
          return;
        }
        const resolved = data.currentPath || targetDir;
        setCurrentDir(resolved);
        setPathInput(resolved);
        setParentDir(data.parentPath ?? null);
        setEntries(Array.isArray(data.entries) ? data.entries : []);
        setNote(data.fallbackNote || null);
      } catch (err) {
        setError((err as Error).message);
        setEntries([]);
      } finally {
        setLoading(false);
      }
    },
    [boardIp, sshUser, sshPort, sshOk]
  );

  useEffect(() => {
    if (!open) return;
    const startDir = initialDir && initialDir.startsWith('/') ? initialDir : '/mnt/data/models';
    setPathInput(startDir);
    void loadDir(startDir);
  }, [open, initialDir, loadDir]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl rounded-lg border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[82vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <div>
            <h3 className="text-[13px] font-semibold text-slate-900">
              Locate Remote .cvimodel on Milk-V Duo S
            </h3>
            <p className="text-[10.5px] font-mono text-slate-500">
              {sshUser}@{boardIp}:{sshPort}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-800"
            title="Close"
          >
            <DismissRegular className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Bar */}
        <div className="border-b border-slate-200 px-3 py-2 space-y-2 bg-white">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!parentDir || loading || !sshOk}
              onClick={() => parentDir && void loadDir(parentDir)}
              title="Parent directory"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
            >
              <ArrowUpRegular className="w-3.5 h-3.5" />
            </button>
            <input
              type="text"
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && pathInput.trim()) {
                  void loadDir(pathInput.trim());
                }
              }}
              disabled={!sshOk}
              placeholder="/mnt/data/models"
              className="h-7 flex-1 min-w-0 rounded border border-slate-300 bg-white px-2 text-[11.5px] font-mono text-slate-800 focus:border-[#107C41] focus:outline-none disabled:bg-slate-100"
            />
            <button
              type="button"
              disabled={loading || !sshOk}
              onClick={() => void loadDir(pathInput.trim() || '/')}
              className="h-7 shrink-0 rounded border border-slate-300 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              Go
            </button>
            <button
              type="button"
              disabled={loading || !sshOk}
              onClick={() => void loadDir(currentDir)}
              title="Refresh"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
            >
              <ArrowSyncRegular className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {QUICK_DIRS.map((dir) => (
              <button
                key={dir}
                type="button"
                disabled={loading || !sshOk}
                onClick={() => void loadDir(dir)}
                className={`rounded border px-2 py-0.5 text-[10px] font-mono transition-colors ${
                  currentDir === dir
                    ? 'border-[#107C41] bg-[#ECFDF5] text-[#0C5E31] font-semibold'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {dir}
              </button>
            ))}
          </div>
        </div>

        {/* Status / Notices */}
        {error && (
          <div className="mx-3 mt-2 rounded border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-700">
            {error}
          </div>
        )}
        {note && !error && (
          <div className="mx-3 mt-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[10.5px] text-amber-800">
            {note}
          </div>
        )}

        {/* Directory Listing */}
        <div className="flex-1 min-h-[220px] overflow-y-auto px-3 py-2 divide-y divide-slate-100">
          {loading ? (
            <div className="py-10 text-center text-[11.5px] text-slate-500">
              Reading remote directory over SSH...
            </div>
          ) : !sshOk ? (
            <div className="py-10 text-center text-[11.5px] text-slate-500">
              Connect SSH first to browse folders on your Milk-V Duo S board.
            </div>
          ) : entries.length === 0 ? (
            <div className="py-10 text-center text-[11.5px] text-slate-400">
              No subdirectories or <code className="font-mono">.cvimodel</code> files found in{' '}
              <code className="font-mono">{currentDir}</code>.
            </div>
          ) : (
            entries.map((entry) => {
              const isSelected = selected?.path === entry.path;
              return (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => {
                    if (entry.type === 'dir') {
                      void loadDir(entry.path);
                    } else {
                      setSelected(entry);
                    }
                  }}
                  onDoubleClick={() => {
                    if (entry.type === 'file') {
                      onSelect({
                        name: entry.name,
                        path: entry.path,
                        sizeBytes: entry.sizeBytes,
                      });
                      onClose();
                    }
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 text-left rounded transition-colors ${
                    isSelected
                      ? 'bg-[#ECFDF5] text-[#0C5E31]'
                      : 'hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {entry.type === 'dir' ? (
                      <FolderRegular className="w-4 h-4 text-amber-500 shrink-0" />
                    ) : (
                      <CubeRegular className="w-4 h-4 text-violet-600 shrink-0" />
                    )}
                    <span className="truncate text-[11.5px] font-mono">{entry.name}</span>
                    {isSelected && (
                      <CheckmarkCircleFilled className="w-3.5 h-3.5 text-[#107C41] shrink-0" />
                    )}
                  </div>
                  <span className="shrink-0 text-[10px] font-mono text-slate-400">
                    {entry.type === 'dir'
                      ? 'DIR'
                      : `${(entry.sizeBytes / (1024 * 1024)).toFixed(2)} MB`}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-2.5">
          <div className="min-w-0 flex-1 text-[10.5px] font-mono text-slate-600 truncate">
            {selected ? selected.path : 'Only .cvimodel files can be selected'}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-slate-300 bg-white px-3 py-1 text-[11.5px] font-medium text-slate-700 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!selected || !sshOk}
              onClick={() => {
                if (!selected) return;
                onSelect({
                  name: selected.name,
                  path: selected.path,
                  sizeBytes: selected.sizeBytes,
                });
                onClose();
              }}
              className="rounded bg-[#107C41] px-3 py-1 text-[11.5px] font-medium text-white hover:bg-[#0C5E31] disabled:opacity-40"
            >
              Select Model
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
