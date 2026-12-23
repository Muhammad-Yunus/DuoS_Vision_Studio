import React, { useState } from 'react';
import { DismissRegular, SendRegular, SparkleRegular } from '@fluentui/react-icons';
import { useStudioStore } from '../store/useStudioStore.ts';

interface ChatMsg {
  role: 'user' | 'assistant' | 'error';
  text: string;
}

const SUGGESTIONS = [
  'How do I optimize ION memory below 160 MB on SG2000?',
  'Explain CVI_SYS_Bind vs CVI_VPSS_GetChnFrame for my current graph.',
  'Which J3/J4 pins are safe for PWM and I2C2 without breaking UART0?',
];

export function AIAssistantDrawer() {
  const open = useStudioStore((s) => s.aiDrawerOpen);
  const setOpen = useStudioStore((s) => s.setAiDrawerOpen);
  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);
  const ionBudget = useStudioStore((s) => s.ionBudget);
  const drcIssues = useStudioStore((s) => s.drcIssues);
  const pinAllocations = useStudioStore((s) => s.pinAllocations);

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      role: 'assistant',
      text: 'Ask me about your Milk-V Duo S (SG2000) graph, ION/CMA pool budget, J3/J4 pinmux conflicts, CVI/TDL SDK V2 APIs, or FreeRTOS Mailbox IPC.',
    },
  ]);

  if (!open) return null;

  const sendQuestion = async (question: string) => {
    const q = question.trim();
    if (!q || loading) return;
    setMessages((prev) => [...prev, { role: 'user', text: q }]);
    setInput('');
    setLoading(true);

    const contextSummary = [
      `Nodes (${nodes.length}): ${nodes.map((n) => `${n.data.instanceName}[${n.data.typeId}, ${n.data.ionMb}MB]`).join(', ')}`,
      `Links (${edges.length}): ${edges.map((e) => `${e.source}->${e.target}(${e.data.busType}/${e.data.transferMode})`).join(', ')}`,
      `ION/CMA Budget: ${ionBudget.usedMb}/${ionBudget.totalMb}MB (${ionBudget.percentage}%)`,
      `Pin Allocations: ${JSON.stringify(pinAllocations)}`,
      `DRC Issues (${drcIssues.length}): ${drcIssues.map((i) => `[${i.severity}] ${i.code}: ${i.message}`).join(' | ') || 'None'}`,
    ].join('\n');

    try {
      const resp = await fetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, contextSummary }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Assistant request failed');
      }
      setMessages((prev) => [...prev, { role: 'assistant', text: data.reply }]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: 'error', text: (err as Error).message || 'Request failed.' },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/25">
      <div className="w-full max-w-md h-full bg-white border-l border-slate-300 shadow-2xl flex flex-col">
        <div className="h-12 px-4 bg-[#ECFDF5] border-b border-emerald-200 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#064E3B]">
            <SparkleRegular className="w-4 h-4 text-[#107C41]" />
            <span>SG2000 Embedded Assistant</span>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1 text-slate-600 hover:text-slate-900"
          >
            <DismissRegular className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`p-2.5 whitespace-pre-wrap leading-relaxed border ${
                m.role === 'user'
                  ? 'bg-[#F0FDF4] border-emerald-200 text-slate-900 ml-8'
                  : m.role === 'error'
                    ? 'bg-red-50 border-red-200 text-red-800 mr-4'
                    : 'bg-slate-50 border-slate-200 text-slate-800 mr-4'
              }`}
            >
              {m.text}
            </div>
          ))}
          {loading && (
            <div className="p-2.5 bg-slate-50 border border-slate-200 text-slate-500 mr-12">
              Analyzing SG2000 graph context...
            </div>
          )}
        </div>

        <div className="px-3 py-2 border-t border-slate-100 bg-slate-50/70 space-y-1.5">
          <div className="flex flex-wrap gap-1">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void sendQuestion(s)}
                className="px-2 py-1 text-[10px] bg-white border border-slate-200 hover:border-emerald-400 text-slate-700 text-left"
              >
                {s}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendQuestion(input);
            }}
            className="flex gap-1.5"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about CVI SDK, pinmux, ION, or IPC..."
              className="flex-1 h-8 px-2.5 text-xs bg-white border border-slate-300 focus:border-[#107C41] outline-none"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="h-8 px-3 bg-[#107C41] hover:bg-[#0C5E31] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1"
            >
              <SendRegular className="w-3.5 h-3.5" />
              <span>Ask</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
