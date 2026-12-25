import React from 'react';
import Editor from '@monaco-editor/react';
import {
  ArrowSyncRegular,
  DocumentCodeRegular,
  FolderRegular,
  SaveRegular,
} from '@fluentui/react-icons';
import { useStudioStore } from '../store/useStudioStore.ts';

function getLanguageForFile(filePath: string): string {
  if (filePath.endsWith('.c') || filePath.endsWith('.h')) return 'c';
  if (filePath.endsWith('.sh')) return 'shell';
  if (filePath.endsWith('.txt') || filePath.endsWith('CMakeLists.txt')) return 'cmake';
  if (filePath.endsWith('.json')) return 'json';
  return 'plaintext';
}

export function CodeWorkspace({ compact = false }: { compact?: boolean }) {
  const project = useStudioStore((s) => s.project);
  const files = useStudioStore((s) => s.files);
  const manualFiles = useStudioStore((s) => s.manualFiles);
  const activeFile = useStudioStore((s) => s.activeFile);
  const setActiveFile = useStudioStore((s) => s.setActiveFile);
  const updateFileContent = useStudioStore((s) => s.updateFileContent);
  const regenerateFiles = useStudioStore((s) => s.regenerateFiles);
  const saveProjectToServer = useStudioStore((s) => s.saveProjectToServer);

  const fileList = Object.keys(files).sort();
  const content = files[activeFile] ?? '';
  const isManual = Boolean(manualFiles[activeFile]);

  return (
    <div className="flex-1 h-full flex bg-white border-l border-slate-200 overflow-hidden min-w-0">
      {/* File Explorer */}
      <div
        className={`${
          compact ? 'w-[172px]' : 'w-[228px]'
        } shrink-0 bg-slate-50 border-r border-slate-200 flex flex-col overflow-hidden`}
      >
        <div className="px-2.5 py-2 border-b border-slate-200 flex items-center justify-between gap-1">
          <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-700 uppercase tracking-wider truncate">
            <FolderRegular className="w-3.5 h-3.5 text-[#107C41] shrink-0" />
            <span className="truncate">{project.slug}</span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto py-1 space-y-0.5">
          {fileList.map((relPath) => {
            const active = relPath === activeFile;
            const fileName = relPath.split('/').pop() ?? relPath;
            const dirLabel = relPath.split('/').slice(0, -1).join('/');
            return (
              <button
                key={relPath}
                type="button"
                onClick={() => setActiveFile(relPath)}
                className={`w-full px-2.5 py-1.5 text-left flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-[#DCFCE7] text-[#064E3B] font-semibold'
                    : 'text-slate-700 hover:bg-slate-200/60'
                }`}
              >
                <DocumentCodeRegular className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-mono truncate leading-tight">
                    {fileName}
                    {manualFiles[relPath] ? <span className="text-amber-600 ml-0.5">*</span> : null}
                  </div>
                  {!compact && (
                    <div className="text-[9.5px] font-mono text-slate-400 truncate">
                      {dirLabel}
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Monaco Editor Pane */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <div className="h-8 shrink-0 px-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="text-[11px] font-mono text-slate-700 truncate">
            ./projects/{project.slug}/{activeFile}
            {isManual && (
              <span className="ml-1.5 text-[10px] text-amber-700 font-sans font-medium" title="Manual edit preserved across graph changes; click Regenerate to reset.">
                (edited)
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={regenerateFiles}
              title="Regenerate source files from current graph topology"
              className="h-6 px-2 text-[10.5px] font-medium bg-white border border-slate-300 text-slate-700 hover:bg-[#F0FDF4] flex items-center gap-1 whitespace-nowrap"
            >
              <ArrowSyncRegular className="w-3 h-3" />
              <span>Regenerate</span>
            </button>
            <button
              type="button"
              onClick={() => void saveProjectToServer()}
              className="h-6 px-2 text-[10.5px] font-medium bg-[#107C41] text-white hover:bg-[#0C5E31] flex items-center gap-1 whitespace-nowrap"
            >
              <SaveRegular className="w-3 h-3" />
              <span>Save</span>
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 min-w-0 overflow-hidden">
          <Editor
            height="100%"
            language={getLanguageForFile(activeFile)}
            value={content}
            theme="vs"
            onChange={(val) => updateFileContent(activeFile, val ?? '')}
            options={{
              fontSize: compact ? 11.5 : 12.5,
              fontFamily: '"JetBrains Mono", monospace',
              minimap: { enabled: !compact },
              scrollBeyondLastLine: false,
              wordWrap: 'off',
              lineNumbers: 'on',
              renderLineHighlight: 'all',
              automaticLayout: true,
              tabSize: 4,
            }}
          />
        </div>
      </div>
    </div>
  );
}
