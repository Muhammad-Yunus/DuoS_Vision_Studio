import React, { useEffect } from 'react';
import { FluentProvider } from '@fluentui/react-components';
import { milkvLightTheme } from './components/theme.ts';
import { TopToolbar } from './components/TopToolbar.tsx';
import { DevicePreviewPanel } from './components/DevicePreviewPanel.tsx';
import { NodeLibraryPanel } from './components/NodeLibraryPanel.tsx';
import { NodeGraphCanvas } from './components/NodeGraphCanvas.tsx';
import { RightInspectorPanel } from './components/RightInspectorPanel.tsx';
import { CodeWorkspace } from './components/CodeWorkspace.tsx';
import { TrainMLPanel } from './components/TrainMLPanel.tsx';
import { BottomConsole } from './components/BottomConsole.tsx';
import { AIAssistantDrawer } from './components/AIAssistantDrawer.tsx';
import { StudioModals } from './components/Modals.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { useStudioStore } from './store/useStudioStore.ts';

function makeClientLog(level: 'INFO' | 'WARN' | 'ERROR', text: string) {
  return {
    id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
    channel: 'build' as const,
    level,
    text,
  };
}

export default function App() {
  const viewMode = useStudioStore((s) => s.viewMode);
  const hydrateProject = useStudioStore((s) => s.hydrateProject);
  const checkBoardStatus = useStudioStore((s) => s.checkBoardStatus);
  const pushConsoleLog = useStudioStore((s) => s.pushConsoleLog);
  const updateTelemetry = useStudioStore((s) => s.updateTelemetry);
  const setLiveDetections = useStudioStore((s) => s.setLiveDetections);
  const setBackendError = useStudioStore((s) => s.setBackendError);

  // Hydrate last opened project (or first available project) from backend SQLite/folder store
  useEffect(() => {
    let active = true;
    const loadInitialProject = async () => {
      let lastSlug = '';
      try {
        lastSlug = window.localStorage.getItem('duos:lastProjectSlug') || '';
      } catch {
        lastSlug = '';
      }

      const tryFetchSlug = async (slug: string) => {
        const res = await fetch(`/api/projects/${encodeURIComponent(slug)}`);
        if (!res.ok) return null;
        return res.json();
      };

      let bundle = lastSlug ? await tryFetchSlug(lastSlug).catch(() => null) : null;
      if (!bundle?.project) {
        bundle = await tryFetchSlug('ov5647-ai-rtsp-pwm').catch(() => null);
      }
      if (!bundle?.project) {
        const listRes = await fetch('/api/projects');
        if (!listRes.ok) {
          throw new Error(`Failed to list projects (HTTP ${listRes.status})`);
        }
        const listData = (await listRes.json()) as { projects?: Array<{ slug: string }> };
        const firstSlug = listData.projects?.[0]?.slug;
        if (firstSlug) {
          bundle = await tryFetchSlug(firstSlug);
        }
      }
      if (!active) return;
      if (!bundle?.project) {
        throw new Error('No projects found on server.');
      }
      hydrateProject(bundle);
      void checkBoardStatus({
        boardIp: bundle.project.boardIp,
        sshUser: bundle.project.sshUser,
        sshPort: bundle.project.sshPort,
      });
    };

    void loadInitialProject().catch((err: Error) => {
      if (!active) return;
      setBackendError(err.message);
      pushConsoleLog(makeClientLog('ERROR', `Backend project hydration failed: ${err.message}`));
    });
    return () => {
      active = false;
    };
  }, [hydrateProject, checkBoardStatus, pushConsoleLog, setBackendError]);

  // Periodically check board SSH readiness while tab is visible
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const s = useStudioStore.getState();
      if (s.isDeploying || s.boardStatus.status === 'checking') return;
      void s.checkBoardStatus();
    }, 20_000);
    return () => window.clearInterval(timer);
  }, []);

  // Connect WebSocket with exponential backoff reconnect
  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let attempts = 0;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      try {
        ws = new WebSocket(wsUrl);
        ws.onopen = () => {
          attempts = 0;
          setBackendError(null);
        };
        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'console' && msg.payload) {
              pushConsoleLog(msg.payload);
            } else if (msg.type === 'telemetry' && msg.payload) {
              updateTelemetry(msg.payload);
            } else if (msg.type === 'detections' && msg.payload) {
              setLiveDetections(msg.payload);
            } else if (msg.type === 'connected' && msg.payload?.toolchains) {
              updateTelemetry({ toolchains: msg.payload.toolchains });
            }
          } catch (err) {
            pushConsoleLog(makeClientLog('WARN', `Malformed WebSocket message: ${(err as Error).message}`));
          }
        };
        ws.onerror = () => {
          // onclose handles reconnect cleanly
        };
        ws.onclose = () => {
          if (disposed) return;
          attempts += 1;
          const delayMs = Math.min(15_000, 1000 * Math.pow(2, Math.min(attempts, 4)));
          if (attempts === 1) {
            pushConsoleLog(makeClientLog('WARN', `WebSocket disconnected. Reconnecting in ${Math.round(delayMs / 1000)}s...`));
          }
          retryTimer = window.setTimeout(connect, delayMs);
        };
      } catch (err) {
        pushConsoleLog(makeClientLog('ERROR', `WebSocket init failed: ${(err as Error).message}`));
      }
    };

    connect();
    return () => {
      disposed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      ws?.close();
    };
  }, [pushConsoleLog, updateTelemetry, setLiveDetections, setBackendError]);

  return (
    <FluentProvider theme={milkvLightTheme} className="h-full w-full">
      <div className="h-screen w-screen flex flex-col overflow-hidden bg-white text-[#0F172A]">
        <TopToolbar />

        <div className="flex-1 flex min-h-0 overflow-hidden">
          <DevicePreviewPanel />

          <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
            <div className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
              {(viewMode === 'graph' || viewMode === 'split') && <NodeLibraryPanel />}

              {viewMode === 'graph' && (
                <ErrorBoundary name="Node Graph Canvas">
                  <NodeGraphCanvas />
                </ErrorBoundary>
              )}

              {viewMode === 'split' && (
                <div className="flex-1 flex min-w-0 h-full overflow-hidden">
                  <div className="w-[54%] min-w-[320px] h-full flex overflow-hidden">
                    <ErrorBoundary name="Node Graph Canvas">
                      <NodeGraphCanvas />
                    </ErrorBoundary>
                  </div>
                  <div className="flex-1 min-w-[260px] h-full flex overflow-hidden">
                    <ErrorBoundary name="Code Editor">
                      <CodeWorkspace compact />
                    </ErrorBoundary>
                  </div>
                </div>
              )}

              {viewMode === 'code' && (
                <ErrorBoundary name="Code Editor">
                  <CodeWorkspace />
                </ErrorBoundary>
              )}

              {viewMode === 'train_ml' && (
                <ErrorBoundary name="Models Workspace">
                  <TrainMLPanel />
                </ErrorBoundary>
              )}
            </div>

            <ErrorBoundary name="Bottom Console">
              <BottomConsole />
            </ErrorBoundary>
          </div>

          <ErrorBoundary name="Right Inspector">
            <RightInspectorPanel />
          </ErrorBoundary>
        </div>

        <AIAssistantDrawer />
        <StudioModals />
      </div>
    </FluentProvider>
  );
}
