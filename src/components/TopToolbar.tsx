import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowSyncRegular,
  BrainCircuitRegular,
  BranchRegular,
  CameraRegular,
  CheckmarkCircleRegular,
  CodeRegular,
  CopyRegular,
  CubeRegular,
  DeleteRegular,
  DeveloperBoardRegular,
  DismissCircleRegular,
  EyeRegular,
  FlashRegular,
  FolderOpenRegular,
  KeyRegular,
  OrganizationRegular,
  PanelLeftContractRegular,
  PlayRegular,
  PlugConnectedRegular,
  QuestionCircleRegular,
  SaveRegular,
  SparkleRegular,
  StopRegular,
  TableRegular,
  WarningRegular,
  WrenchRegular,
} from '@fluentui/react-icons';
import { BoardCheckApiResponse, useStudioStore } from '../store/useStudioStore.ts';
import { STUDIO_PRESETS } from '../shared/presets.ts';
import { EditorMode, ViewMode } from '../shared/types.ts';

type MenuKey = 'file' | 'edit' | 'board' | 'tools' | 'help' | 'device' | null;

export function TopToolbar() {
  const [openMenu, setOpenMenu] = useState<MenuKey>(null);
  const [examplesOpen, setExamplesOpen] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  const editorMode = useStudioStore((s) => s.editorMode);
  const viewMode = useStudioStore((s) => s.viewMode);
  const projectName = useStudioStore((s) => s.project.name);
  const boardIp = useStudioStore((s) => s.project.boardIp);
  const sshUser = useStudioStore((s) => s.project.sshUser);
  const sshPort = useStudioStore((s) => s.project.sshPort);
  const boardStatus = useStudioStore((s) => s.boardStatus);
  const buildStatus = useStudioStore((s) => s.buildStatus);
  const drcIssues = useStudioStore((s) => s.drcIssues);
  const telemetry = useStudioStore((s) => s.telemetry);
  const runnerBusy = useStudioStore((s) => s.runnerBusy);
  const dirty = useStudioStore((s) => s.dirty);
  const saving = useStudioStore((s) => s.saving);
  const isBuilding = useStudioStore((s) => s.isBuilding);
  const isDeploying = useStudioStore((s) => s.isDeploying);

  const [draftIp, setDraftIp] = useState(boardIp);
  const [draftUser, setDraftUser] = useState(sshUser);
  const [draftPort, setDraftPort] = useState(String(sshPort));
  const [sshPassword, setSshPassword] = useState('');
  const [keyBusy, setKeyBusy] = useState<'gen' | 'install' | null>(null);
  const [deviceNotice, setDeviceNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [confirmReboot, setConfirmReboot] = useState(false);
  const [camConnector, setCamConnector] = useState<'J2' | 'J1'>('J2');
  const [camBusy, setCamBusy] = useState<null | 'detect' | 'configure' | 'test_start' | 'test_stop'>(null);
  const [camStatus, setCamStatus] = useState<{
    detected?: boolean;
    sensorCfgLink?: string;
    ispBinLink?: string;
    demoModelExists?: boolean;
    demoRunning?: boolean;
    demoPid?: number;
    rtspUrl?: string;
  } | null>(null);
  const [copiedRtsp, setCopiedRtsp] = useState(false);

  const setEditorMode = useStudioStore((s) => s.setEditorMode);
  const setViewMode = useStudioStore((s) => s.setViewMode);
  const loadPreset = useStudioStore((s) => s.loadPreset);
  const saveProjectToServer = useStudioStore((s) => s.saveProjectToServer);
  const buildProject = useStudioStore((s) => s.buildProject);
  const deployProject = useStudioStore((s) => s.deployProject);
  const installRunnerService = useStudioStore((s) => s.installRunnerService);
  const controlApp = useStudioStore((s) => s.controlApp);
  const rebootBoard = useStudioStore((s) => s.rebootBoard);
  const connectMqttBridge = useStudioStore((s) => s.connectMqttBridge);
  const updateBoardSettings = useStudioStore((s) => s.updateBoardSettings);
  const checkBoardStatus = useStudioStore((s) => s.checkBoardStatus);
  const applyBoardCheckResult = useStudioStore((s) => s.applyBoardCheckResult);
  const regenerateFiles = useStudioStore((s) => s.regenerateFiles);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const setAiDrawerOpen = useStudioStore((s) => s.setAiDrawerOpen);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const setConsoleTab = useStudioStore((s) => s.setConsoleTab);
  const clearConsoleLogs = useStudioStore((s) => s.clearConsoleLogs);
  const togglePinOverlay = useStudioStore((s) => s.togglePinOverlay);
  const refreshToolchains = useStudioStore((s) => s.refreshToolchains);

  const toggleDeviceMenu = () => {
    if (openMenu === 'device') {
      setOpenMenu(null);
      return;
    }
    setDraftIp(boardIp);
    setDraftUser(sshUser);
    setDraftPort(String(sshPort));
    setSshPassword('');
    setDeviceNotice(null);
    setCopiedCmd(false);
    setConfirmReboot(false);
    setOpenMenu('device');
  };

  const parsedDraftPort = () => {
    const n = Number(draftPort);
    return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : 22;
  };

  const handleCheckOnly = async () => {
    setDeviceNotice(null);
    const res = await checkBoardStatus({
      boardIp: draftIp.trim(),
      sshUser: draftUser.trim() || 'root',
      sshPort: parsedDraftPort(),
    });
    if (!res) return;
    if (res.sshOk) {
      setDeviceNotice({ kind: 'ok', text: `SSH ready${res.latencyMs !== undefined ? ` (${res.latencyMs}ms)` : ''}` });
    } else if (res.reachable) {
      setDeviceNotice({ kind: 'err', text: res.sshError || 'Board reachable, SSH key auth required.' });
    } else {
      setDeviceNotice({ kind: 'err', text: res.sshError || 'Board unreachable.' });
    }
  };

  const handleSaveAndCheck = async () => {
    const cleanIp = draftIp.trim();
    const cleanUser = draftUser.trim().replace(/[^a-zA-Z0-9._-]/g, '') || 'root';
    const cleanPort = parsedDraftPort();
    setDraftIp(cleanIp);
    setDraftUser(cleanUser);
    setDraftPort(String(cleanPort));
    updateBoardSettings({ boardIp: cleanIp, sshUser: cleanUser, sshPort: cleanPort });
    setDeviceNotice(null);
    await saveProjectToServer();
    const res = await checkBoardStatus({ boardIp: cleanIp, sshUser: cleanUser, sshPort: cleanPort });
    if (!res) return;
    if (res.sshOk) {
      setDeviceNotice({ kind: 'ok', text: `Saved & SSH ready${res.latencyMs !== undefined ? ` (${res.latencyMs}ms)` : ''}` });
    } else if (res.reachable) {
      setDeviceNotice({ kind: 'err', text: res.sshError || 'Saved. Install SSH key to enable Flash.' });
    } else {
      setDeviceNotice({ kind: 'err', text: res.sshError || 'Saved, but board is unreachable.' });
    }
  };

  const handleGenerateKey = async () => {
    setKeyBusy('gen');
    setDeviceNotice(null);
    try {
      const resp = await fetch('/api/board/ssh-key/generate', { method: 'POST' });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        created?: boolean;
        pubKeyPath?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setDeviceNotice({ kind: 'err', text: data.error || 'Failed to generate SSH key.' });
      } else {
        setDeviceNotice({
          kind: 'ok',
          text: data.created ? `Key created: ${data.pubKeyPath}` : `Using existing key: ${data.pubKeyPath}`,
        });
        await checkBoardStatus({
          boardIp: draftIp.trim(),
          sshUser: draftUser.trim() || 'root',
          sshPort: parsedDraftPort(),
        });
      }
    } catch (err) {
      setDeviceNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setKeyBusy(null);
    }
  };

  const handleInstallKey = async () => {
    if (!sshPassword) {
      setDeviceNotice({ kind: 'err', text: 'Enter one-time SSH password first.' });
      return;
    }
    setKeyBusy('install');
    setDeviceNotice(null);
    const pw = sshPassword;
    try {
      const resp = await fetch('/api/board/ssh-key/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boardIp: draftIp.trim(),
          sshUser: draftUser.trim() || 'root',
          sshPort: parsedDraftPort(),
          password: pw,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        status?: BoardCheckApiResponse;
      };
      if (data.status) {
        applyBoardCheckResult(data.status);
      }
      if (!resp.ok || !data.ok) {
        setDeviceNotice({ kind: 'err', text: data.error || 'Failed to install SSH key.' });
      } else {
        setSshPassword('');
        setDeviceNotice({ kind: 'ok', text: 'SSH key installed! Flash is now enabled.' });
      }
    } catch (err) {
      setDeviceNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setKeyBusy(null);
    }
  };

  const handleCopyCommand = async () => {
    const cmd = boardStatus.copyCommand;
    if (!cmd) return;
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      setDeviceNotice({ kind: 'err', text: 'Clipboard unavailable — copy the command manually.' });
    }
  };

  const runCameraSetup = async (action: 'detect' | 'configure' | 'test_start' | 'test_stop') => {
    setCamBusy(action);
    setDeviceNotice(null);
    try {
      const resp = await fetch('/api/board/camera/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boardIp: draftIp.trim() || boardIp,
          sshUser: draftUser.trim() || sshUser || 'root',
          sshPort: parsedDraftPort(),
          action,
          connector: camConnector,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        detected?: boolean;
        sensorCfgLink?: string;
        ispBinLink?: string;
        demoModelExists?: boolean;
        demoRunning?: boolean;
        demoPid?: number;
        rtspUrl?: string;
        error?: string;
      };
      setCamStatus((prev) => ({
        detected: data.detected !== undefined ? data.detected : prev?.detected,
        sensorCfgLink: data.sensorCfgLink !== undefined ? data.sensorCfgLink : prev?.sensorCfgLink,
        ispBinLink: data.ispBinLink !== undefined ? data.ispBinLink : prev?.ispBinLink,
        demoModelExists: data.demoModelExists !== undefined ? data.demoModelExists : prev?.demoModelExists,
        demoRunning: data.demoRunning !== undefined ? data.demoRunning : prev?.demoRunning,
        demoPid: data.demoPid !== undefined ? data.demoPid : prev?.demoPid,
        rtspUrl: data.rtspUrl !== undefined ? data.rtspUrl : prev?.rtspUrl,
      }));
      if (!resp.ok || !data.ok) {
        setDeviceNotice({ kind: 'err', text: data.error || `Camera ${action} failed.` });
      } else if (action === 'detect') {
        setDeviceNotice({
          kind: data.detected ? 'ok' : 'err',
          text: data.detected
            ? `OV5647 detected on I2C2 (0x36).`
            : 'OV5647 (0x36) not detected on I2C bus 2.',
        });
      } else if (action === 'configure') {
        setDeviceNotice({
          kind: 'ok',
          text: `OV5647 (${camConnector}) & ISP calibration saved persistently.`,
        });
      } else if (action === 'test_start') {
        setDeviceNotice({
          kind: 'ok',
          text: `SCRFD face demo running${data.demoPid ? ` (pid=${data.demoPid})` : ''}.`,
        });
      } else {
        setDeviceNotice({ kind: 'ok', text: 'SCRFD face demo stopped.' });
      }
    } catch (err) {
      setDeviceNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setCamBusy(null);
    }
  };

  const drcErrorCount = drcIssues.filter((i) => i.severity === 'error').length;
  const hasDrcError = drcErrorCount > 0;
  const hasBuildArtifacts = buildStatus.hasArtifacts;
  const buildIsStale = Boolean(hasBuildArtifacts && (dirty || buildStatus.isOutdated));
  const buildReady = hasBuildArtifacts && !buildIsStale;

  const formatArtifactSize = (bytes: number) =>
    bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const artifactSummary = hasBuildArtifacts
    ? buildStatus.artifacts.map((a) => `${a.name} (${formatArtifactSize(a.sizeBytes)})`).join(', ')
    : 'No compiled artifacts in build/';
  const builtTimeLabel = buildStatus.lastBuiltAt
    ? new Date(buildStatus.lastBuiltAt).toLocaleString()
    : '';

  const flashReady = boardStatus.sshOk;
  const boardActionBusy = runnerBusy !== null || isBuilding || isDeploying;
  const buildDisabled = isBuilding || isDeploying || runnerBusy === 'reboot' || hasDrcError;
  const flashDisabled =
    isDeploying || isBuilding || runnerBusy === 'reboot' || hasDrcError || !flashReady || !buildReady;
  const buildButtonTitle = isBuilding
    ? 'Building project...'
    : hasDrcError
      ? `Build disabled: fix ${drcErrorCount} DRC error(s) first (Save is still available)`
      : isDeploying
        ? 'Disabled while flashing...'
        : buildIsStale
          ? 'Rebuild project (changes detected since last build)'
          : hasBuildArtifacts
            ? `Rebuild project (last built ${builtTimeLabel || 'previously'})`
            : 'Build project artifacts';
  const statusDotCls =
    boardStatus.status === 'ready'
      ? 'bg-emerald-500 ring-2 ring-emerald-200'
      : boardStatus.status === 'needs_ssh'
        ? 'bg-amber-500 ring-2 ring-amber-200'
        : boardStatus.status === 'checking'
          ? 'bg-sky-500 animate-pulse ring-2 ring-sky-200'
          : boardStatus.status === 'offline'
            ? 'bg-rose-500 ring-2 ring-rose-200'
            : 'bg-slate-300 ring-2 ring-slate-100';
  const statusTitle =
    boardStatus.status === 'ready'
      ? `Milk-V Duo S reachable & ready to flash${boardStatus.latencyMs !== undefined ? ` (${boardStatus.latencyMs}ms)` : ''}`
      : boardStatus.status === 'needs_ssh'
        ? 'Board reachable, SSH key setup required before flashing'
        : boardStatus.status === 'checking'
          ? 'Checking Milk-V Duo S connection...'
          : boardStatus.status === 'offline'
            ? `Milk-V Duo S unreachable${boardStatus.sshError ? `: ${boardStatus.sshError}` : ''}`
            : 'Device status not checked yet — click to configure';
  const flashButtonTitle = isBuilding
    ? 'Disabled while building...'
    : isDeploying
      ? 'Flashing to Milk-V Duo S...'
      : runnerBusy === 'reboot'
        ? 'Waiting for board reboot...'
        : hasDrcError
          ? `Flash disabled: fix ${drcErrorCount} DRC error(s) first`
          : !hasBuildArtifacts
            ? 'Flash disabled: project has not been built yet (run Build first)'
            : buildIsStale
              ? 'Flash disabled: canvas changed since last build (rebuild first)'
              : !flashReady
                ? statusTitle
                : `Flash / Deploy to Milk-V Duo S (${artifactSummary})`;

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        void saveProjectToServer();
        return;
      }
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          Boolean(target.closest('.monaco-editor')));
      if (isEditable) return;
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        redo();
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [saveProjectToServer, undo, redo]);

  const modeItems: Array<{ id: EditorMode; label: string; sub: string }> = [
    { id: 'big_core', label: 'Big Core', sub: '(Linux/SDK)' },
    { id: 'little_core', label: 'Little Core', sub: '(FreeRTOS)' },
    { id: 'mcu_8051', label: '8051', sub: '(Bare-metal)' },
  ];

  const viewItems: Array<{ id: ViewMode; label: string; icon: React.ReactNode }> = [
    { id: 'graph', label: 'Node', icon: <BranchRegular className="w-3.5 h-3.5" /> },
    { id: 'split', label: 'Split', icon: <PanelLeftContractRegular className="w-3.5 h-3.5" /> },
    { id: 'code', label: 'Code', icon: <CodeRegular className="w-3.5 h-3.5" /> },
    { id: 'train_ml', label: 'Models', icon: <BrainCircuitRegular className="w-3.5 h-3.5" /> },
  ];

  return (
    <header
      ref={menuContainerRef}
      className="shrink-0 bg-gradient-to-b from-[#EDFBF2] to-[#F3FBF6] border-b border-[#D1E8DA] select-none z-40"
    >
      {/* Primary Single-Row Action Toolbar */}
      <div className="h-11 px-3 flex items-center justify-between gap-2">
        {/* Left: Brand + Menus + Active Project */}
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/duos-icon.svg"
            alt="DuoS Vision Studio"
            title="DuoS Vision Studio"
            className="w-5 h-5 shrink-0 block"
          />
          <div className="h-4 w-px bg-[#C6E0D0] shrink-0" aria-hidden="true" />
          <nav className="flex items-center gap-1 text-[12.5px] font-medium text-[#1E293B] shrink-0">
            {(['file', 'edit', 'board', 'tools', 'help'] as const).map((key) => (
              <div key={key} className="relative">
                <button
                  type="button"
                  onClick={() => setOpenMenu(openMenu === key ? null : key)}
                  className={`px-2 py-1 rounded-md capitalize hover:bg-emerald-100/70 transition-colors whitespace-nowrap ${
                    openMenu === key ? 'bg-emerald-100 text-[#064E3B]' : ''
                  }`}
                >
                  {key}
                </button>

                {openMenu === key && (
                  <div className="absolute left-0 top-full mt-1 w-56 bg-white border border-slate-200 rounded-md shadow-lg py-1 z-50 text-[12px]">
                    {key === 'file' && (
                      <>
                        <MenuItem
                          icon={<FolderOpenRegular className="w-3.5 h-3.5" />}
                          label="Open / New Project..."
                          onClick={() => {
                            setActiveModal('projects');
                            setOpenMenu(null);
                            setExamplesOpen(false);
                          }}
                        />
                        <div
                          className="relative"
                          onMouseEnter={() => setExamplesOpen(true)}
                          onMouseLeave={() => setExamplesOpen(false)}
                        >
                          <button
                            type="button"
                            onClick={() => setExamplesOpen((v) => !v)}
                            className="w-full px-3 py-1.5 text-left text-slate-700 hover:bg-[#F0FDF4] hover:text-[#064E3B] flex items-center justify-between gap-2 transition-colors"
                          >
                            <span className="flex items-center gap-2">
                              <CubeRegular className="w-3.5 h-3.5 text-slate-500" />
                              <span>Examples</span>
                            </span>
                            <span className="text-[10px] text-slate-400">▸</span>
                          </button>
                          {examplesOpen && (
                            <div className="absolute left-full top-0 ml-0.5 w-80 max-h-[440px] overflow-y-auto bg-white border border-slate-200 rounded-md shadow-xl py-1 z-50">
                              {Array.from(
                                new Set(
                                  STUDIO_PRESETS.map(
                                    (p) =>
                                      p.category ||
                                      (p.level === 'simple'
                                        ? 'Basic & Peripherals'
                                        : p.level === 'intermediate'
                                          ? 'Video & Multi-Core'
                                          : 'AI & Advanced Systems')
                                  )
                                )
                              ).map((cat) => (
                                <div key={cat}>
                                  <div className="px-3 py-1 text-[9.5px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50 border-y border-slate-100 first:border-t-0">
                                    {cat}
                                  </div>
                                  {STUDIO_PRESETS.filter(
                                    (p) =>
                                      (p.category ||
                                        (p.level === 'simple'
                                          ? 'Basic & Peripherals'
                                          : p.level === 'intermediate'
                                            ? 'Video & Multi-Core'
                                            : 'AI & Advanced Systems')) === cat
                                  ).map((p) => (
                                    <button
                                      key={p.id}
                                      type="button"
                                      onClick={() => {
                                        loadPreset(p.id);
                                        setExamplesOpen(false);
                                        setOpenMenu(null);
                                      }}
                                      className="w-full px-3 py-1.5 text-left hover:bg-[#F0FDF4] transition-colors"
                                    >
                                      <div className="text-[11.5px] font-medium text-slate-900 leading-tight">
                                        {p.name}
                                      </div>
                                      <div className="text-[10px] text-slate-500 line-clamp-1">
                                        {p.description}
                                      </div>
                                    </button>
                                  ))}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        <MenuItem
                          icon={<SaveRegular className="w-3.5 h-3.5" />}
                          label="Save Project to Disk"
                          onClick={() => {
                            void saveProjectToServer();
                            setOpenMenu(null);
                            setExamplesOpen(false);
                          }}
                        />
                        <div className="my-1 border-t border-slate-100" />
                        <MenuItem
                          icon={<ArrowSyncRegular className="w-3.5 h-3.5" />}
                          label="Regenerate C / Pinmux Files"
                          onClick={() => {
                            regenerateFiles();
                            setOpenMenu(null);
                            setExamplesOpen(false);
                          }}
                        />
                      </>
                    )}
                    {key === 'edit' && (
                      <>
                        <MenuItem
                          label="Undo Graph Change (Ctrl+Z)"
                          onClick={() => {
                            undo();
                            setOpenMenu(null);
                          }}
                        />
                        <MenuItem
                          label="Redo Graph Change (Ctrl+Shift+Z)"
                          onClick={() => {
                            redo();
                            setOpenMenu(null);
                          }}
                        />
                        <div className="my-1 border-t border-slate-100" />
                        <MenuItem
                          icon={<BranchRegular className="w-3.5 h-3.5" />}
                          label="Node Graph View"
                          onClick={() => {
                            setViewMode('graph');
                            setOpenMenu(null);
                          }}
                        />
                        <MenuItem
                          icon={<PanelLeftContractRegular className="w-3.5 h-3.5" />}
                          label="Split Graph + Code"
                          onClick={() => {
                            setViewMode('split');
                            setOpenMenu(null);
                          }}
                        />
                        <MenuItem
                          icon={<CodeRegular className="w-3.5 h-3.5" />}
                          label="Code Editor View"
                          onClick={() => {
                            setViewMode('code');
                            setOpenMenu(null);
                          }}
                        />
                        <div className="my-1 border-t border-slate-100" />
                        <MenuItem
                          icon={<DeleteRegular className="w-3.5 h-3.5" />}
                          label="Clear Active Console"
                          onClick={() => {
                            clearConsoleLogs();
                            setOpenMenu(null);
                          }}
                        />
                      </>
                    )}
                    {key === 'board' && (
                      <>
                        <MenuItem
                          icon={<PlugConnectedRegular className="w-3.5 h-3.5" />}
                          label="Connection & SSH Profile..."
                          onClick={() => {
                            setActiveModal('board');
                            setOpenMenu(null);
                          }}
                        />
                        <MenuItem
                          icon={<OrganizationRegular className="w-3.5 h-3.5" />}
                          label="SG2000 Block Diagram"
                          onClick={() => {
                            setActiveModal('architecture');
                            setOpenMenu(null);
                          }}
                        />
                        <MenuItem
                          icon={<TableRegular className="w-3.5 h-3.5" />}
                          label="Full J3/J4 Pinmux Table"
                          onClick={() => {
                            setActiveModal('pinmux');
                            setOpenMenu(null);
                          }}
                        />
                        <MenuItem
                          icon={<EyeRegular className="w-3.5 h-3.5" />}
                          label="Toggle Board Pin Overlay"
                          onClick={() => {
                            togglePinOverlay();
                            setOpenMenu(null);
                          }}
                        />
                      </>
                    )}
                    {key === 'tools' && (
                      <>
                        <MenuItem
                          icon={<WarningRegular className="w-3.5 h-3.5" />}
                          label="Run DRC Check"
                          onClick={() => {
                            setConsoleTab('problems');
                            setOpenMenu(null);
                          }}
                        />
                        <MenuItem
                          icon={<WrenchRegular className="w-3.5 h-3.5" />}
                          label={
                            isBuilding
                              ? 'Building...'
                              : hasDrcError
                                ? `Build All Cores (${drcErrorCount} DRC err)`
                                : 'Build All Cores'
                          }
                          disabled={buildDisabled}
                          onClick={() => {
                            if (buildDisabled) return;
                            void buildProject('all');
                            setOpenMenu(null);
                          }}
                        />
                        <MenuItem
                          icon={<ArrowSyncRegular className="w-3.5 h-3.5" />}
                          label="Re-scan Host Toolchains"
                          onClick={() => {
                            void refreshToolchains();
                            setOpenMenu(null);
                          }}
                        />
                      </>
                    )}
                    {key === 'help' && (
                      <>
                        <MenuItem
                          icon={<QuestionCircleRegular className="w-3.5 h-3.5" />}
                          label="Quick Reference"
                          onClick={() => {
                            setActiveModal('help');
                            setOpenMenu(null);
                          }}
                        />
                        <MenuItem
                          icon={<SparkleRegular className="w-3.5 h-3.5" />}
                          label="Ask AI Assistant"
                          onClick={() => {
                            setAiDrawerOpen(true);
                            setOpenMenu(null);
                          }}
                        />
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
          </nav>
          <div className="h-4 w-px bg-[#C6E0D0] shrink-0" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setActiveModal('projects')}
            title={`Active project: ${projectName} (click to switch/manage)`}
            className="min-w-0 max-w-[200px] h-7 px-2 rounded-md text-[11.5px] font-medium text-[#064E3B] hover:bg-emerald-100/70 transition-colors flex items-center gap-1.5"
          >
            <FolderOpenRegular className="w-3.5 h-3.5 text-[#107C41] shrink-0" />
            <span className="truncate">{projectName}</span>
          </button>
        </div>

        {/* Center: Segmented Core Mode Switcher + View Switcher */}
        <div className="flex items-center gap-2.5">
          {/* Core Mode Switcher */}
          <div className="flex items-center bg-white border border-[#CBD5E1] rounded-lg overflow-hidden shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            {modeItems.map((m) => {
              const active = editorMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setEditorMode(m.id)}
                  className={`h-8 px-2.5 text-[10.5px] leading-[1.1] border-r last:border-r-0 border-slate-200 transition-colors whitespace-nowrap flex flex-col items-center justify-center ${
                    active
                      ? 'bg-[#107C41] text-white font-semibold'
                      : 'text-[#1E293B] hover:bg-[#F0FDF4]'
                  }`}
                >
                  <span>{m.label}</span>
                  <span className={`text-[8.5px] font-normal ${active ? 'text-emerald-100' : 'text-slate-500'}`}>
                    {m.sub}
                  </span>
                </button>
              );
            })}
          </div>

          {/* View Switcher */}
          <div className="flex items-center bg-white border border-[#CBD5E1] rounded-lg overflow-hidden shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            {viewItems.map((v) => {
              const active = viewMode === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setViewMode(v.id)}
                  title={`Open ${v.label} view`}
                  className={`h-8 px-2.5 text-[11.5px] font-medium flex items-center gap-1.5 border-r last:border-r-0 border-slate-200 transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#107C41] text-white font-semibold'
                      : 'text-[#1E293B] hover:bg-[#F0FDF4]'
                  }`}
                >
                  {v.icon}
                  <span>{v.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Save, AI Assistant, Build, Flash / Deploy, Device */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void saveProjectToServer()}
            disabled={saving}
            title={saving ? 'Saving...' : dirty ? 'Save project (unsaved changes) — Ctrl+S' : 'Save project — Ctrl+S'}
            aria-label={saving ? 'Saving' : dirty ? 'Save unsaved changes' : 'Save'}
            className="relative h-8 w-8 bg-white border border-[#CBD5E1] text-[#1E293B] hover:bg-slate-50 disabled:opacity-60 flex items-center justify-center rounded-md shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
          >
            <SaveRegular className="w-4 h-4 text-slate-600" />
            {dirty && !saving && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-amber-500 absolute top-1 right-1"
                aria-hidden="true"
              />
            )}
          </button>

          <button
            type="button"
            onClick={() => setAiDrawerOpen(true)}
            title="Open AI Assistant"
            className="h-8 px-2.5 text-[11.5px] font-medium bg-white border border-[#CBD5E1] text-[#1E293B] hover:bg-[#F0FDF4] flex items-center gap-1.5 rounded-md whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
          >
            <SparkleRegular className="w-3.5 h-3.5 text-slate-700" />
            <span>AI</span>
          </button>

          <button
            type="button"
            onClick={() => void buildProject()}
            disabled={buildDisabled}
            title={buildButtonTitle}
            className="h-8 px-3 text-[11.5px] font-semibold bg-[#15803D] hover:bg-[#166534] disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white flex items-center gap-1.5 rounded-md whitespace-nowrap transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
          >
            <WrenchRegular className="w-3.5 h-3.5" />
            <span>{isBuilding ? 'Building...' : 'Build'}</span>
          </button>

          <button
            type="button"
            onClick={() => void deployProject()}
            disabled={flashDisabled}
            title={flashButtonTitle}
            className="h-8 px-3 text-[11.5px] font-semibold bg-[#0D6835] hover:bg-[#084724] disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white flex items-center gap-1.5 rounded-md whitespace-nowrap transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
          >
            <FlashRegular className="w-3.5 h-3.5" />
            <span>{isDeploying ? 'Flashing...' : 'Flash'}</span>
          </button>

          {/* Single Milk-V board target button with live corner status dot (no IP shown) */}
          <div className="relative">
            <button
              type="button"
              onClick={toggleDeviceMenu}
              title={`Milk-V Duo S Settings — ${statusTitle}`}
              aria-label={`Milk-V Duo S Settings — ${statusTitle}`}
              className={`relative h-8 w-8 border rounded-md flex items-center justify-center shrink-0 transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
                openMenu === 'device'
                  ? 'bg-emerald-100 border-[#107C41] text-[#064E3B]'
                  : boardStatus.status === 'ready'
                    ? 'bg-emerald-50/70 border-emerald-300 text-[#0D6835] hover:bg-emerald-100/70'
                    : boardStatus.status === 'needs_ssh'
                      ? 'bg-amber-50/70 border-amber-300 text-amber-700 hover:bg-amber-100/70'
                      : 'bg-white border-[#CBD5E1] text-slate-600 hover:bg-slate-50'
              }`}
            >
              <DeveloperBoardRegular className="w-[17px] h-[17px]" />
              <span
                className={`absolute top-1 right-1 w-2 h-2 rounded-full ring-1 ring-white ${
                  boardStatus.status === 'ready'
                    ? 'bg-emerald-500'
                    : boardStatus.status === 'needs_ssh'
                      ? 'bg-amber-500'
                      : boardStatus.status === 'checking'
                        ? 'bg-sky-500 animate-pulse'
                        : boardStatus.status === 'offline'
                          ? 'bg-rose-500'
                          : 'bg-slate-300'
                }`}
                aria-hidden="true"
              />
            </button>

            {openMenu === 'device' && (
              <div className="absolute right-0 top-full mt-1 w-[360px] max-h-[calc(100vh-58px)] overflow-y-auto bg-white border border-slate-200 rounded-md shadow-xl z-50 select-text">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${statusDotCls}`} />
                    <span className="text-[11.5px] font-semibold text-slate-800">
                      Milk-V Duo S Target
                    </span>
                  </div>
                  <span
                    className={`text-[10px] font-medium ${
                      boardStatus.status === 'ready'
                        ? 'text-emerald-700'
                        : boardStatus.status === 'needs_ssh'
                          ? 'text-amber-700'
                          : boardStatus.status === 'checking'
                            ? 'text-sky-700'
                            : 'text-rose-700'
                    }`}
                  >
                    {boardStatus.status === 'ready'
                      ? 'Ready to flash'
                      : boardStatus.status === 'needs_ssh'
                        ? 'SSH setup needed'
                        : boardStatus.status === 'checking'
                          ? 'Checking...'
                          : boardStatus.status === 'offline'
                            ? 'Unreachable'
                            : 'Unchecked'}
                  </span>
                </div>

                <div className="p-3 space-y-3 text-[11.5px]">
                  {/* IP / User / Port fields */}
                  <div className="grid grid-cols-12 gap-2">
                    <label className="col-span-6 space-y-1">
                      <span className="text-[10px] font-medium text-slate-600">Board IP</span>
                      <input
                        type="text"
                        value={draftIp}
                        onChange={(e) => setDraftIp(e.target.value)}
                        placeholder="192.168.42.1"
                        className="w-full h-7 px-2 font-mono text-[11px] bg-white border border-slate-300 rounded focus:outline-none focus:border-[#107C41]"
                      />
                    </label>
                    <label className="col-span-3 space-y-1">
                      <span className="text-[10px] font-medium text-slate-600">User</span>
                      <input
                        type="text"
                        value={draftUser}
                        onChange={(e) => setDraftUser(e.target.value)}
                        placeholder="root"
                        className="w-full h-7 px-2 font-mono text-[11px] bg-white border border-slate-300 rounded focus:outline-none focus:border-[#107C41]"
                      />
                    </label>
                    <label className="col-span-3 space-y-1">
                      <span className="text-[10px] font-medium text-slate-600">Port</span>
                      <input
                        type="number"
                        min={1}
                        max={65535}
                        value={draftPort}
                        onChange={(e) => setDraftPort(e.target.value)}
                        className="w-full h-7 px-2 font-mono text-[11px] bg-white border border-slate-300 rounded focus:outline-none focus:border-[#107C41]"
                      />
                    </label>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCheckOnly()}
                      disabled={boardStatus.status === 'checking'}
                      className="flex-1 h-7 px-2.5 text-[11px] font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-60 rounded flex items-center justify-center gap-1.5"
                    >
                      <ArrowSyncRegular className={`w-3.5 h-3.5 ${boardStatus.status === 'checking' ? 'animate-spin' : ''}`} />
                      <span>Check SSH</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveAndCheck()}
                      disabled={boardStatus.status === 'checking' || saving}
                      className="flex-1 h-7 px-2.5 text-[11px] font-semibold bg-[#107C41] hover:bg-[#0D6835] disabled:opacity-60 text-white rounded flex items-center justify-center gap-1.5"
                    >
                      <SaveRegular className="w-3.5 h-3.5" />
                      <span>Save & Check</span>
                    </button>
                  </div>

                  {/* Checklist */}
                  <div className="rounded border border-slate-200 bg-slate-50/70 divide-y divide-slate-200 text-[11px]">
                    <StatusCheckRow
                      ok={boardStatus.reachable}
                      label="TCP Reachable"
                      detail={
                        boardStatus.reachable
                          ? boardStatus.latencyMs !== undefined
                            ? `${boardStatus.latencyMs}ms`
                            : 'Open'
                          : 'Offline'
                      }
                    />
                    <StatusCheckRow
                      ok={boardStatus.hasLocalKey}
                      label="Local SSH Key"
                      detail={boardStatus.hasLocalKey ? 'Found' : 'Missing'}
                    />
                    <StatusCheckRow
                      ok={boardStatus.sshOk}
                      label="Passwordless SSH"
                      detail={
                        boardStatus.sshOk
                          ? boardStatus.remoteInfo || 'BatchMode OK'
                          : boardStatus.reachable
                            ? 'Key not authorized'
                            : 'Waiting'
                      }
                    />
                    <StatusCheckRow
                      ok={!hasDrcError}
                      label="DRC Validation"
                      detail={hasDrcError ? `${drcErrorCount} error(s)` : 'Passed'}
                    />
                    <StatusCheckRow
                      ok={buildReady}
                      label="Build Artifacts"
                      detail={
                        !hasBuildArtifacts
                          ? 'Not built'
                          : buildIsStale
                            ? 'Outdated (rebuild)'
                            : `${buildStatus.artifacts.length} file(s) ready`
                      }
                    />
                    <StatusCheckRow
                      ok={Boolean(telemetry.mqttConnected)}
                      label="MQTT Bridge (:1883)"
                      detail={telemetry.mqttConnected ? 'Connected' : 'Offline'}
                    />
                    <StatusCheckRow
                      ok={Boolean(telemetry.appRunning)}
                      label="Vision App PID"
                      detail={
                        telemetry.appRunning
                          ? `Running${telemetry.appPid ? ` (pid=${telemetry.appPid})` : ''}`
                          : 'Stopped'
                      }
                    />
                  </div>

                  {/* Runner & MQTT Service controls */}
                  {boardStatus.sshOk && (
                    <div className="p-2.5 rounded border border-slate-200 bg-slate-50/70 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] font-semibold text-slate-800">
                          Runner &amp; MQTT Service
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            setDeviceNotice(null);
                            const r = await connectMqttBridge(1883);
                            setDeviceNotice(
                              r.ok
                                ? { kind: 'ok', text: 'MQTT bridge connect requested (:1883).' }
                                : { kind: 'err', text: r.error || 'MQTT connect failed.' }
                            );
                          }}
                          className="text-[10px] font-medium text-[#107C41] hover:underline"
                        >
                          Reconnect MQTT
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={boardActionBusy}
                        onClick={async () => {
                          setDeviceNotice(null);
                          const r = await installRunnerService();
                          setDeviceNotice(
                            r.ok
                              ? { kind: 'ok', text: 'Runner & duos_mqttd (:1883) terpasang & aktif.' }
                              : { kind: 'err', text: r.error || 'Gagal memasang runner.' }
                          );
                        }}
                        className="w-full h-7 px-2.5 text-[11px] font-semibold bg-[#0F172A] hover:bg-slate-800 disabled:opacity-55 disabled:cursor-not-allowed text-white rounded flex items-center justify-center gap-1.5"
                      >
                        <PlugConnectedRegular className="w-3.5 h-3.5" />
                        <span>
                          {runnerBusy === 'install' ? 'Installing Runner & MQTT...' : 'Install Runner & MQTT'}
                        </span>
                      </button>
                      <div className="grid grid-cols-4 gap-1">
                        {(['start', 'stop', 'restart', 'status'] as const).map((act) => (
                          <button
                            key={act}
                            type="button"
                            disabled={boardActionBusy}
                            onClick={async () => {
                              setDeviceNotice(null);
                              const r = await controlApp(act);
                              if (r.ok) {
                                setDeviceNotice({
                                  kind: 'ok',
                                  text: `${act.toUpperCase()}: ${r.status?.app_running ? `running (pid=${r.status.app_pid ?? 0})` : 'stopped'}`,
                                });
                              } else {
                                setDeviceNotice({ kind: 'err', text: r.error || `${act} failed` });
                              }
                            }}
                            className="h-6 text-[10px] font-medium rounded border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed capitalize text-slate-700"
                          >
                            {runnerBusy === act ? '...' : act === 'status' ? 'Sync' : act}
                          </button>
                        ))}
                      </div>
                      <div className="pt-1 border-t border-slate-200/80">
                        {!confirmReboot ? (
                          <button
                            type="button"
                            disabled={boardActionBusy}
                            onClick={() => setConfirmReboot(true)}
                            className="w-full h-6 px-2 text-[10.5px] font-medium rounded border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <ArrowSyncRegular className="w-3 h-3" />
                            <span>{runnerBusy === 'reboot' ? 'Rebooting...' : 'Reboot Board'}</span>
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={boardActionBusy}
                              onClick={async () => {
                                setConfirmReboot(false);
                                setDeviceNotice(null);
                                const r = await rebootBoard();
                                setDeviceNotice(
                                  r.ok
                                    ? { kind: 'ok', text: 'Reboot sent — waiting for board (~15–25s)...' }
                                    : { kind: 'err', text: r.error || 'Reboot failed.' }
                                );
                              }}
                              className="flex-1 h-6 px-2 text-[10.5px] font-semibold rounded bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              Confirm Reboot
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmReboot(false)}
                              className="h-6 px-2 text-[10.5px] font-medium rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* OV5647 Camera Setup & Built-in SCRFD Face Demo */}
                  {boardStatus.sshOk && (
                    <div className="p-2.5 rounded border border-slate-200 bg-slate-50/70 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-800">
                          <CameraRegular className="w-3.5 h-3.5 text-[#107C41]" />
                          <span>Camera Setup (OV5647)</span>
                        </span>
                        <div className="flex items-center border border-slate-300 rounded overflow-hidden bg-white text-[9.5px] font-mono">
                          {(['J2', 'J1'] as const).map((port) => (
                            <button
                              key={port}
                              type="button"
                              onClick={() => setCamConnector(port)}
                              disabled={camBusy !== null}
                              className={`px-1.5 py-0.5 transition-colors ${
                                camConnector === port
                                  ? 'bg-[#107C41] text-white font-semibold'
                                  : 'text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              {port}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={boardActionBusy || camBusy !== null}
                          onClick={() => void runCameraSetup('detect')}
                          className="h-7 px-2 text-[10.5px] font-medium bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 disabled:opacity-55 disabled:cursor-not-allowed rounded flex items-center justify-center gap-1"
                        >
                          <ArrowSyncRegular className={`w-3 h-3 ${camBusy === 'detect' ? 'animate-spin' : ''}`} />
                          <span>{camBusy === 'detect' ? 'Scanning...' : 'Detect I2C'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={boardActionBusy || camBusy !== null}
                          onClick={() => void runCameraSetup('configure')}
                          className="h-7 px-2 text-[10.5px] font-semibold bg-[#107C41] hover:bg-[#0D6835] disabled:opacity-55 disabled:cursor-not-allowed text-white rounded flex items-center justify-center gap-1"
                        >
                          <CameraRegular className="w-3 h-3" />
                          <span>{camBusy === 'configure' ? 'Applying...' : `Set ${camConnector} + ISP`}</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={boardActionBusy || camBusy !== null}
                          onClick={() => void runCameraSetup('test_start')}
                          className="h-7 px-2 text-[10.5px] font-semibold bg-[#0F172A] hover:bg-slate-800 disabled:opacity-55 disabled:cursor-not-allowed text-white rounded flex items-center justify-center gap-1"
                        >
                          <PlayRegular className="w-3 h-3" />
                          <span>{camBusy === 'test_start' ? 'Starting...' : 'Test SCRFD Demo'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={boardActionBusy || camBusy !== null}
                          onClick={() => void runCameraSetup('test_stop')}
                          className="h-7 px-2 text-[10.5px] font-medium bg-white border border-slate-300 text-slate-700 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 disabled:opacity-55 disabled:cursor-not-allowed rounded flex items-center justify-center gap-1"
                        >
                          <StopRegular className="w-3 h-3" />
                          <span>{camBusy === 'test_stop' ? 'Stopping...' : 'Stop Demo'}</span>
                        </button>
                      </div>

                      {camStatus && (
                        <div className="rounded border border-slate-200 bg-white px-2 py-1.5 space-y-1 text-[10px] font-mono">
                          {camStatus.detected !== undefined && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500">I2C2 (0x36)</span>
                              <span className={camStatus.detected ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                                {camStatus.detected ? 'DETECTED' : 'NOT FOUND'}
                              </span>
                            </div>
                          )}
                          {camStatus.sensorCfgLink && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500 shrink-0">sensor_cfg</span>
                              <span className="text-slate-800 truncate" title={camStatus.sensorCfgLink}>
                                {camStatus.sensorCfgLink}
                              </span>
                            </div>
                          )}
                          {camStatus.ispBinLink && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500 shrink-0">cvi_sdr_bin</span>
                              <span className="text-slate-800 truncate" title={camStatus.ispBinLink}>
                                {camStatus.ispBinLink}
                              </span>
                            </div>
                          )}
                          {camStatus.demoRunning !== undefined && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500">sample_vi_fd</span>
                              <span className={camStatus.demoRunning ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                                {camStatus.demoRunning ? `RUNNING${camStatus.demoPid ? ` (${camStatus.demoPid})` : ''}` : 'STOPPED'}
                              </span>
                            </div>
                          )}
                          {camStatus.demoRunning && camStatus.rtspUrl && (
                            <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-slate-100">
                              <span className="text-emerald-800 truncate" title={camStatus.rtspUrl}>
                                {camStatus.rtspUrl}
                              </span>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(camStatus.rtspUrl || '');
                                    setCopiedRtsp(true);
                                    window.setTimeout(() => setCopiedRtsp(false), 1600);
                                  } catch {
                                    // ignore
                                  }
                                }}
                                className="shrink-0 text-[#107C41] hover:underline font-sans text-[9.5px] font-medium"
                              >
                                {copiedRtsp ? 'Copied!' : 'Copy'}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Generate SSH Key helper */}
                  {!boardStatus.hasLocalKey && (
                    <div className="flex items-center justify-between gap-2 p-2 rounded border border-amber-200 bg-amber-50">
                      <span className="text-[10.5px] text-amber-900 leading-tight">
                        No local <code className="font-mono">id_ed25519</code> key found.
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleGenerateKey()}
                        disabled={keyBusy !== null}
                        className="shrink-0 h-6 px-2 text-[10.5px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white rounded flex items-center gap-1"
                      >
                        <KeyRegular className="w-3 h-3" />
                        <span>{keyBusy === 'gen' ? 'Generating...' : 'Generate Key'}</span>
                      </button>
                    </div>
                  )}

                  {/* Install SSH Key helper when board is reachable but BatchMode fails */}
                  {boardStatus.reachable && !boardStatus.sshOk && (
                    <div className="p-2.5 rounded border border-amber-200 bg-amber-50/70 space-y-2">
                      <div className="text-[10.5px] font-medium text-amber-900">
                        Install public key to board (password is never saved)
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="password"
                          value={sshPassword}
                          onChange={(e) => setSshPassword(e.target.value)}
                          placeholder="One-time SSH password"
                          autoComplete="off"
                          className="flex-1 h-7 px-2 text-[11px] bg-white border border-amber-300 rounded focus:outline-none focus:border-amber-600"
                        />
                        <button
                          type="button"
                          onClick={() => void handleInstallKey()}
                          disabled={keyBusy !== null || !sshPassword}
                          className="shrink-0 h-7 px-2.5 text-[10.5px] font-semibold bg-[#107C41] hover:bg-[#0D6835] disabled:opacity-50 text-white rounded flex items-center gap-1"
                        >
                          <KeyRegular className="w-3 h-3" />
                          <span>{keyBusy === 'install' ? 'Copying...' : 'Install Key'}</span>
                        </button>
                      </div>
                      {boardStatus.copyCommand && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[10px] text-slate-600">
                            <span>Or copy manually:</span>
                            <button
                              type="button"
                              onClick={() => void handleCopyCommand()}
                              className="inline-flex items-center gap-1 text-[#107C41] hover:underline font-medium"
                            >
                              <CopyRegular className="w-3 h-3" />
                              <span>{copiedCmd ? 'Copied!' : 'Copy'}</span>
                            </button>
                          </div>
                          <code className="block p-1.5 text-[9.5px] font-mono bg-white border border-slate-200 rounded break-all text-slate-700">
                            {boardStatus.copyCommand}
                          </code>
                        </div>
                      )}
                    </div>
                  )}

                  {deviceNotice && (
                    <div
                      className={`px-2 py-1.5 rounded text-[10.5px] border leading-snug ${
                        deviceNotice.kind === 'ok'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border-rose-200 text-rose-800'
                      }`}
                    >
                      {deviceNotice.text}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

function MenuItem({
  label,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="w-full px-3 py-1.5 text-left text-slate-700 hover:bg-[#F0FDF4] hover:text-[#064E3B] disabled:text-slate-400 disabled:hover:bg-transparent disabled:cursor-not-allowed flex items-center gap-2 transition-colors"
    >
      {icon && <span className={disabled ? 'text-slate-300' : 'text-slate-500'}>{icon}</span>}
      <span>{label}</span>
    </button>
  );
}

function StatusCheckRow({
  ok,
  label,
  detail,
}: {
  ok: boolean;
  label: string;
  detail: string;
}) {
  return (
    <div className="px-2.5 py-1.5 flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5 text-slate-700">
        {ok ? (
          <CheckmarkCircleRegular className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        ) : (
          <DismissCircleRegular className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        )}
        <span>{label}</span>
      </div>
      <span className={`font-mono text-[10px] truncate max-w-[145px] ${ok ? 'text-emerald-700' : 'text-slate-500'}`}>
        {detail}
      </span>
    </div>
  );
}
