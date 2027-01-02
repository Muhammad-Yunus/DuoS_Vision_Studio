import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowSyncRegular,
  ChevronDownRegular,
  ChevronUpRegular,
  CopyRegular,
  DeleteRegular,
  DeveloperBoardRegular,
  ErrorCircleRegular,
  InfoRegular,
  PlugConnectedRegular,
  PlugDisconnectedRegular,
  WarningRegular,
  WindowConsoleRegular,
} from '@fluentui/react-icons';
import { useStudioStore } from '../store/useStudioStore.ts';

interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}

type SerialApi = {
  requestPort(): Promise<SerialPortLike>;
  addEventListener?(type: 'disconnect', listener: (ev: Event & { target?: unknown }) => void): void;
  removeEventListener?(type: 'disconnect', listener: (ev: Event & { target?: unknown }) => void): void;
};

const DEFAULT_CONSOLE_HEIGHT = 172;
const MIN_CONSOLE_HEIGHT = 104;
const MAX_CONSOLE_HEIGHT = 480;

export function BottomConsole() {
  const [command, setCommand] = useState('');
  const [serialConnected, setSerialConnected] = useState(false);
  const [consoleHeight, setConsoleHeight] = useState(DEFAULT_CONSOLE_HEIGHT);
  const [isResizing, setIsResizing] = useState(false);

  // Board Logs tab state
  const [boardLogSource, setBoardLogSource] = useState<'runtime' | 'app' | 'dmesg' | 'syslog' | 'mqtt' | 'ps'>('runtime');
  const [boardLogLines, setBoardLogLines] = useState<number>(120);
  const [boardLogFilter, setBoardLogFilter] = useState('');
  const [boardLogText, setBoardLogText] = useState('');
  const [boardLogError, setBoardLogError] = useState<string | null>(null);
  const [boardLogBusy, setBoardLogBusy] = useState(false);
  const [boardLogAutoRefresh, setBoardLogAutoRefresh] = useState(false);
  const [boardLogUpdatedAt, setBoardLogUpdatedAt] = useState<string | null>(null);
  const [boardLogCopied, setBoardLogCopied] = useState(false);
  const [confirmReboot, setConfirmReboot] = useState(false);
  const [boardSummary, setBoardSummary] = useState<{
    appRunning: boolean;
    appPid: number;
    appState: string;
    mqttRunning: boolean;
    mqttPid: number;
    rtspListening: boolean;
    mqttListening: boolean;
    uptime: string;
    memInfo: string;
  } | null>(null);

  const dragStartRef = useRef<{ y: number; height: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const portRef = useRef<SerialPortLike | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);

  const consoleTab = useStudioStore((s) => s.consoleTab);
  const consoleCollapsed = useStudioStore((s) => s.consoleCollapsed);
  const consoleLogs = useStudioStore((s) => s.consoleLogs);
  const drcIssues = useStudioStore((s) => s.drcIssues);
  const baudRate = useStudioStore((s) => s.baudRate);
  const autoScroll = useStudioStore((s) => s.autoScroll);
  const lineEnding = useStudioStore((s) => s.lineEnding);
  const boardStatus = useStudioStore((s) => s.boardStatus);
  const runnerBusy = useStudioStore((s) => s.runnerBusy);
  const isBuilding = useStudioStore((s) => s.isBuilding);
  const isDeploying = useStudioStore((s) => s.isDeploying);
  const rebootDisabled = runnerBusy !== null || isBuilding || isDeploying;

  const setConsoleTab = useStudioStore((s) => s.setConsoleTab);
  const setConsoleCollapsed = useStudioStore((s) => s.setConsoleCollapsed);
  const setBaudRate = useStudioStore((s) => s.setBaudRate);
  const setAutoScroll = useStudioStore((s) => s.setAutoScroll);
  const setLineEnding = useStudioStore((s) => s.setLineEnding);
  const clearConsoleLogs = useStudioStore((s) => s.clearConsoleLogs);
  const pushConsoleLog = useStudioStore((s) => s.pushConsoleLog);
  const focusNode = useStudioStore((s) => s.focusNode);
  const fetchBoardLogs = useStudioStore((s) => s.fetchBoardLogs);
  const rebootBoard = useStudioStore((s) => s.rebootBoard);

  const problemErrors = drcIssues.filter((i) => i.severity === 'error').length;
  const visibleLogs = consoleLogs.filter((l) =>
    consoleTab === 'uart' ? l.channel === 'uart' : l.channel !== 'uart'
  );
  const lastVisibleLog = visibleLogs.length > 0 ? visibleLogs[visibleLogs.length - 1] : null;
  const lastVisibleLogKey = lastVisibleLog ? `${lastVisibleLog.id}:${lastVisibleLog.text.length}` : '';

  const refreshBoardLogs = useCallback(
    async (srcOverride?: 'runtime' | 'app' | 'dmesg' | 'syslog' | 'mqtt' | 'ps') => {
      const targetSrc = srcOverride ?? boardLogSource;
      setBoardLogBusy(true);
      setBoardLogError(null);
      const res = await fetchBoardLogs(targetSrc, boardLogLines);
      setBoardLogBusy(false);
      if (!res.ok) {
        setBoardLogError(res.error || 'Failed to read logs from board.');
        return;
      }
      setBoardLogText(res.output);
      if (res.summary) setBoardSummary(res.summary);
      setBoardLogUpdatedAt(new Date().toLocaleTimeString('en-US', { hour12: false }));
    },
    [boardLogLines, boardLogSource, fetchBoardLogs]
  );

  useEffect(() => {
    if (consoleTab !== 'board' || consoleCollapsed || !boardStatus.sshOk) return;
    void refreshBoardLogs();
  }, [consoleTab, consoleCollapsed, boardStatus.sshOk, boardLogSource, boardLogLines, refreshBoardLogs]);

  useEffect(() => {
    if (
      consoleTab !== 'board' ||
      consoleCollapsed ||
      !boardLogAutoRefresh ||
      !boardStatus.sshOk ||
      isBuilding ||
      isDeploying ||
      runnerBusy !== null
    ) {
      return;
    }
    const id = window.setInterval(() => {
      void refreshBoardLogs();
    }, 3000);
    return () => window.clearInterval(id);
  }, [
    consoleTab,
    consoleCollapsed,
    boardLogAutoRefresh,
    boardStatus.sshOk,
    isBuilding,
    isDeploying,
    runnerBusy,
    refreshBoardLogs,
  ]);

  const filteredBoardLogLines = boardLogFilter.trim()
    ? boardLogText
        .split(/\r?\n/)
        .filter((line) => line.toLowerCase().includes(boardLogFilter.trim().toLowerCase()))
    : boardLogText
      ? boardLogText.split(/\r?\n/)
      : [];

  const copyBoardLogs = async () => {
    try {
      await navigator.clipboard.writeText(filteredBoardLogLines.join('\n'));
      setBoardLogCopied(true);
      window.setTimeout(() => setBoardLogCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const logUart = (level: 'INFO' | 'OK' | 'WARN' | 'ERROR' | 'RX' | 'TX', text: string) => {
    pushConsoleLog({
      id: `uart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
      channel: 'uart',
      level,
      text,
    });
  };

  useEffect(() => {
    if (!autoScroll || consoleCollapsed) return;
    const scrollToBottom = () => {
      const el = scrollRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    };
    scrollToBottom();
    const rafId = window.requestAnimationFrame(scrollToBottom);
    return () => window.cancelAnimationFrame(rafId);
  }, [lastVisibleLogKey, visibleLogs.length, boardLogText, autoScroll, consoleTab, consoleCollapsed, isBuilding, isDeploying]);

  useEffect(() => {
    const serial = (navigator as unknown as { serial?: SerialApi }).serial;
    const handleDisconnect = (ev: Event & { target?: unknown }) => {
      if (portRef.current && (!ev.target || ev.target === (portRef.current as unknown))) {
        void readerRef.current?.cancel().catch(() => {});
        readerRef.current = null;
        portRef.current = null;
        setSerialConnected(false);
        pushConsoleLog({
          id: `uart-${Date.now()}-disc`,
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
          channel: 'uart',
          level: 'WARN',
          text: 'USB-TTL serial device disconnected.',
        });
      }
    };
    serial?.addEventListener?.('disconnect', handleDisconnect);
    return () => {
      serial?.removeEventListener?.('disconnect', handleDisconnect);
      void readerRef.current?.cancel().catch(() => {});
      void portRef.current?.close().catch(() => {});
    };
  }, [pushConsoleLog]);

  const connectSerial = async () => {
    setConsoleTab('uart');
    const serial = (navigator as unknown as { serial?: SerialApi }).serial;
    if (!serial) {
      logUart('ERROR', 'Web Serial API is not supported in this browser (use Chrome/Edge over HTTPS or localhost).');
      return;
    }
    try {
      const port = await serial.requestPort();
      await port.open({ baudRate });
      portRef.current = port;
      setSerialConnected(true);
      logUart('OK', `Serial port opened @ ${baudRate} baud.`);

      if (port.readable) {
        const reader = port.readable.getReader();
        readerRef.current = reader;
        const decoder = new TextDecoder();
        (async () => {
          try {
            let lineBuf = '';
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              lineBuf += decoder.decode(value, { stream: true });
              const lines = lineBuf.split(/\r?\n/);
              lineBuf = lines.pop() ?? '';
              for (const line of lines) {
                logUart('RX', line);
              }
            }
            if (lineBuf) logUart('RX', lineBuf);
          } catch (err) {
            logUart('WARN', `Serial read ended: ${(err as Error).message}`);
          } finally {
            reader.releaseLock();
            readerRef.current = null;
            setSerialConnected(false);
          }
        })();
      }
    } catch (err) {
      logUart('ERROR', `Serial connect failed: ${(err as Error).message}`);
      setSerialConnected(false);
    }
  };

  const disconnectSerial = async () => {
    try {
      await readerRef.current?.cancel();
      await portRef.current?.close();
      portRef.current = null;
      setSerialConnected(false);
      logUart('INFO', 'Serial port closed.');
    } catch (err) {
      logUart('ERROR', `Serial close failed: ${(err as Error).message}`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = command;
    if (!raw.trim()) return;
    setConsoleTab('uart');
    setCommand('');

    if (!serialConnected || !portRef.current?.writable) {
      logUart('WARN', 'No UART serial port connected. Click "Connect Serial" to open a real device via Web Serial API.');
      return;
    }

    const suffix =
      lineEnding === 'NL & CR' ? '\r\n' : lineEnding === 'LF' ? '\n' : lineEnding === 'CR' ? '\r' : '';
    const writer = portRef.current.writable.getWriter();
    try {
      const encoded = new TextEncoder().encode(raw + suffix);
      await writer.write(encoded);
      logUart('TX', raw);
    } catch (err) {
      logUart('ERROR', `Serial write failed: ${(err as Error).message}`);
    } finally {
      writer.releaseLock();
    }
  };

  const handleResizeStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      if (consoleCollapsed) {
        setConsoleCollapsed(false);
      }
      dragStartRef.current = { y: e.clientY, height: consoleCollapsed ? DEFAULT_CONSOLE_HEIGHT : consoleHeight };
      setIsResizing(true);
    },
    [consoleCollapsed, consoleHeight, setConsoleCollapsed]
  );

  useEffect(() => {
    if (!isResizing) return;
    let rafId: number | null = null;
    let latestY = dragStartRef.current?.y ?? 0;

    const onMove = (e: MouseEvent) => {
      if (!dragStartRef.current) return;
      latestY = e.clientY;
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (!dragStartRef.current) return;
        const delta = dragStartRef.current.y - latestY;
        const next = Math.max(MIN_CONSOLE_HEIGHT, Math.min(MAX_CONSOLE_HEIGHT, dragStartRef.current.height + delta));
        setConsoleHeight(next);
      });
    };
    const onUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      dragStartRef.current = null;
      setIsResizing(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isResizing]);

  return (
    <section
      style={{ height: consoleCollapsed ? 36 : consoleHeight }}
      className="relative shrink-0 bg-white border-t border-slate-200 flex flex-col"
    >
      {/* Top drag-resize handle */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize bottom console dock"
        title="Drag up/down to resize console (double-click to reset)"
        onMouseDown={handleResizeStart}
        onDoubleClick={() => setConsoleHeight(DEFAULT_CONSOLE_HEIGHT)}
        className={`absolute left-0 right-0 top-0 h-1.5 -translate-y-1/2 z-30 cursor-row-resize transition-colors hover:bg-[#107C41]/60 ${
          isResizing ? 'bg-[#107C41]' : 'bg-transparent'
        }`}
      />
      {/* Console Header Bar */}
      <div className="h-9 shrink-0 px-3 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 h-full">
          <button
            type="button"
            onClick={() => setConsoleTab('build')}
            className={`h-full px-2.5 text-[11.5px] font-medium flex items-center gap-1.5 border-b-2 whitespace-nowrap ${
              consoleTab === 'build'
                ? 'text-[#0F172A] border-[#107C41] font-semibold'
                : 'text-slate-500 border-transparent hover:text-slate-900'
            }`}
          >
            <WindowConsoleRegular className="w-3.5 h-3.5" />
            <span>Build Log</span>
          </button>
          <button
            type="button"
            onClick={() => setConsoleTab('uart')}
            className={`h-full px-2.5 text-[11.5px] font-medium flex items-center gap-1.5 border-b-2 whitespace-nowrap ${
              consoleTab === 'uart'
                ? 'text-[#0F172A] border-[#107C41] font-semibold'
                : 'text-slate-500 border-transparent hover:text-slate-900'
            }`}
          >
            <span className="font-mono text-[10px]">&gt;_</span>
            <span>UART Terminal</span>
          </button>
          <button
            type="button"
            onClick={() => setConsoleTab('board')}
            className={`h-full px-2.5 text-[11.5px] font-medium flex items-center gap-1.5 border-b-2 whitespace-nowrap ${
              consoleTab === 'board'
                ? 'text-[#0F172A] border-[#107C41] font-semibold'
                : 'text-slate-500 border-transparent hover:text-slate-900'
            }`}
          >
            <DeveloperBoardRegular className="w-3.5 h-3.5" />
            <span>Board Logs</span>
          </button>
          <button
            type="button"
            onClick={() => setConsoleTab('problems')}
            className={`h-full px-2.5 text-[11.5px] font-medium flex items-center gap-1.5 border-b-2 whitespace-nowrap ${
              consoleTab === 'problems'
                ? 'text-[#0F172A] border-[#107C41] font-semibold'
                : problemErrors > 0
                  ? 'text-red-700 border-transparent'
                  : 'text-slate-500 border-transparent hover:text-slate-900'
            }`}
          >
            <WarningRegular className="w-3.5 h-3.5" />
            <span className="tabular-nums">Problems [{problemErrors}]</span>
          </button>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2 shrink-0 text-[11px]">
          {consoleTab === 'uart' && (
            <>
              <button
                type="button"
                onClick={() => void (serialConnected ? disconnectSerial() : connectSerial())}
                className={`h-6 px-2 rounded border flex items-center gap-1 whitespace-nowrap ${
                  serialConnected
                    ? 'bg-[#DCFCE7] border-emerald-400 text-[#064E3B] font-semibold'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {serialConnected ? (
                  <PlugDisconnectedRegular className="w-3 h-3" />
                ) : (
                  <PlugConnectedRegular className="w-3 h-3" />
                )}
                <span>{serialConnected ? 'Disconnect' : 'Connect Serial'}</span>
              </button>

              <select
                value={baudRate}
                disabled={serialConnected}
                onChange={(e) => setBaudRate(Number(e.target.value))}
                aria-label="UART Baud Rate"
                className="h-6 px-2 font-mono text-[10.5px] bg-white border border-slate-300 rounded text-slate-700 outline-none disabled:opacity-60"
              >
                <option value={9600}>9600 baud</option>
                <option value={57600}>57600 baud</option>
                <option value={115200}>115200 baud</option>
                <option value={921600}>921600 baud</option>
              </select>
            </>
          )}

          {consoleTab === 'board' && (
            <>
              <select
                value={boardLogLines}
                onChange={(e) => setBoardLogLines(Number(e.target.value))}
                aria-label="Board log line count"
                className="h-6 px-1.5 font-mono text-[10.5px] bg-white border border-slate-300 rounded text-slate-700 outline-none"
              >
                <option value={50}>50 lines</option>
                <option value={120}>120 lines</option>
                <option value={250}>250 lines</option>
                <option value={500}>500 lines</option>
              </select>
              <label className="hidden lg:flex items-center gap-1 text-slate-700 cursor-pointer select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={boardLogAutoRefresh}
                  disabled={!boardStatus.sshOk}
                  onChange={(e) => setBoardLogAutoRefresh(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#107C41] rounded disabled:opacity-50"
                />
                <span>Live (3s)</span>
              </label>
              <button
                type="button"
                disabled={!boardStatus.sshOk || boardLogBusy}
                onClick={() => void refreshBoardLogs()}
                className="h-6 px-2 bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1"
              >
                <ArrowSyncRegular className={`w-3 h-3 ${boardLogBusy ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                disabled={filteredBoardLogLines.length === 0}
                onClick={() => void copyBoardLogs()}
                className="h-6 px-2 bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1"
              >
                <CopyRegular className="w-3 h-3" />
                <span>{boardLogCopied ? 'Copied' : 'Copy'}</span>
              </button>
              {boardStatus.sshOk &&
                (!confirmReboot ? (
                  <button
                    type="button"
                    disabled={rebootDisabled}
                    title={isBuilding ? 'Disabled while building' : isDeploying ? 'Disabled while flashing' : 'Reboot Milk-V Duo S'}
                    onClick={() => setConfirmReboot(true)}
                    className="h-6 px-2 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1 whitespace-nowrap"
                  >
                    <ArrowSyncRegular className="w-3 h-3" />
                    <span>{runnerBusy === 'reboot' ? 'Rebooting...' : 'Reboot'}</span>
                  </button>
                ) : (
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={rebootDisabled}
                      onClick={() => {
                        setConfirmReboot(false);
                        setBoardLogAutoRefresh(false);
                        void rebootBoard();
                      }}
                      className="h-6 px-2 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Confirm Reboot
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReboot(false)}
                      className="h-6 px-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                    >
                      Cancel
                    </button>
                  </span>
                ))}
            </>
          )}

          {consoleTab !== 'board' && (
            <button
              type="button"
              onClick={clearConsoleLogs}
              className="h-6 px-2 bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-50 flex items-center gap-1"
            >
              <DeleteRegular className="w-3 h-3" />
              <span>Clear</span>
            </button>
          )}

          <label className="hidden md:flex items-center gap-1.5 text-slate-700 cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
              className="w-3.5 h-3.5 accent-[#107C41] rounded"
            />
            <span>Auto-scroll</span>
          </label>

          <button
            type="button"
            onClick={() => setConsoleCollapsed(!consoleCollapsed)}
            title={consoleCollapsed ? 'Expand console' : 'Collapse console'}
            className="p-1 text-slate-500 hover:text-slate-900"
          >
            {consoleCollapsed ? (
              <ChevronUpRegular className="w-4 h-4" />
            ) : (
              <ChevronDownRegular className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {!consoleCollapsed && (
        <>
          {consoleTab === 'board' && (
            <div className="shrink-0 px-3 py-1.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 font-sans">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    { id: 'runtime', label: 'Runtime' },
                    { id: 'app', label: 'App Log' },
                    { id: 'dmesg', label: 'dmesg' },
                    { id: 'syslog', label: 'TDL / Syslog' },
                    { id: 'mqtt', label: 'MQTT Log' },
                    { id: 'ps', label: 'Processes' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setBoardLogSource(item.id)}
                    className={`h-6 px-2 rounded text-[10.5px] font-medium border transition-colors ${
                      boardLogSource === item.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {boardSummary && (
                  <>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                        !boardSummary.appRunning
                          ? 'bg-slate-50 text-slate-500 border-slate-200'
                          : boardSummary.appState === 'D' || boardSummary.appState === 'Z'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}
                    >
                      App:{boardSummary.appRunning ? `pid=${boardSummary.appPid}${boardSummary.appState ? `(${boardSummary.appState})` : ''}` : 'stopped'}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                        boardSummary.rtspListening
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border-rose-200'
                      }`}
                    >
                      :554 {boardSummary.rtspListening ? 'LISTEN' : 'CLOSED'}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                        boardSummary.mqttListening
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-700 border-amber-200'
                      }`}
                    >
                      :1883 {boardSummary.mqttListening ? 'LISTEN' : 'CLOSED'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-50 text-slate-600 border border-slate-200">
                      up {boardSummary.uptime}
                    </span>
                  </>
                )}
                <input
                  value={boardLogFilter}
                  onChange={(e) => setBoardLogFilter(e.target.value)}
                  placeholder="Filter (e.g. VENC, error, 554)"
                  className="h-6 w-40 px-2 text-[10.5px] font-mono bg-white border border-slate-200 rounded focus:outline-none focus:border-[#107C41]"
                />
                {boardLogUpdatedAt && (
                  <span className="text-[10px] font-mono text-slate-400">{boardLogUpdatedAt}</span>
                )}
              </div>
            </div>
          )}
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto [overflow-anchor:none] px-3 py-2 font-mono text-[11px] leading-[1.6] bg-white"
          >
            {consoleTab === 'uart' && (
              <div className="mb-2 px-2.5 py-1.5 rounded border border-sky-200 bg-sky-50 text-sky-900 text-[10.5px] font-sans leading-snug flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <InfoRegular className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span>
                  Port <strong>USB-C onboard</strong> adalah jaringan <strong>USB RNDIS (192.168.42.1)</strong>, bukan serial UART.
                  Untuk konsol Linux Buildroot, sambungkan adapter <strong>USB-to-TTL</strong> eksternal ke pin:{' '}
                  <code className="font-mono bg-white px-1 rounded border border-sky-200">J4-39 (UART0_TX)</code>,{' '}
                  <code className="font-mono bg-white px-1 rounded border border-sky-200">J4-40 (UART0_RX)</code>,{' '}
                  <code className="font-mono bg-white px-1 rounded border border-sky-200">J4-38 (GND)</code>{' '}
                  @ <strong>115200 8N1</strong>.
                </span>
              </div>
            )}
            {consoleTab === 'board' ? (
              !boardStatus.sshOk ? (
                <div className="text-amber-700 py-1">
                  [WARN] SSH not connected — connect to your Milk-V Duo S in the top Device menu to read dmesg, runtime status, and app logs.
                </div>
              ) : boardLogError ? (
                <div className="text-red-600 py-1">[ERROR] {boardLogError}</div>
              ) : boardLogBusy && !boardLogText ? (
                <div className="text-slate-400 py-1">Fetching {boardLogSource} from board via SSH...</div>
              ) : filteredBoardLogLines.length === 0 ? (
                <div className="text-slate-400 py-1">
                  {boardLogFilter.trim()
                    ? `No lines match filter "${boardLogFilter.trim()}".`
                    : 'No log output returned.'}
                </div>
              ) : (
                filteredBoardLogLines.map((line, i) => {
                  const lower = line.toLowerCase();
                  const cls =
                    lower.includes('[error]') ||
                    lower.includes('failed') ||
                    lower.includes('timeout') ||
                    lower.includes('closed') ||
                    lower.includes('stuck') ||
                    lower.includes('hung') ||
                    lower.includes('oops') ||
                    lower.includes('0xc00')
                      ? 'text-red-600'
                      : lower.includes('[warn]') || lower.includes('mismatch') || lower.includes('retry')
                        ? 'text-amber-700'
                        : line.startsWith('===') || line.startsWith('---')
                          ? 'text-slate-900 font-semibold mt-1'
                          : lower.includes('[ok]') || lower.includes('listen')
                            ? 'text-[#107C41]'
                            : 'text-slate-700';
                  return (
                    <div key={`${boardLogSource}-${i}`} className={`whitespace-pre-wrap break-all ${cls}`}>
                      {line || ' '}
                    </div>
                  );
                })
              )
            ) : consoleTab === 'problems' ? (
              drcIssues.length === 0 ? (
                <div className="text-[#107C41] py-1">
                  [INFO] No DRC errors, pinmux conflicts, cycles, or ION overflows detected.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {drcIssues.map((iss) => (
                    <button
                      key={iss.id}
                      type="button"
                      onClick={() => iss.nodeId && focusNode(iss.nodeId)}
                      className="w-full py-1 text-left flex items-start gap-2 hover:bg-[#F0FDF4] transition-colors"
                    >
                      {iss.severity === 'error' ? (
                        <ErrorCircleRegular className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                      ) : iss.severity === 'warning' ? (
                        <WarningRegular className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                      ) : (
                        <InfoRegular className="w-3.5 h-3.5 text-sky-600 shrink-0 mt-0.5" />
                      )}
                      <span className="text-slate-500 shrink-0">[{iss.code}]</span>
                      <span
                        className={
                          iss.severity === 'error'
                            ? 'text-red-800'
                            : iss.severity === 'warning'
                              ? 'text-amber-800'
                              : 'text-slate-700'
                        }
                      >
                        {iss.message}
                      </span>
                    </button>
                  ))}
                </div>
              )
            ) : visibleLogs.length === 0 ? (
              <div className="text-slate-400 py-1">
                {consoleTab === 'uart'
                  ? 'UART disconnected. Click "Connect Serial" to attach your USB-to-TTL adapter via Web Serial API.'
                  : 'No build logs yet. Click "Build" to run real toolchain checks and compilation.'}
              </div>
            ) : (
              visibleLogs.map((entry) => {
                const levelColor =
                  entry.level === 'ERROR'
                    ? 'text-red-600 font-semibold'
                    : entry.level === 'WARN'
                      ? 'text-amber-700 font-semibold'
                      : entry.level === 'OK' || entry.level === 'INFO'
                        ? 'text-[#107C41] font-semibold'
                        : entry.level === 'TX'
                          ? 'text-blue-700 font-semibold'
                          : 'text-slate-500';
                return (
                  <div key={entry.id} className="whitespace-pre-wrap break-all">
                    <span className="text-slate-400 mr-1.5">{entry.timestamp}</span>
                    <span className={levelColor}>[{entry.level}]</span>{' '}
                    <span className="text-slate-800">{entry.text}</span>
                  </div>
                );
              })
            )}
          </div>

          {consoleTab === 'uart' && (
            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="h-10 shrink-0 px-3 bg-white border-t border-slate-200 flex items-center gap-2"
            >
              <input
                type="text"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder={
                  serialConnected
                    ? 'Send command over connected UART serial port...'
                    : 'Connect Serial first to send UART commands...'
                }
                className="flex-1 h-7 px-2.5 text-[11.5px] font-mono bg-white border border-slate-300 rounded-md focus:border-[#107C41] outline-none"
              />
              <button
                type="submit"
                className="h-7 px-4 rounded-md bg-[#15803D] hover:bg-[#166534] text-white text-[11.5px] font-semibold whitespace-nowrap transition-colors"
              >
                Send
              </button>
              <select
                value={lineEnding}
                onChange={(e) =>
                  setLineEnding(e.target.value as 'NL & CR' | 'LF' | 'CR' | 'NONE')
                }
                aria-label="Line Ending"
                className="h-7 px-2 text-[11px] bg-white border border-slate-300 rounded-md text-slate-700 outline-none"
              >
                <option value="NL & CR">NL &amp; CR</option>
                <option value="LF">LF</option>
                <option value="CR">CR</option>
                <option value="NONE">No line ending</option>
              </select>
            </form>
          )}
        </>
      )}
    </section>
  );
}
