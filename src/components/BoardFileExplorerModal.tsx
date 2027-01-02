import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownloadRegular,
  ArrowSyncRegular,
  ArrowUpRegular,
  DeleteRegular,
  DismissRegular,
  DocumentRegular,
  FolderOpenRegular,
  FolderRegular,
  LinkRegular,
} from '@fluentui/react-icons';

export interface BoardFileEntry {
  name: string;
  path: string;
  type: 'dir' | 'file' | 'symlink';
  sizeBytes: number;
  permissions: string;
  mtime: string;
  symlinkTarget?: string;
}

interface BoardFileExplorerModalProps {
  open: boolean;
  initialDir?: string;
  boardIp: string;
  sshUser: string;
  sshPort: number;
  sshOk: boolean;
  onClose: () => void;
}

const QUICK_DIRS = [
  '/mnt/data',
  '/mnt/data/recordings',
  '/mnt/data/models',
  '/mnt/cfg/param',
  '/tmp',
  '/',
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function BoardFileExplorerModal({
  open,
  initialDir = '/mnt/data/',
  boardIp,
  sshUser,
  sshPort,
  sshOk,
  onClose,
}: BoardFileExplorerModalProps) {
  const [currentDir, setCurrentDir] = useState(initialDir);
  const [pathInput, setPathInput] = useState(initialDir);
  const [parentDir, setParentDir] = useState<string | null>(null);
  const [entries, setEntries] = useState<BoardFileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadDir = useCallback(
    async (targetDir: string) => {
      if (!sshOk) {
        setError('SSH is not connected. Connect to your Milk-V Duo S in the top Device menu first.');
        setEntries([]);
        return;
      }
      setLoading(true);
      setError(null);
      setNotice(null);
      setConfirmDeletePath(null);
      try {
        const resp = await fetch('/api/board/files/list', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ boardIp, sshUser, sshPort, dir: targetDir }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          currentPath?: string;
          parentPath?: string | null;
          entries?: BoardFileEntry[];
          fallbackNote?: string;
          error?: string;
        };
        if (!resp.ok || !data.ok) {
          setError(data.error || `Failed to list ${targetDir} (HTTP ${resp.status})`);
          setEntries([]);
          return;
        }
        const resolved = data.currentPath || targetDir;
        setCurrentDir(resolved);
        setPathInput(resolved);
        setParentDir(data.parentPath ?? null);
        setEntries(Array.isArray(data.entries) ? data.entries : []);
        if (data.fallbackNote) setNotice(data.fallbackNote);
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
    const startDir = initialDir && initialDir.startsWith('/') ? initialDir : '/mnt/data/';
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

  const handleDownload = async (entry: BoardFileEntry) => {
    if (!sshOk || busyPath) return;
    setBusyPath(entry.path);
    setError(null);
    const isDir = entry.type === 'dir';
    if (isDir) {
      setNotice(`Zipping folder ${entry.name}...`);
    }
    try {
      const resp = await fetch(
        isDir ? '/api/board/files/download-folder' : '/api/board/files/download',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            isDir
              ? { boardIp, sshUser, sshPort, folderPath: entry.path }
              : { boardIp, sshUser, sshPort, filePath: entry.path }
          ),
        }
      );
      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        setNotice(null);
        setError(errData.error || `Failed to download ${entry.name} (HTTP ${resp.status})`);
        return;
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const downloadName = isDir ? `${entry.name}.zip` : entry.name;
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(`Downloaded ${downloadName}`);
    } catch (err) {
      setNotice(null);
      setError((err as Error).message);
    } finally {
      setBusyPath(null);
    }
  };

  const handleDelete = async (entry: BoardFileEntry) => {
    if (!sshOk || busyPath) return;
    setBusyPath(entry.path);
    setError(null);
    setNotice(null);
    try {
      const resp = await fetch('/api/board/files/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ boardIp, sshUser, sshPort, filePath: entry.path }),
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setError(data.error || `Failed to delete ${entry.name} (HTTP ${resp.status})`);
        return;
      }
      setConfirmDeletePath(null);
      setNotice(`Deleted ${entry.name}`);
      await loadDir(currentDir);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyPath(null);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl rounded-lg border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[84vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <FolderOpenRegular className="w-4 h-4 text-[#107C41] shrink-0" />
            <div className="min-w-0">
              <h3 className="text-[13px] font-semibold text-slate-900">
                Milk-V Duo S File Explorer
              </h3>
              <p className="text-[10.5px] font-mono text-slate-500 truncate">
                {sshUser}@{boardIp}:{sshPort}
              </p>
            </div>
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
              placeholder="/mnt/data/"
              className="h-7 flex-1 min-w-0 rounded border border-slate-300 bg-white px-2 text-[11.5px] font-mono text-slate-800 focus:border-[#107C41] focus:outline-none disabled:bg-slate-100"
            />
            <button
              type="button"
              disabled={loading || !sshOk}
              onClick={() => void loadDir(pathInput.trim() || '/mnt/data/')}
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
            {QUICK_DIRS.map((dir) => {
              const normalizedCurrent =
                currentDir.length > 1 && currentDir.endsWith('/') ? currentDir.slice(0, -1) : currentDir;
              const isActive = normalizedCurrent === dir;
              return (
                <button
                  key={dir}
                  type="button"
                  disabled={loading || !sshOk}
                  onClick={() => void loadDir(dir)}
                  className={`rounded border px-2 py-0.5 text-[10px] font-mono transition-colors ${
                    isActive
                      ? 'border-[#107C41] bg-[#ECFDF5] text-[#0C5E31] font-semibold'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {dir}
                </button>
              );
            })}
          </div>
        </div>

        {/* Notices */}
        {error && (
          <div className="mx-3 mt-2 rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
            {error}
          </div>
        )}
        {notice && !error && (
          <div className="mx-3 mt-2 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[10.5px] text-emerald-800">
            {notice}
          </div>
        )}

        {/* Entries Table */}
        <div className="flex-1 min-h-[260px] overflow-y-auto px-3 py-2">
          {loading ? (
            <div className="py-12 text-center text-[11.5px] text-slate-500">
              Reading directory over SSH...
            </div>
          ) : !sshOk ? (
            <div className="py-12 text-center text-[11.5px] text-slate-500">
              Connect SSH first to browse files on your Milk-V Duo S board.
            </div>
          ) : entries.length === 0 ? (
            <div className="py-12 text-center text-[11.5px] text-slate-400">
              Directory <code className="font-mono">{currentDir}</code> is empty.
            </div>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  <th className="py-1.5 px-2">Name</th>
                  <th className="py-1.5 px-2 w-24 text-right">Size</th>
                  <th className="py-1.5 px-2 w-24 hidden sm:table-cell">Mode</th>
                  <th className="py-1.5 px-2 w-32 hidden md:table-cell">Modified</th>
                  <th className="py-1.5 px-2 w-32 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {entries.map((entry) => {
                  const isDir = entry.type === 'dir';
                  const isLink = entry.type === 'symlink';
                  const isConfirming = confirmDeletePath === entry.path;
                  const isBusy = busyPath === entry.path;
                  return (
                    <tr key={entry.path} className="hover:bg-slate-50 text-[11.5px]">
                      <td className="py-1.5 px-2 max-w-[260px]">
                        <button
                          type="button"
                          onClick={() => {
                            if (isDir) {
                              void loadDir(entry.path);
                            }
                          }}
                          className={`flex items-center gap-2 min-w-0 w-full text-left ${
                            isDir ? 'cursor-pointer hover:text-[#107C41]' : 'cursor-default text-slate-800'
                          }`}
                          title={entry.symlinkTarget ? `${entry.path} -> ${entry.symlinkTarget}` : entry.path}
                        >
                          {isDir ? (
                            <FolderRegular className="w-4 h-4 text-amber-500 shrink-0" />
                          ) : isLink ? (
                            <LinkRegular className="w-4 h-4 text-sky-600 shrink-0" />
                          ) : (
                            <DocumentRegular className="w-4 h-4 text-slate-500 shrink-0" />
                          )}
                          <span className="truncate font-mono">{entry.name}</span>
                          {isLink && entry.symlinkTarget && (
                            <span className="truncate text-[10px] font-mono text-sky-700">
                              -&gt; {entry.symlinkTarget}
                            </span>
                          )}
                        </button>
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono text-[10.5px] text-slate-500 whitespace-nowrap">
                        {isDir ? 'DIR' : formatBytes(entry.sizeBytes)}
                      </td>
                      <td className="py-1.5 px-2 font-mono text-[10px] text-slate-400 hidden sm:table-cell whitespace-nowrap">
                        {entry.permissions || '-'}
                      </td>
                      <td className="py-1.5 px-2 font-mono text-[10px] text-slate-400 hidden md:table-cell whitespace-nowrap">
                        {entry.mtime || '-'}
                      </td>
                      <td className="py-1.5 px-2 text-right whitespace-nowrap">
                        {isConfirming ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDelete(entry)}
                              className="h-6 px-2 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-semibold disabled:opacity-50"
                            >
                              {isBusy ? '...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeletePath(null)}
                              className="h-6 px-2 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[10px]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isBusy || busyPath !== null}
                              onClick={() => void handleDownload(entry)}
                              title={isDir ? `Download ${entry.name} as .zip` : `Download ${entry.name}`}
                              className="h-6 px-1.5 inline-flex items-center justify-center gap-1 rounded border border-slate-200 bg-white text-slate-600 hover:bg-[#ECFDF5] hover:border-[#107C41]/40 hover:text-[#107C41] disabled:opacity-40"
                            >
                              {isBusy ? (
                                <ArrowSyncRegular className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <ArrowDownloadRegular className="w-3.5 h-3.5" />
                              )}
                              {isDir && <span className="text-[9.5px] font-mono">.zip</span>}
                            </button>
                            {!isDir && (
                              <button
                                type="button"
                                disabled={isBusy || busyPath !== null}
                                onClick={() => setConfirmDeletePath(entry.path)}
                                title={`Delete ${entry.name}`}
                                className="h-6 w-6 inline-flex items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 disabled:opacity-40"
                              >
                                <DeleteRegular className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-2 text-[10.5px] text-slate-500">
          <span className="font-mono truncate">
            {entries.length} {entries.length === 1 ? 'item' : 'items'} in {currentDir}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-slate-300 bg-white px-3 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
