import React, { useEffect, useState } from 'react';
import {
  ArrowSyncRegular,
  CheckmarkRegular,
  DeleteRegular,
  DismissRegular,
  EditRegular,
  FolderOpenRegular,
} from '@fluentui/react-icons';
import { useStudioStore } from '../store/useStudioStore.ts';
import { J3_PINS, J4_PINS, PIN_CATEGORY_META } from '../shared/pinout.ts';
import { PinDefinition } from '../shared/types.ts';

export function StudioModals() {
  const activeModal = useStudioStore((s) => s.activeModal);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);

  if (!activeModal) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/35 flex items-center justify-center p-4"
      onClick={() => setActiveModal(null)}
    >
      <div
        className={`bg-white border border-slate-300 shadow-2xl w-full max-h-[86vh] flex flex-col overflow-hidden ${
          activeModal === 'pinmux' ? 'max-w-[1280px]' : 'max-w-4xl'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-11 px-4 bg-[#ECFDF5] border-b border-emerald-200 flex items-center justify-between shrink-0">
          <h2 className="text-sm font-semibold text-[#064E3B]">
            {activeModal === 'architecture' && 'Sophgo SG2000 SoC Block Diagram'}
            {activeModal === 'board' && 'Board Connection & Host Toolchain'}
            {activeModal === 'projects' && 'Project Manager (./projects/)'}
            {activeModal === 'pinmux' && 'Milk-V Duo S Header Pinmux Reference (J3 / J4)'}
            {activeModal === 'help' && 'DuoS Vision Studio — Quick Reference'}
          </h2>
          <button
            type="button"
            onClick={() => setActiveModal(null)}
            className="p-1 text-slate-600 hover:text-slate-900"
          >
            <DismissRegular className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {activeModal === 'architecture' && <ArchitectureBody />}
          {activeModal === 'board' && <BoardModalBody />}
          {activeModal === 'projects' && <ProjectsModalBody />}
          {activeModal === 'pinmux' && <PinmuxTableBody />}
          {activeModal === 'help' && <HelpModalBody />}
        </div>
      </div>
    </div>
  );
}

function ArchitectureBody() {
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-600">
        SG2000 heterogeneous architecture: RISC-V C906 @ 1GHz (Buildroot Linux SDK V2), RISC-V C906 @ 700MHz (FreeRTOS), internal 8051 MCU, 0.5 TOPS INT8 TPU, H.264/H.265 Codec, ISP/VI/VPSS, and 512MB DDR3 (256MB Linux + 256MB ION/CMA).
      </p>
      <img
        src="/assets/sg2000-diagram_79ac8bea.webp"
        alt="Sophgo SG2000 SoC Architecture Block Diagram"
        referrerPolicy="no-referrer"
        className="w-full h-auto border border-slate-200 block"
      />
    </div>
  );
}

function BoardModalBody() {
  const project = useStudioStore((s) => s.project);
  const telemetry = useStudioStore((s) => s.telemetry);
  const updateBoardSettings = useStudioStore((s) => s.updateBoardSettings);
  const saveProjectToServer = useStudioStore((s) => s.saveProjectToServer);
  const refreshToolchains = useStudioStore((s) => s.refreshToolchains);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);

  const [ip, setIp] = useState(project.boardIp);
  const [sshUser, setSshUser] = useState(project.sshUser);
  const [sshPort, setSshPort] = useState(String(project.sshPort));
  const [baudRate, setBaudRate] = useState(String(project.baudRate));
  const [scanning, setScanning] = useState(false);

  const tc = telemetry.toolchains;
  const rows: Array<[string, boolean]> = [
    ['riscv64-unknown-linux-musl-gcc', tc.bigCoreGcc],
    ['riscv64-unknown-elf-gcc', tc.littleCoreGcc],
    ['sdcc (8051)', tc.sdcc],
    ['ssh', tc.ssh],
    ['scp', tc.scp],
    ['ffprobe', tc.ffprobe],
  ];

  const handleSave = async () => {
    updateBoardSettings({
      boardIp: ip.trim() || '192.168.42.1',
      sshUser: sshUser.trim() || 'root',
      sshPort: Number(sshPort) || 22,
      baudRate: Number(baudRate) || 115200,
    });
    await saveProjectToServer();
    setActiveModal(null);
  };

  const handleRescan = async () => {
    setScanning(true);
    await refreshToolchains();
    setScanning(false);
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="space-y-1">
          <span className="font-medium text-slate-700">Board IP (USB-RNDIS default: 192.168.42.1)</span>
          <input
            type="text"
            value={ip}
            onChange={(e) => setIp(e.target.value)}
            className="w-full h-8 px-2 font-mono border border-slate-300"
          />
        </label>
        <label className="space-y-1">
          <span className="font-medium text-slate-700">SSH User</span>
          <input
            type="text"
            value={sshUser}
            onChange={(e) => setSshUser(e.target.value)}
            className="w-full h-8 px-2 font-mono border border-slate-300"
          />
        </label>
        <label className="space-y-1">
          <span className="font-medium text-slate-700">SSH Port</span>
          <input
            type="number"
            value={sshPort}
            onChange={(e) => setSshPort(e.target.value)}
            className="w-full h-8 px-2 font-mono border border-slate-300"
          />
        </label>
        <label className="space-y-1">
          <span className="font-medium text-slate-700">Default UART Baud Rate</span>
          <input
            type="number"
            value={baudRate}
            onChange={(e) => setBaudRate(e.target.value)}
            className="w-full h-8 px-2 font-mono border border-slate-300"
          />
        </label>
      </div>

      {/* Real Host Toolchain Status */}
      <div className="border border-slate-200 bg-slate-50 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-slate-800">Host Toolchain Status (Live Probe)</span>
          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleRescan()}
            className="h-6 px-2 border border-slate-300 bg-white hover:bg-[#F0FDF4] flex items-center gap-1 text-[11px]"
          >
            <ArrowSyncRegular className="w-3 h-3" />
            <span>{scanning ? 'Scanning...' : 'Re-scan'}</span>
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-[11px]">
          <div className="flex items-center justify-between px-2 py-1 bg-white border border-slate-200">
            <span>backend</span>
            <span className="text-slate-800 font-semibold">
              {tc.execBackend === 'wsl2'
                ? `wsl2 (${tc.wslDistro || 'unset'})`
                : tc.execBackend || 'native-linux'}
            </span>
          </div>
          <div className="flex items-center justify-between px-2 py-1 bg-white border border-slate-200 min-w-0 gap-2">
            <span className="shrink-0">sdkDir</span>
            <span className="text-slate-700 truncate" title={tc.sdkDir || 'Not configured'}>
              {tc.sdkDir || 'unset'}
            </span>
          </div>
          {rows.map(([label, ok]) => (
            <div key={label} className="flex items-center justify-between px-2 py-1 bg-white border border-slate-200">
              <span>{label}</span>
              <span className={ok ? 'text-[#107C41] font-semibold' : 'text-red-600 font-semibold'}>
                {ok ? 'FOUND' : 'MISSING'}
              </span>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-slate-600">
          Builds invoke host compilers (or on-demand <code>wsl.exe</code> on Windows) with no background WSL daemon. Deployments use real SSH/SCP and report exact errors when missing.
        </p>
      </div>

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => void handleSave()}
          className="h-8 px-3 bg-[#107C41] hover:bg-[#0C5E31] text-white font-semibold"
        >
          Save Profile to Disk
        </button>
      </div>
    </div>
  );
}

function ProjectsModalBody() {
  const [projects, setProjects] = useState<
    Array<{
      slug: string;
      name: string;
      folderPath: string;
      updatedAt: string;
      buildStatus?: {
        hasArtifacts: boolean;
        isOutdated?: boolean;
        lastBuiltAt?: string;
        artifacts?: Array<{ name: string; sizeBytes: number }>;
      };
    }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ slug: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const activeSlug = useStudioStore((s) => s.project.slug);
  const hydrateProject = useStudioStore((s) => s.hydrateProject);
  const createNewProject = useStudioStore((s) => s.createNewProject);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);

  const fetchProjects = async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch('/api/projects');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const d = await resp.json();
      setProjects(d.projects ?? []);
    } catch (err) {
      setError(`Failed to load projects: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchProjects();
  }, []);

  const openProject = async (slug: string) => {
    setError(null);
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(slug)}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const bundle = await resp.json();
      hydrateProject(bundle);
      setActiveModal(null);
    } catch (err) {
      setError(`Failed to open "${slug}": ${(err as Error).message}`);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    const res = await createNewProject(newName, newSlug, newDesc);
    setCreating(false);
    if (!res.ok) {
      setError(res.error || 'Failed to create project');
      return;
    }
    setNewName('');
    setNewSlug('');
    setNewDesc('');
    setActiveModal(null);
  };

  const startRename = (slug: string, currentName: string) => {
    setEditingSlug(slug);
    setEditingName(currentName);
    setError(null);
  };

  const commitRename = async (slug: string) => {
    const trimmed = editingName.trim();
    if (!trimmed) {
      setError('Project name cannot be empty.');
      return;
    }
    setRenaming(true);
    setError(null);
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(slug)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setEditingSlug(null);
      setEditingName('');
      if (slug === activeSlug) {
        useStudioStore.setState((s) => ({
          project: { ...s.project, name: trimmed, updatedAt: data.project?.updatedAt || s.project.updatedAt },
        }));
      }
      await fetchProjects();
    } catch (err) {
      setError(`Failed to rename "${slug}": ${(err as Error).message}`);
    } finally {
      setRenaming(false);
    }
  };

  const confirmDeleteProject = async () => {
    if (!pendingDelete) return;
    const targetSlug = pendingDelete.slug;
    setDeleting(true);
    setError(null);
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(targetSlug)}`, { method: 'DELETE' });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setPendingDelete(null);
      try {
        if (window.localStorage.getItem('duos:lastProjectSlug') === targetSlug) {
          window.localStorage.removeItem('duos:lastProjectSlug');
        }
      } catch {
        // ignore storage errors
      }
      const listResp = await fetch('/api/projects');
      const listData = listResp.ok ? await listResp.json() : { projects: [] };
      const remaining = (listData.projects ?? []) as typeof projects;
      setProjects(remaining);
      if (targetSlug === activeSlug && remaining.length > 0) {
        const nextResp = await fetch(`/api/projects/${encodeURIComponent(remaining[0].slug)}`);
        if (nextResp.ok) {
          const nextBundle = await nextResp.json();
          hydrateProject(nextBundle);
        }
      }
    } catch (err) {
      setError(`Failed to delete "${targetSlug}": ${(err as Error).message}`);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      <p className="text-slate-600">
        Projects are stored on disk under <code className="font-mono bg-slate-100 px-1">./projects/&lt;slug&gt;/</code> with atomic writes and indexed in SQLite via Drizzle ORM.
      </p>

      {error && (
        <div className="p-2.5 bg-red-50 border border-red-300 text-red-800">{error}</div>
      )}

      <form onSubmit={(e) => void handleCreate(e)} className="border border-slate-200 bg-slate-50 p-3 space-y-2.5">
        <div className="font-semibold text-slate-800">Create New Project</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            type="text"
            placeholder="Project Name (e.g. Conveyor Counter)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            required
            className="h-8 px-2 border border-slate-300 bg-white"
          />
          <input
            type="text"
            placeholder="Slug (optional, e.g. conveyor-counter)"
            value={newSlug}
            onChange={(e) => setNewSlug(e.target.value)}
            className="h-8 px-2 font-mono border border-slate-300 bg-white"
          />
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Short description (optional)"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            className="flex-1 h-8 px-2 border border-slate-300 bg-white"
          />
          <button
            type="submit"
            disabled={creating}
            className="h-8 px-3 bg-[#107C41] hover:bg-[#0C5E31] text-white font-semibold disabled:opacity-60"
          >
            {creating ? 'Creating...' : 'Create'}
          </button>
        </div>
      </form>

      <div className="border border-slate-200 divide-y divide-slate-100">
        {loading ? (
          <div className="p-4 text-slate-500 text-center">Loading projects...</div>
        ) : projects.length === 0 ? (
          <div className="p-4 text-slate-500 text-center">No projects indexed yet.</div>
        ) : (
          projects.map((p) => {
            const isEditing = editingSlug === p.slug;
            return (
              <div
                key={p.slug}
                onClick={() => {
                  if (!isEditing) void openProject(p.slug);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (!isEditing && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    void openProject(p.slug);
                  }
                }}
                className={`p-3 flex items-center justify-between gap-3 transition-colors ${
                  isEditing ? 'bg-slate-50 cursor-default' : 'hover:bg-[#F0FDF4] cursor-pointer'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <FolderOpenRegular className="w-4 h-4 text-[#107C41] shrink-0" />
                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <div
                        className="flex items-center gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void commitRename(p.slug);
                            } else if (e.key === 'Escape') {
                              setEditingSlug(null);
                              setEditingName('');
                            }
                          }}
                          autoFocus
                          disabled={renaming}
                          className="h-7 flex-1 min-w-0 px-2 text-xs border border-[#107C41] bg-white rounded focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={renaming}
                          onClick={() => void commitRename(p.slug)}
                          title="Save name"
                          className="h-7 w-7 inline-flex items-center justify-center rounded bg-[#107C41] text-white hover:bg-[#0C5E31] disabled:opacity-50"
                        >
                          <CheckmarkRegular className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={renaming}
                          onClick={() => {
                            setEditingSlug(null);
                            setEditingName('');
                          }}
                          title="Cancel"
                          className="h-7 w-7 inline-flex items-center justify-center rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
                        >
                          <DismissRegular className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="font-semibold text-slate-900 truncate flex items-center gap-1.5 flex-wrap">
                        <span>{p.name}</span>
                        {p.slug === activeSlug && (
                          <span className="text-[10px] font-mono text-[#107C41]">(active)</span>
                        )}
                        {p.buildStatus?.hasArtifacts ? (
                          <span
                            title={
                              p.buildStatus.isOutdated
                                ? `Previously built${p.buildStatus.lastBuiltAt ? ` (${new Date(p.buildStatus.lastBuiltAt).toLocaleString()})` : ''} — modified since last build`
                                : `Built & ready${p.buildStatus.lastBuiltAt ? ` (${new Date(p.buildStatus.lastBuiltAt).toLocaleString()})` : ''}`
                            }
                            className={`px-1.5 py-0.5 rounded border text-[9.5px] font-semibold ${
                              p.buildStatus.isOutdated
                                ? 'bg-amber-50 border-amber-300 text-amber-800'
                                : 'bg-emerald-50 border-emerald-300 text-emerald-800'
                            }`}
                          >
                            {p.buildStatus.isOutdated ? 'Built · Outdated' : 'Built'}
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded border bg-slate-50 border-slate-200 text-slate-500 text-[9.5px] font-medium">
                            Not built
                          </span>
                        )}
                      </div>
                    )}
                    <div className="font-mono text-[10.5px] text-slate-500 mt-0.5">{p.folderPath}</div>
                  </div>
                </div>
                {!isEditing && (
                  <div
                    className="flex items-center gap-1.5 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => startRename(p.slug, p.name)}
                      title="Rename project"
                      className="p-1.5 text-slate-600 hover:text-[#107C41] hover:bg-emerald-50 border border-slate-200 rounded"
                    >
                      <EditRegular className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDelete({ slug: p.slug, name: p.name })}
                      title="Remove project"
                      className="p-1.5 text-red-600 hover:bg-red-50 border border-slate-200 hover:border-red-200 rounded"
                    >
                      <DeleteRegular className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {pendingDelete && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/45 flex items-center justify-center p-4"
          onClick={() => {
            if (!deleting) setPendingDelete(null);
          }}
        >
          <div
            className="w-full max-w-sm rounded-lg border border-slate-200 bg-white shadow-2xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-slate-900">Remove Project?</h3>
            <p className="text-xs leading-relaxed text-slate-600">
              Are you sure you want to remove{' '}
              <span className="font-semibold text-slate-900">&ldquo;{pendingDelete.name}&rdquo;</span>?
              This will permanently delete{' '}
              <code className="font-mono bg-slate-100 px-1 rounded">./projects/{pendingDelete.slug}/</code>.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setPendingDelete(null)}
                className="h-8 px-3 rounded border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void confirmDeleteProject()}
                className="h-8 px-3 rounded bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-60"
              >
                {deleting ? 'Removing...' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PinmuxTableBody() {
  const [showCategory, setShowCategory] = useState(false);
  const [showAltFunctions, setShowAltFunctions] = useState(false);
  const pinAllocations = useStudioStore((s) => s.pinAllocations);
  const focusNode = useStudioStore((s) => s.focusNode);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);

  const countStats = (pins: PinDefinition[]) => {
    let assigned = 0;
    let conflicts = 0;
    for (const pin of pins) {
      const allocs = pinAllocations[pin.id] ?? [];
      if (allocs.length > 0) assigned += 1;
      if (allocs.length > 1 || (allocs.length > 0 && pin.reserved)) conflicts += 1;
    }
    return { assigned, conflicts };
  };

  const renderHeaderBlock = (title: string, subtitle: string, pins: PinDefinition[]) => {
    const stats = countStats(pins);
    const minWidthCls =
      showCategory && showAltFunctions
        ? 'min-w-[660px]'
        : showAltFunctions
          ? 'min-w-[560px]'
          : showCategory
            ? 'min-w-[460px]'
            : 'min-w-[380px]';

    return (
      <section className={`border border-slate-200 rounded-md overflow-hidden bg-white flex flex-col ${minWidthCls}`}>
        <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[12px] font-semibold text-slate-900 leading-tight">{title}</h3>
            <p className="text-[10px] text-slate-500">{subtitle}</p>
          </div>
          <div className="flex items-center gap-1.5 text-[10px] font-mono shrink-0">
            <span className="px-1.5 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-800">
              {stats.assigned} active
            </span>
            {stats.conflicts > 0 && (
              <span className="px-1.5 py-0.5 rounded border border-red-200 bg-red-50 text-red-700 font-semibold">
                {stats.conflicts} conflict
              </span>
            )}
          </div>
        </div>
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="bg-slate-50/70 border-b border-slate-200 text-[10px] uppercase text-slate-600">
              <th className="py-1.5 px-2 whitespace-nowrap">Pin</th>
              <th className="py-1.5 px-2 whitespace-nowrap">Name</th>
              {showCategory && <th className="py-1.5 px-2 whitespace-nowrap">Category</th>}
              {showAltFunctions && <th className="py-1.5 px-2 whitespace-nowrap">Alt Functions</th>}
              <th className="py-1.5 px-2 whitespace-nowrap">Assignment / Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-mono text-[10.5px]">
            {pins.map((pin) => {
              const allocs = pinAllocations[pin.id] ?? [];
              const isAssigned = allocs.length > 0;
              const conflict = allocs.length > 1 || (isAssigned && pin.reserved);
              return (
                <tr
                  key={pin.id}
                  className={
                    conflict
                      ? 'bg-red-50 hover:bg-red-100/70'
                      : isAssigned
                        ? 'bg-emerald-50/70 hover:bg-emerald-100/60'
                        : 'hover:bg-slate-50'
                  }
                >
                  <td className="py-1.5 px-2 font-semibold whitespace-nowrap text-slate-900">
                    {pin.id}
                  </td>
                  <td className="py-1.5 px-2 whitespace-nowrap text-slate-800">{pin.name}</td>
                  {showCategory && (
                    <td className="py-1.5 px-2 whitespace-nowrap">
                      <span
                        className="font-semibold"
                        style={{ color: PIN_CATEGORY_META[pin.category].color }}
                      >
                        {PIN_CATEGORY_META[pin.category].shortLabel}
                      </span>
                    </td>
                  )}
                  {showAltFunctions && (
                    <td className="py-1.5 px-2 text-slate-600">{pin.altFunctions.join(', ')}</td>
                  )}
                  <td className="py-1.5 px-2">
                    {isAssigned ? (
                      <button
                        type="button"
                        onClick={() => {
                          focusNode(allocs[0].nodeId);
                          setActiveModal(null);
                        }}
                        className={`underline font-semibold text-left cursor-pointer ${
                          conflict ? 'text-red-700' : 'text-[#107C41]'
                        }`}
                      >
                        {allocs.map((a) => `${a.instanceName} (${a.func})`).join(', ')}
                      </button>
                    ) : pin.reserved ? (
                      <span className="text-purple-700/80 text-[10px]">
                        Reserved ({pin.reservedReason})
                      </span>
                    ) : (
                      <span className="text-slate-400">Available</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    );
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Column Visibility Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-700">
          <span className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
            Columns:
          </span>
          <span className="text-slate-500">Pin, Name, Status (always shown)</span>
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none px-2 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100">
            <input
              type="checkbox"
              checked={showCategory}
              onChange={(e) => setShowCategory(e.target.checked)}
              className="accent-[#107C41]"
            />
            <span className="font-medium">Category</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none px-2 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100">
            <input
              type="checkbox"
              checked={showAltFunctions}
              onChange={(e) => setShowAltFunctions(e.target.checked)}
              className="accent-[#107C41]"
            />
            <span className="font-medium">Alt Functions</span>
          </label>
        </div>
        <span className="text-[10.5px] text-slate-500">
          Scroll horizontally if needed · J3 (left) &amp; J4 (right)
        </span>
      </div>

      {/* Side-by-side J3 (Left) & J4 (Right) blocks matching Milk-V Duo S board layout */}
      <div className="overflow-x-auto pb-2">
        <div className="grid grid-cols-2 gap-4 min-w-max items-start">
          {renderHeaderBlock('J3 Header', 'Pins 1–26 · Top dual-row 2×13', J3_PINS)}
          {renderHeaderBlock('J4 Header', 'Pins 27–52 · Bottom dual-row 2×13', J4_PINS)}
        </div>
      </div>
    </div>
  );
}

function HelpModalBody() {
  return (
    <div className="space-y-3 text-xs text-slate-700 leading-relaxed">
      <h3 className="font-semibold text-slate-900">Quick Controls</h3>
      <ul className="list-disc pl-5 space-y-1">
        <li>Press <strong>Ctrl+S / Cmd+S</strong> or click <strong>Save</strong> to atomically write project JSON, generated C sources, and <code>pinmux_setup.sh</code> to disk.</li>
        <li>Click or drag any block from the Node Library onto the schematic canvas to instantiate it.</li>
        <li>Connect right-side output pins to left-side input pins. Incompatible bus types, cycles, domain violations, and pinmux conflicts are flagged live by the DRC engine.</li>
        <li><strong>Build</strong> validates <code>pinmux_setup.sh</code> via <code>sh -n</code> and runs the real cross-compiler when installed on the host. Missing compilers fail explicitly without writing placeholder binaries.</li>
        <li><strong>UART Terminal</strong> uses the browser Web Serial API directly (Chrome/Edge over HTTPS or localhost) with zero simulated responses.</li>
      </ul>
    </div>
  );
}
