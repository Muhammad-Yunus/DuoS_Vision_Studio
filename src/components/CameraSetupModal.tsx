import React, { useEffect, useRef, useState } from 'react';
import { CameraRegular, DismissRegular } from '@fluentui/react-icons';

interface CameraSetupModalProps {
  open: boolean;
  boardIp: string;
  sshUser: string;
  sshPort: number;
  sshOk: boolean;
  onClose: () => void;
  onConfigured?: (status: { sensorCfgLink?: string; ispBinLink?: string }) => void;
}

interface LogLine {
  id: string;
  time: string;
  level: 'INFO' | 'OK' | 'ERR';
  text: string;
}

function nowTime() {
  return new Date().toLocaleTimeString('en-US', { hour12: false });
}

export function CameraSetupModal({
  open,
  boardIp,
  sshUser,
  sshPort,
  sshOk,
  onClose,
  onConfigured,
}: CameraSetupModalProps) {
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  useEffect(() => {
    if (!open) return;
    logEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [open, logs.length]);

  if (!open) return null;

  const appendLog = (level: LogLine['level'], text: string) => {
    setLogs((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        time: nowTime(),
        level,
        text,
      },
    ]);
  };

  const handleConfigure = async () => {
    if (!sshOk || busy) return;
    setBusy(true);
    appendLog('INFO', `Configuring OV5647 (J2) & ISP calibration on ${sshUser}@${boardIp}:${sshPort}...`);
    try {
      const resp = await fetch('/api/board/camera/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boardIp,
          sshUser,
          sshPort,
          action: 'configure',
          connector: 'J2',
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        sensorCfgLink?: string;
        ispBinLink?: string;
        output?: string;
        error?: string;
      };
      if (data.output?.trim()) {
        appendLog(resp.ok && data.ok ? 'INFO' : 'ERR', data.output.trim());
      }
      if (!resp.ok || !data.ok) {
        appendLog('ERR', data.error || `Camera configuration failed (HTTP ${resp.status}).`);
        return;
      }
      appendLog(
        'OK',
        `Saved persistently: sensor_cfg.ini -> ${data.sensorCfgLink || 'sensor_cfg_OV5647_J2.ini'}, cvi_sdr_bin -> ${data.ispBinLink || 'cvi_sdr_bin_OV5647.bin'}.`
      );
      onConfigured?.({
        sensorCfgLink: data.sensorCfgLink,
        ispBinLink: data.ispBinLink,
      });
    } catch (err) {
      appendLog('ERR', (err as Error).message || 'Request failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <CameraRegular className="w-4 h-4 text-[#107C41]" />
            <div>
              <h3 className="text-[13px] font-semibold text-slate-900">Camera Setup</h3>
              <p className="text-[10.5px] font-mono text-slate-500">
                {sshUser}@{boardIp}:{sshPort}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-800 disabled:opacity-40"
            title="Close"
          >
            <DismissRegular className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-[11.5px] leading-relaxed text-slate-600">
            Updates <code className="font-mono text-slate-800">/mnt/data/sensor_cfg.ini</code> to{' '}
            <code className="font-mono text-slate-800">OV5647_J2</code> and links ISP calibration{' '}
            <code className="font-mono text-slate-800">cvi_sdr_bin_OV5647.bin</code>.
          </p>

          {!sshOk && (
            <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800">
              Connect SSH to your Milk-V Duo S in the top Device menu first.
            </div>
          )}

          <button
            type="button"
            disabled={!sshOk || busy}
            onClick={() => void handleConfigure()}
            className="w-full h-8 rounded bg-[#107C41] hover:bg-[#0C5E31] disabled:opacity-50 disabled:cursor-not-allowed text-white text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-colors"
          >
            <CameraRegular className="w-3.5 h-3.5" />
            <span>{busy ? 'Configuring Camera...' : 'Configure Camera'}</span>
          </button>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                Execution Log
              </span>
              {logs.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setLogs([])}
                  className="text-[10px] text-slate-500 hover:text-slate-800 disabled:opacity-40"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="h-44 overflow-y-auto [overflow-anchor:none] rounded border border-slate-200 bg-slate-950 p-2.5 font-mono text-[10.5px] leading-relaxed">
              {logs.length === 0 ? (
                <div className="text-slate-400">
                  Click &ldquo;Configure Camera&rdquo; to apply OV5647 (J2) &amp; ISP calibration on the board.
                </div>
              ) : (
                logs.map((line) => (
                  <div key={line.id} className="whitespace-pre-wrap break-all">
                    <span className="text-slate-500 mr-1.5">{line.time}</span>
                    <span
                      className={
                        line.level === 'OK'
                          ? 'text-emerald-400 font-semibold'
                          : line.level === 'ERR'
                            ? 'text-rose-400 font-semibold'
                            : 'text-sky-300'
                      }
                    >
                      [{line.level}]
                    </span>{' '}
                    <span className="text-slate-100">{line.text}</span>
                  </div>
                ))
              )}
              <div ref={logEndRef} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
