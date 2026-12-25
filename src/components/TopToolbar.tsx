import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowSyncRegular,
  BrainCircuitRegular,
  BranchRegular,
  ChevronDownRegular,
  CodeRegular,
  CubeRegular,
  DeleteRegular,
  EyeRegular,
  FlashRegular,
  FolderOpenRegular,
  OrganizationRegular,
  PanelLeftContractRegular,
  PlugConnectedRegular,
  QuestionCircleRegular,
  SaveRegular,
  SparkleRegular,
  TableRegular,
  WarningRegular,
  WrenchRegular,
} from '@fluentui/react-icons';
import { useStudioStore } from '../store/useStudioStore.ts';
import { STUDIO_PRESETS } from '../shared/presets.ts';
import { EditorMode, PresetLevel, ViewMode } from '../shared/types.ts';

type MenuKey = 'file' | 'edit' | 'board' | 'tools' | 'help' | 'presets' | null;

const PRESET_LEVEL_META: Array<{ id: PresetLevel; label: string; badgeCls: string }> = [
  { id: 'simple', label: 'Simple', badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { id: 'intermediate', label: 'Intermediate', badgeCls: 'bg-sky-50 text-sky-700 border-sky-200' },
  { id: 'advance', label: 'Advance', badgeCls: 'bg-violet-50 text-violet-700 border-violet-200' },
];

export function TopToolbar() {
  const [openMenu, setOpenMenu] = useState<MenuKey>(null);
  const [presetFilter, setPresetFilter] = useState<'all' | PresetLevel>('all');
  const menuContainerRef = useRef<HTMLDivElement>(null);

  const editorMode = useStudioStore((s) => s.editorMode);
  const viewMode = useStudioStore((s) => s.viewMode);
  const projectName = useStudioStore((s) => s.project.name);
  const dirty = useStudioStore((s) => s.dirty);
  const saving = useStudioStore((s) => s.saving);
  const isBuilding = useStudioStore((s) => s.isBuilding);
  const isDeploying = useStudioStore((s) => s.isDeploying);

  const setEditorMode = useStudioStore((s) => s.setEditorMode);
  const setViewMode = useStudioStore((s) => s.setViewMode);
  const loadPreset = useStudioStore((s) => s.loadPreset);
  const saveProjectToServer = useStudioStore((s) => s.saveProjectToServer);
  const buildProject = useStudioStore((s) => s.buildProject);
  const deployProject = useStudioStore((s) => s.deployProject);
  const regenerateFiles = useStudioStore((s) => s.regenerateFiles);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const setAiDrawerOpen = useStudioStore((s) => s.setAiDrawerOpen);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const setConsoleTab = useStudioStore((s) => s.setConsoleTab);
  const clearConsoleLogs = useStudioStore((s) => s.clearConsoleLogs);
  const togglePinOverlay = useStudioStore((s) => s.togglePinOverlay);
  const refreshToolchains = useStudioStore((s) => s.refreshToolchains);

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
                          }}
                        />
                        <MenuItem
                          icon={<SaveRegular className="w-3.5 h-3.5" />}
                          label="Save Project to Disk"
                          onClick={() => {
                            void saveProjectToServer();
                            setOpenMenu(null);
                          }}
                        />
                        <div className="my-1 border-t border-slate-100" />
                        <MenuItem
                          icon={<ArrowSyncRegular className="w-3.5 h-3.5" />}
                          label="Regenerate C / Pinmux Files"
                          onClick={() => {
                            regenerateFiles();
                            setOpenMenu(null);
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
                          label="Build All Cores"
                          onClick={() => {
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

        {/* Right: Presets, Save, AI Assistant, Build, Flash / Deploy, Run, Check */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'presets' ? null : 'presets')}
              className="h-8 px-2.5 text-[11.5px] font-medium bg-white border border-[#CBD5E1] text-[#1E293B] hover:bg-slate-50 flex items-center gap-1 rounded-md whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
            >
              <span>Presets</span>
              <ChevronDownRegular className="w-3 h-3 text-slate-500" />
            </button>
            {openMenu === 'presets' && (
              <div className="absolute right-0 top-full mt-1 w-[348px] bg-white border border-slate-200 rounded-md shadow-xl z-50 overflow-hidden">
                <div className="px-2.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-700">
                    Presets ({STUDIO_PRESETS.length})
                  </span>
                  <div className="flex items-center gap-1">
                    {(['all', 'simple', 'intermediate', 'advance'] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setPresetFilter(lvl)}
                        className={`px-1.5 py-0.5 text-[10px] font-medium rounded border capitalize transition-colors ${
                          presetFilter === lvl
                            ? 'bg-[#107C41] text-white border-[#107C41]'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="max-h-[460px] overflow-y-auto">
                  {PRESET_LEVEL_META.filter((g) => presetFilter === 'all' || presetFilter === g.id).map(
                    (group) => {
                      const items = STUDIO_PRESETS.filter((p) => p.level === group.id);
                      if (items.length === 0) return null;
                      return (
                        <div key={group.id}>
                          <div className="sticky top-0 z-10 px-3 py-1 bg-slate-100/95 backdrop-blur-sm border-b border-slate-200 flex items-center justify-between">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                              {group.label}
                            </span>
                            <span className={`px-1.5 py-0 text-[9.5px] font-mono rounded border ${group.badgeCls}`}>
                              {items.length}
                            </span>
                          </div>
                          {items.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                loadPreset(p.id);
                                setOpenMenu(null);
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-[#F0FDF4] transition-colors border-b border-slate-100 flex items-start gap-2"
                            >
                              <CubeRegular className="w-3.5 h-3.5 text-[#107C41] shrink-0 mt-0.5" />
                              <div className="min-w-0 flex-1">
                                <div className="text-[11.5px] font-semibold text-slate-900 leading-tight">
                                  {p.name}
                                </div>
                                <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                                  {p.description}
                                </div>
                              </div>
                            </button>
                          ))}
                        </div>
                      );
                    }
                  )}
                </div>
              </div>
            )}
          </div>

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
            disabled={isBuilding}
            className="h-8 px-3 text-[11.5px] font-semibold bg-[#15803D] hover:bg-[#166534] disabled:opacity-60 text-white flex items-center gap-1.5 rounded-md whitespace-nowrap transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
          >
            <WrenchRegular className="w-3.5 h-3.5" />
            <span>{isBuilding ? 'Building...' : 'Build'}</span>
          </button>

          <button
            type="button"
            onClick={() => void deployProject()}
            disabled={isDeploying}
            title="Flash / Deploy to Milk-V Duo S"
            className="h-8 px-3 text-[11.5px] font-semibold bg-[#0D6835] hover:bg-[#084724] disabled:opacity-60 text-white flex items-center gap-1.5 rounded-md whitespace-nowrap transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
          >
            <FlashRegular className="w-3.5 h-3.5" />
            <span>{isDeploying ? 'Flashing...' : 'Flash'}</span>
          </button>
        </div>
      </div>
    </header>
  );
}

function MenuItem({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full px-3 py-1.5 text-left text-slate-700 hover:bg-[#F0FDF4] hover:text-[#064E3B] flex items-center gap-2 transition-colors"
    >
      {icon && <span className="text-slate-500">{icon}</span>}
      <span>{label}</span>
    </button>
  );
}
