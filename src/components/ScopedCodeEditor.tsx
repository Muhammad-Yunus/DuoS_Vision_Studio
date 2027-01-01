import React, { useEffect, useMemo, useRef, useState } from 'react';
import Editor, { Monaco } from '@monaco-editor/react';
import {
  AddRegular,
  ArrowDownloadRegular,
  CheckmarkCircleFilled,
  CheckmarkRegular,
  CodeRegular,
  CopyRegular,
  DismissRegular,
  ErrorCircleFilled,
  FullScreenMaximizeRegular,
  SearchRegular,
  WarningFilled,
} from '@fluentui/react-icons';
import { useStudioStore } from '../store/useStudioStore.ts';
import { CustomPortSpec, IpcField } from '../shared/types.ts';
import { buildScopedSnippets } from '../shared/codeSnippets.ts';

export interface ScopedCodeEditorProps {
  title: string;
  nodeId: string;
  scope: 'big_core' | 'little_core' | 'mcu_8051';
  nodeKind?: 'task' | 'timer' | 'isr' | 'custom_fn' | 'mcu8051';
  language: 'c' | 'asm51';
  value: string;
  onChange: (next: string) => void;
  height?: number;
  fnInputs?: CustomPortSpec[];
  fnOutputs?: CustomPortSpec[];
}

type SymbolKind =
  | 'macro'
  | 'variable'
  | 'handle'
  | 'field'
  | 'function'
  | 'register'
  | 'port'
  | 'keyword';

interface CompletionSpec {
  label: string;
  detail: string;
  insertText?: string;
  kind: SymbolKind;
}

const SYMBOL_KIND_META: Record<
  SymbolKind,
  { glyph: string; label: string; badgeCls: string; cardBorderHover: string; textCls: string }
> = {
  macro: {
    glyph: '#',
    label: 'Macro',
    badgeCls: 'bg-amber-100 text-amber-800 border-amber-300',
    cardBorderHover: 'hover:border-amber-400 hover:bg-amber-50/60',
    textCls: 'text-amber-900',
  },
  variable: {
    glyph: 'v',
    label: 'Var',
    badgeCls: 'bg-sky-100 text-sky-800 border-sky-300',
    cardBorderHover: 'hover:border-sky-400 hover:bg-sky-50/60',
    textCls: 'text-sky-900',
  },
  handle: {
    glyph: 'H',
    label: 'Handle',
    badgeCls: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    cardBorderHover: 'hover:border-emerald-400 hover:bg-emerald-50/60',
    textCls: 'text-emerald-900',
  },
  field: {
    glyph: '.',
    label: 'Field',
    badgeCls: 'bg-indigo-100 text-indigo-800 border-indigo-300',
    cardBorderHover: 'hover:border-indigo-400 hover:bg-indigo-50/60',
    textCls: 'text-indigo-900',
  },
  function: {
    glyph: 'f',
    label: 'Func',
    badgeCls: 'bg-violet-100 text-violet-800 border-violet-300',
    cardBorderHover: 'hover:border-violet-400 hover:bg-violet-50/60',
    textCls: 'text-violet-900',
  },
  register: {
    glyph: 'R',
    label: 'SFR',
    badgeCls: 'bg-rose-100 text-rose-800 border-rose-300',
    cardBorderHover: 'hover:border-rose-400 hover:bg-rose-50/60',
    textCls: 'text-rose-900',
  },
  port: {
    glyph: '⇄',
    label: 'Port',
    badgeCls: 'bg-teal-100 text-teal-800 border-teal-300',
    cardBorderHover: 'hover:border-teal-400 hover:bg-teal-50/60',
    textCls: 'text-teal-900',
  },
  keyword: {
    glyph: 'K',
    label: 'Op',
    badgeCls: 'bg-slate-200 text-slate-700 border-slate-300',
    cardBorderHover: 'hover:border-slate-400 hover:bg-slate-100',
    textCls: 'text-slate-800',
  },
};

interface SyntaxIssue {
  line: number;
  column: number;
  severity: 'error' | 'warning';
  message: string;
}

const VALID_ASM51_OPS = new Set([
  'NOP', 'AJMP', 'LJMP', 'SJMP', 'JMP', 'ACALL', 'LCALL', 'RET', 'RETI',
  'ADD', 'ADDC', 'SUBB', 'INC', 'DEC', 'MUL', 'DIV', 'DA',
  'ANL', 'ORL', 'XRL', 'CLR', 'CPL', 'RL', 'RLC', 'RR', 'RRC', 'SWAP',
  'MOV', 'MOVC', 'MOVX', 'PUSH', 'POP', 'XCH', 'XCHD',
  'SETB', 'JC', 'JNC', 'JB', 'JNB', 'JBC', 'JZ', 'JNZ', 'CJNE', 'DJNZ',
  'ORG', 'DB', 'DW', 'DS', 'EQU', 'END', 'DATA', 'XDATA', 'CODE',
]);

function checkSyntax(code: string, language: 'c' | 'asm51'): SyntaxIssue[] {
  const issues: SyntaxIssue[] = [];
  const lines = code.split('\n');

  if (language === 'c') {
    const stack: Array<{ ch: string; line: number; col: number }> = [];
    let inBlockComment = false;
    let inString = false;
    let stringStart = { line: 1, col: 1 };
    let blockStart = { line: 1, col: 1 };

    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      let inLineComment = false;
      for (let ci = 0; ci < line.length; ci++) {
        const ch = line[ci];
        const next = line[ci + 1] ?? '';
        const prev = line[ci - 1] ?? '';
        if (inBlockComment) {
          if (ch === '*' && next === '/') {
            inBlockComment = false;
            ci++;
          }
          continue;
        }
        if (inLineComment) break;
        if (inString) {
          if (ch === '"' && prev !== '\\') inString = false;
          continue;
        }
        if (ch === '/' && next === '/') {
          inLineComment = true;
          break;
        }
        if (ch === '/' && next === '*') {
          inBlockComment = true;
          blockStart = { line: li + 1, col: ci + 1 };
          ci++;
          continue;
        }
        if (ch === '"') {
          inString = true;
          stringStart = { line: li + 1, col: ci + 1 };
          continue;
        }
        if (ch === '{' || ch === '(' || ch === '[') {
          stack.push({ ch, line: li + 1, col: ci + 1 });
        } else if (ch === '}' || ch === ')' || ch === ']') {
          const expected = ch === '}' ? '{' : ch === ')' ? '(' : '[';
          const top = stack.pop();
          if (!top || top.ch !== expected) {
            issues.push({
              line: li + 1,
              column: ci + 1,
              severity: 'error',
              message: `Unmatched closing '${ch}'`,
            });
          }
        }
      }
      const stripped = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '').trim();
      if (
        !inBlockComment &&
        !inString &&
        stripped.length > 0 &&
        !stripped.startsWith('#') &&
        !stripped.startsWith('/*') &&
        !stripped.startsWith('*') &&
        !stripped.startsWith('__asm') &&
        !stripped.startsWith('__endasm') &&
        !stripped.startsWith('if') &&
        !stripped.startsWith('for') &&
        !stripped.startsWith('while') &&
        !stripped.startsWith('switch') &&
        !stripped.startsWith('else') &&
        !stripped.startsWith('case ') &&
        !stripped.startsWith('default:') &&
        !stripped.endsWith(';') &&
        !stripped.endsWith('{') &&
        !stripped.endsWith('}') &&
        !stripped.endsWith(':') &&
        !stripped.endsWith(',') &&
        !stripped.endsWith('\\') &&
        /^[a-zA-Z_*]/.test(stripped) &&
        /=|\)\s*$/.test(stripped)
      ) {
        issues.push({
          line: li + 1,
          column: Math.max(1, line.length),
          severity: 'warning',
          message: 'Possible missing semicolon (;)',
        });
      }
    }
    if (inBlockComment) {
      issues.push({
        line: blockStart.line,
        column: blockStart.col,
        severity: 'error',
        message: 'Unclosed block comment /* ... */',
      });
    }
    if (inString) {
      issues.push({
        line: stringStart.line,
        column: stringStart.col,
        severity: 'error',
        message: 'Unclosed string literal',
      });
    }
    for (const un of stack) {
      issues.push({
        line: un.line,
        column: un.col,
        severity: 'error',
        message: `Unclosed '${un.ch}'`,
      });
    }
  } else {
    for (let li = 0; li < lines.length; li++) {
      const raw = lines[li].replace(/;.*$/, '').trim();
      if (!raw) continue;
      const afterLabel = raw.includes(':') ? raw.slice(raw.indexOf(':') + 1).trim() : raw;
      if (!afterLabel) continue;
      const op = afterLabel.split(/\s+/)[0].toUpperCase();
      if (!VALID_ASM51_OPS.has(op)) {
        issues.push({
          line: li + 1,
          column: 1,
          severity: 'warning',
          message: `Unrecognized 8051 opcode/directive "${op}"`,
        });
      }
    }
  }

  return issues;
}

let asm51Registered = false;

function ensureAsm51Language(monaco: Monaco) {
  if (asm51Registered) return;
  asm51Registered = true;
  monaco.languages.register({ id: 'asm51' });
  monaco.languages.setMonarchTokensProvider('asm51', {
    ignoreCase: true,
    tokenizer: {
      root: [
        [/;.*$/, 'comment'],
        [/^\s*[a-zA-Z_][\w]*:/, 'type.identifier'],
        [/\b(MOV|MOVX|MOVC|SETB|CLR|CPL|DJNZ|SJMP|LJMP|AJMP|JMP|ACALL|LCALL|RET|RETI|ANL|ORL|XRL|ADD|ADDC|SUBB|INC|DEC|MUL|DIV|CJNE|JZ|JNZ|JB|JNB|JBC|JC|JNC|PUSH|POP|NOP|ORG|EQU|DB|DW|DS|END|RL|RLC|RR|RRC|SWAP)\b/, 'keyword'],
        [/\b(P0|P1|P2|P3|TCON|TMOD|TH0|TL0|TH1|TL1|IE|IP|SCON|SBUF|ACC|A|B|PSW|SP|DPTR|DPL|DPH|R0|R1|R2|R3|R4|R5|R6|R7)\b/, 'variable.predefined'],
        [/#[0-9a-fA-FxXhHbB]+/, 'number'],
        [/\b0x[0-9a-fA-F]+\b|\b[0-9]+[hHbB]?\b/, 'number'],
        [/"[^"]*"/, 'string'],
      ],
    },
  });
}

function toSafeCSym(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
}

export function ScopedCodeEditor({
  title,
  nodeId,
  scope,
  nodeKind,
  language,
  value,
  onChange,
  height = 200,
  fnInputs,
  fnOutputs,
}: ScopedCodeEditorProps) {
  const [expanded, setExpanded] = useState(false);
  const [sideTab, setSideTab] = useState<'symbols' | 'snippets'>('symbols');
  const [symQuery, setSymQuery] = useState('');
  const [symFilter, setSymFilter] = useState<'all' | SymbolKind>('all');
  const [snipQuery, setSnipQuery] = useState('');
  const [snipCategory, setSnipCategory] = useState<string>('All');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);
  const monacoRef = useRef<Monaco | null>(null);
  const editorRef = useRef<Parameters<NonNullable<Parameters<typeof Editor>[0]['onMount']>>[0] | null>(null);
  const providerDisposeRef = useRef<{ dispose: () => void } | null>(null);

  const issues = useMemo(() => checkSyntax(value, language), [value, language]);
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warnCount = issues.filter((i) => i.severity === 'warning').length;

  const ipcNode = useMemo(() => nodes.find((n) => n.data.typeId === 'mailbox_ipc'), [nodes]);
  const ipcFields = useMemo<IpcField[]>(
    () =>
      Array.isArray(ipcNode?.data.config.structFields)
        ? ipcNode.data.config.structFields
        : [
            { name: 'target_id', type: 'uint16_t', comment: 'Class ID' },
            { name: 'x_center', type: 'uint16_t', comment: 'Normalized X' },
            { name: 'y_center', type: 'uint16_t', comment: 'Normalized Y' },
            { name: 'confidence', type: 'uint8_t', comment: 'Score %' },
          ],
    [ipcNode]
  );
  const structName = String(ipcNode?.data.config.structName ?? 'target_msg_t');
  const cmdId = Number(ipcNode?.data.config.cmdId ?? 0x01);
  const hasCounter = useMemo(() => nodes.some((n) => n.data.typeId === 'object_counter'), [nodes]);
  const hasTpuModel = useMemo(() => nodes.some((n) => n.data.typeId === 'tpu_model'), [nodes]);

  const firstMtxNode = nodes.find((n) => n.data.typeId === 'freertos_mutex');
  const firstSemNode = nodes.find((n) => n.data.typeId === 'freertos_semaphore');
  const firstQueNode = nodes.find((n) => n.data.typeId === 'freertos_queue');
  const firstTmrNode = nodes.find((n) => n.data.typeId === 'freertos_timer');

  // Build real scoped autocomplete symbols strictly matching codegen.ts!
  const completions = useMemo<CompletionSpec[]>(() => {
    const items: CompletionSpec[] = [];

    if (scope === 'big_core') {
      for (const inp of fnInputs ?? []) {
        items.push({
          label: inp.name,
          detail: `Input param (${inp.dataType})`,
          kind: 'port',
        });
      }
      for (const out of fnOutputs ?? []) {
        items.push({
          label: out.name,
          detail: `Output pointer (${out.dataType}*)`,
          insertText: `*${out.name}`,
          kind: 'port',
        });
      }
      items.push(
        { label: 'IPC_CMD_ID', detail: `Macro: 0x${cmdId.toString(16).padStart(2, '0')}`, kind: 'macro' },
        { label: 'NMS_MAX_DETECTIONS', detail: 'Macro: max decoded detections', kind: 'macro' },
        { label: 'VENC_WIDTH', detail: 'Macro: encoder width (px)', kind: 'macro' },
        { label: 'VENC_HEIGHT', detail: 'Macro: encoder height (px)', kind: 'macro' },
        { label: 'VENC_FPS', detail: 'Macro: encoder target FPS', kind: 'macro' },
        { label: 'RTSP_PORT', detail: 'Macro: RTSP server port', kind: 'macro' },
        {
          label: 'send_mailbox_ipc',
          detail: `int send_mailbox_ipc(${structName} msg)`,
          insertText: 'send_mailbox_ipc(msg);',
          kind: 'function',
        }
      );
      if (hasTpuModel) {
        items.push(
          { label: 'g_class_labels', detail: 'const char *const[] — Bound model class names', kind: 'variable' },
          { label: 'g_class_label_count', detail: 'const int — Number of class labels', kind: 'variable' },
          {
            label: 'resolve_class_label',
            detail: 'void resolve_class_label(int cls_id, const char *sdk_name, char *out, size_t out_sz)',
            insertText: 'resolve_class_label(${1:cls_id}, NULL, ${2:lbl}, sizeof(${2:lbl}));',
            kind: 'function',
          }
        );
      }
      if (hasCounter) {
        items.push(
          { label: 'g_line_in_count', detail: 'volatile uint32_t — Line counter IN', kind: 'variable' },
          { label: 'g_line_out_count', detail: 'volatile uint32_t — Line counter OUT', kind: 'variable' },
          { label: 'g_zone_count', detail: 'volatile uint32_t — Objects inside polygon zone', kind: 'variable' },
          {
            label: 'duos_point_in_zone',
            detail: 'int duos_point_in_zone(float px, float py)',
            insertText: 'duos_point_in_zone(${1:px}, ${2:py})',
            kind: 'function',
          }
        );
      }
      for (const f of ipcFields) {
        items.push({
          label: `msg.fields.${f.name}`,
          detail: `${structName} field (${f.type})${f.comment ? ` — ${f.comment}` : ''}`,
          kind: 'field',
        });
      }
      for (const n of nodes.filter((x) => x.data.domain === 'big_core' && x.id !== nodeId)) {
        const macro = n.data.instanceName.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
        items.push({
          label: `NODE_${macro}`,
          detail: `Graph node ref: ${n.data.title}`,
          kind: 'macro',
        });
      }
    } else if (scope === 'little_core') {
      items.push(
        { label: 'IPC_CMD_ID', detail: `Macro: 0x${cmdId.toString(16).padStart(2, '0')} (${ipcNode?.data.config.channelName ?? 'CMDQU'})`, kind: 'macro' },
        { label: 'TASK_PRIORITY', detail: 'Macro: primary task priority', kind: 'macro' },
        { label: 'TASK_STACK_WORDS', detail: 'Macro: primary task stack (words)', kind: 'macro' },
        { label: 'TASK_PERIOD_MS', detail: 'Macro: primary task period (ms)', kind: 'macro' },
        { label: 'QUEUE_DEPTH', detail: 'Macro: IPC RX queue depth', kind: 'macro' },
        { label: 'PWM_FREQ_HZ', detail: 'Macro: configured PWM frequency', kind: 'macro' },
        { label: 'PWM_DUTY_PERMILLE', detail: 'Macro: configured PWM duty (0..1000)', kind: 'macro' },
        { label: 'PWM_POLARITY', detail: 'Macro: PWM polarity string', kind: 'macro' },
        { label: 'has_ipc_msg', detail: 'bool — true when mailbox msg arrived this tick', kind: 'variable' },
        { label: 'rx_msg', detail: `${structName} — Mailbox IPC union`, kind: 'variable' },
        { label: 'g_ipc_queue', detail: 'QueueHandle_t — Mailbox RX queue', kind: 'handle' },
        { label: 'xQueueReceive', detail: 'BaseType_t xQueueReceive(q, &buf, ticks)', insertText: 'xQueueReceive(${1:g_ipc_queue}, &${2:rx_msg}, pdMS_TO_TICKS(${3:10}))', kind: 'function' },
        { label: 'xQueueSend', detail: 'BaseType_t xQueueSend(q, &item, ticks)', insertText: 'xQueueSend(${1:queue}, &${2:item}, 0)', kind: 'function' },
        { label: 'xQueueSendFromISR', detail: 'ISR-safe queue send', insertText: 'xQueueSendFromISR(${1:g_ipc_queue}, &${2:msg}, &woken);', kind: 'function' },
        { label: 'xSemaphoreTake', detail: 'Take mutex or semaphore', insertText: 'xSemaphoreTake(${1:handle}, pdMS_TO_TICKS(${2:50}))', kind: 'function' },
        { label: 'xSemaphoreGive', detail: 'Release mutex or semaphore', insertText: 'xSemaphoreGive(${1:handle});', kind: 'function' },
        { label: 'xSemaphoreGiveFromISR', detail: 'ISR-safe semaphore give', insertText: 'xSemaphoreGiveFromISR(${1:handle}, &woken);', kind: 'function' },
        { label: 'xTimerStart', detail: 'Start software timer', insertText: 'xTimerStart(${1:timer}, 0);', kind: 'function' },
        { label: 'xTimerReset', detail: 'Reset software timer', insertText: 'xTimerReset(${1:timer}, pdMS_TO_TICKS(10));', kind: 'function' },
        { label: 'xTimerStop', detail: 'Stop software timer', insertText: 'xTimerStop(${1:timer}, 0);', kind: 'function' },
        { label: 'xTaskGetTickCount', detail: 'TickType_t xTaskGetTickCount(void)', insertText: 'xTaskGetTickCount()', kind: 'function' },
        { label: 'vTaskDelay', detail: 'Relative RTOS sleep', insertText: 'vTaskDelay(pdMS_TO_TICKS(${1:20}));', kind: 'function' },
        { label: 'vTaskDelayUntil', detail: 'Deterministic periodic RTOS sleep', insertText: 'vTaskDelayUntil(&last_wake, pdMS_TO_TICKS(TASK_PERIOD_MS));', kind: 'function' },
        { label: 'pdMS_TO_TICKS', detail: 'Macro: convert ms to FreeRTOS ticks', insertText: 'pdMS_TO_TICKS(${1:20})', kind: 'macro' },
        { label: 'portYIELD_FROM_ISR', detail: 'Macro: request context switch from ISR', insertText: 'portYIELD_FROM_ISR(woken);', kind: 'macro' }
      );
      for (const f of ipcFields) {
        items.push({
          label: `rx_msg.fields.${f.name}`,
          detail: `IPC field (${f.type})${f.comment ? ` — ${f.comment}` : ''}`,
          kind: 'field',
        });
      }
      for (const n of nodes) {
        const safe = toSafeCSym(n.data.instanceName);
        if (n.data.typeId === 'freertos_mutex') {
          items.push({ label: `g_mtx_${safe}`, detail: 'SemaphoreHandle_t (Mutex)', kind: 'handle' });
        } else if (n.data.typeId === 'freertos_semaphore') {
          items.push({ label: `g_sem_${safe}`, detail: `SemaphoreHandle_t (${n.data.config.semType ?? 'BINARY'})`, kind: 'handle' });
        } else if (n.data.typeId === 'freertos_queue') {
          items.push({ label: `g_que_${safe}`, detail: `QueueHandle_t (${n.data.config.itemType ?? 'uint32_t'}[${n.data.config.queueDepth ?? 16}])`, kind: 'handle' });
        } else if (n.data.typeId === 'freertos_timer') {
          items.push({ label: `g_tmr_${safe}`, detail: 'TimerHandle_t (Soft Timer)', kind: 'handle' });
        }
      }
      const connectedCount = edges.filter((e) => e.source === nodeId || e.target === nodeId).length;
      if (connectedCount > 0) {
        items.push({
          label: 'CONNECTED_NODE_COUNT',
          detail: `Info: ${connectedCount} linked edge(s) on canvas`,
          kind: 'macro',
        });
      }
    } else {
      if (language === 'asm51') {
        for (const op of ['MOV', 'SETB', 'CLR', 'CPL', 'DJNZ', 'SJMP', 'LJMP', 'ACALL', 'LCALL', 'RETI', 'ANL', 'ORL', 'XRL', 'RL', 'RR', 'NOP', 'CJNE', 'JZ', 'JNZ', 'JB', 'JNB']) {
          items.push({ label: op, detail: '8051 instruction', kind: 'keyword' });
        }
      }
      items.push(
        { label: 'LOOP_HZ', detail: 'Macro: configured 8051 loop frequency', kind: 'macro' },
        { label: 'IPC_CMD_ID', detail: `Macro: 0x${cmdId.toString(16).padStart(2, '0')}`, kind: 'macro' },
        { label: 'MCU_MODE', detail: 'Macro: configured 8051 mode string', kind: 'macro' },
        { label: 'WAKE_PIN', detail: 'Macro: configured PWR wake pin (J4-47..50)', kind: 'macro' },
        { label: 'P0', detail: 'SFR 0x80 — Port 0', kind: 'register' },
        { label: 'P1', detail: 'SFR 0x90 — Port 1 (PWR_GPIO_0..3)', kind: 'register' },
        { label: 'P2', detail: 'SFR 0xA0 — Port 2', kind: 'register' },
        { label: 'P3', detail: 'SFR 0xB0 — Port 3', kind: 'register' },
        { label: 'TCON', detail: 'SFR 0x88 — Timer Control', kind: 'register' },
        { label: 'TMOD', detail: 'SFR 0x89 — Timer Mode', kind: 'register' },
        { label: 'TL0', detail: 'SFR 0x8A — Timer 0 Low Byte', kind: 'register' },
        { label: 'TL1', detail: 'SFR 0x8B — Timer 1 Low Byte', kind: 'register' },
        { label: 'TH0', detail: 'SFR 0x8C — Timer 0 High Byte', kind: 'register' },
        { label: 'TH1', detail: 'SFR 0x8D — Timer 1 High Byte', kind: 'register' },
        { label: 'IE', detail: 'SFR 0xA8 — Interrupt Enable', kind: 'register' },
        { label: 'IP', detail: 'SFR 0xB8 — Interrupt Priority', kind: 'register' },
        { label: 'PSW', detail: 'SFR 0xD0 — Program Status Word', kind: 'register' },
        { label: 'SCON', detail: 'SFR 0x98 — Serial Control (PWR_UART0)', kind: 'register' },
        { label: 'SBUF', detail: 'SFR 0x99 — Serial Buffer (PWR_UART0)', kind: 'register' },
        { label: 'heartbeat', detail: 'uint8_t — Local toggle bit inside main()', kind: 'variable' },
        { label: 'ipc_rx_flag', detail: 'volatile uint8_t — Set when mailbox msg arrives', kind: 'variable' },
        { label: 'delay_ms', detail: 'void delay_ms(uint16_t ms)', insertText: 'delay_ms(${1:100});', kind: 'function' }
      );
      for (const f of ipcFields) {
        items.push({
          label: `ipc_rx_data.${f.name}`,
          detail: `Mailbox IPC field (${f.type})${f.comment ? ` — ${f.comment}` : ''}`,
          kind: 'field',
        });
      }
    }
    return items;
  }, [nodes, edges, nodeId, scope, language, fnInputs, fnOutputs, ipcNode, ipcFields, structName, cmdId, hasCounter, hasTpuModel]);

  const snippets = useMemo(
    () =>
      buildScopedSnippets({
        scope,
        language,
        nodeKind,
        structName,
        ipcFields,
        mtxHandle: firstMtxNode ? `g_mtx_${toSafeCSym(firstMtxNode.data.instanceName)}` : undefined,
        semHandle: firstSemNode ? `g_sem_${toSafeCSym(firstSemNode.data.instanceName)}` : undefined,
        queHandle: firstQueNode ? `g_que_${toSafeCSym(firstQueNode.data.instanceName)}` : undefined,
        tmrHandle: firstTmrNode ? `g_tmr_${toSafeCSym(firstTmrNode.data.instanceName)}` : undefined,
        hasCounter,
        hasClassLabels: hasTpuModel,
        fnInputs,
        fnOutputs,
      }),
    [scope, language, nodeKind, structName, ipcFields, firstMtxNode, firstSemNode, firstQueNode, firstTmrNode, hasCounter, hasTpuModel, fnInputs, fnOutputs]
  );

  const availableKinds = useMemo<SymbolKind[]>(() => {
    const set = new Set<SymbolKind>();
    for (const c of completions) set.add(c.kind);
    return Array.from(set);
  }, [completions]);

  const filteredSymbols = useMemo(() => {
    const q = symQuery.trim().toLowerCase();
    return completions.filter((c) => {
      if (symFilter !== 'all' && c.kind !== symFilter) return false;
      if (!q) return true;
      return c.label.toLowerCase().includes(q) || c.detail.toLowerCase().includes(q);
    });
  }, [completions, symFilter, symQuery]);

  const snippetCategories = useMemo(() => {
    const cats = new Set<string>(['All']);
    for (const s of snippets) cats.add(s.category);
    return Array.from(cats);
  }, [snippets]);

  const filteredSnippets = useMemo(() => {
    const q = snipQuery.trim().toLowerCase();
    return snippets.filter((s) => {
      if (snipCategory !== 'All' && s.category !== snipCategory) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q)
      );
    });
  }, [snippets, snipCategory, snipQuery]);

  const flashNotice = (msg: string) => {
    setActionNotice(msg);
    window.setTimeout(() => setActionNotice((prev) => (prev === msg ? null : prev)), 1600);
  };

  const insertAtCursor = (text: string) => {
    const ed = editorRef.current;
    if (ed) {
      const sel = ed.getSelection();
      if (sel) {
        ed.executeEdits('scoped-insert', [{ range: sel, text }]);
        ed.focus();
        return;
      }
    }
    const next = value.trimEnd() ? `${value.trimEnd()}\n${text}\n` : `${text}\n`;
    onChange(next);
  };

  const handleLoadSnippet = (code: string, label: string) => {
    onChange(code + (code.endsWith('\n') ? '' : '\n'));
    flashNotice(`Loaded "${label}"`);
    editorRef.current?.focus();
  };

  const handleCopySnippet = async (id: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      flashNotice('Clipboard unavailable');
    }
  };

  useEffect(() => {
    const monaco = monacoRef.current;
    const ed = editorRef.current;
    if (!monaco || !ed) return;
    const model = ed.getModel();
    if (!model) return;
    monaco.editor.setModelMarkers(
      model,
      'duos-scoped-check',
      issues.map((it) => ({
        startLineNumber: it.line,
        startColumn: it.column,
        endLineNumber: it.line,
        endColumn: it.column + 1,
        message: it.message,
        severity:
          it.severity === 'error'
            ? monaco.MarkerSeverity.Error
            : monaco.MarkerSeverity.Warning,
      }))
    );
  }, [issues]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    providerDisposeRef.current?.dispose();
    const monacoLang = language === 'asm51' ? 'asm51' : 'c';
    providerDisposeRef.current = monaco.languages.registerCompletionItemProvider(monacoLang, {
      triggerCharacters: ['.', '>'],
      provideCompletionItems: (model: any, position: any) => {
        const word = model.getWordUntilPosition(position);
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        return {
          suggestions: completions.map((c) => ({
            label: c.label,
            detail: `[${SYMBOL_KIND_META[c.kind].label}] ${c.detail}`,
            kind:
              c.kind === 'function'
                ? monaco.languages.CompletionItemKind.Function
                : c.kind === 'field'
                  ? monaco.languages.CompletionItemKind.Field
                  : c.kind === 'macro'
                    ? monaco.languages.CompletionItemKind.Constant
                    : c.kind === 'register'
                      ? monaco.languages.CompletionItemKind.Module
                      : c.kind === 'handle'
                        ? monaco.languages.CompletionItemKind.Interface
                        : c.kind === 'port'
                          ? monaco.languages.CompletionItemKind.Property
                          : c.kind === 'keyword'
                            ? monaco.languages.CompletionItemKind.Keyword
                            : monaco.languages.CompletionItemKind.Variable,
            insertText: c.insertText ?? c.label,
            insertTextRules: c.insertText?.includes('${')
              ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
              : undefined,
            range,
          })),
        };
      },
    });
    return () => {
      providerDisposeRef.current?.dispose();
      providerDisposeRef.current = null;
    };
  }, [completions, language]);

  const handleMount = (
    editor: Parameters<NonNullable<Parameters<typeof Editor>[0]['onMount']>>[0],
    monaco: Monaco
  ) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    ensureAsm51Language(monaco);
  };

  const statusBadge =
    errorCount > 0 ? (
      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-rose-700">
        <ErrorCircleFilled className="w-3 h-3" /> {errorCount} err{warnCount > 0 ? `, ${warnCount} warn` : ''}
      </span>
    ) : warnCount > 0 ? (
      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-700">
        <WarningFilled className="w-3 h-3" /> {warnCount} warn
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700">
        <CheckmarkCircleFilled className="w-3 h-3" /> OK
      </span>
    );

  const editorElement = (h: number | string) => (
    <Editor
      height={h}
      language={language === 'asm51' ? 'asm51' : 'c'}
      value={value}
      theme="vs"
      onMount={handleMount}
      onChange={(v) => onChange(v ?? '')}
      options={{
        fontSize: expanded ? 12.5 : 11,
        fontFamily: '"JetBrains Mono", monospace',
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        lineNumbers: 'on',
        glyphMargin: false,
        folding: false,
        wordWrap: 'on',
        tabSize: 4,
        automaticLayout: true,
        quickSuggestions: true,
        suggestOnTriggerCharacters: true,
      }}
    />
  );

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-600 truncate">
            {title}
          </span>
          {statusBadge}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSideTab('snippets');
              setExpanded(true);
            }}
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-emerald-50 hover:text-emerald-800 hover:border-emerald-300"
            title="Open code snippets & expanded editor"
          >
            <CodeRegular className="w-3 h-3" />
            <span>Snippets</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSideTab('symbols');
              setExpanded(true);
            }}
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-slate-50"
            title="Expand code editor"
          >
            <FullScreenMaximizeRegular className="w-3 h-3" />
            <span>Expand</span>
          </button>
        </div>
      </div>
      <div className="rounded border border-slate-300 overflow-hidden bg-white">
        {editorElement(height)}
      </div>
      {issues.length > 0 && (
        <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1 space-y-0.5 max-h-20 overflow-y-auto">
          {issues.slice(0, 4).map((it, idx) => (
            <div
              key={`${it.line}-${idx}`}
              className={`text-[10px] font-mono ${it.severity === 'error' ? 'text-rose-700' : 'text-amber-700'}`}
            >
              L{it.line}:{it.column} {it.message}
            </div>
          ))}
        </div>
      )}

      {expanded && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setExpanded(false);
          }}
        >
          <div className="w-full max-w-6xl h-[84vh] rounded-lg border border-slate-200 bg-white shadow-2xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
              <div className="flex items-center gap-3 min-w-0">
                <span className="text-[13px] font-semibold text-slate-900 truncate">{title}</span>
                <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-mono text-slate-600 uppercase">
                  {scope} · {language}
                </span>
                {statusBadge}
                {actionNotice && (
                  <span className="text-[10.5px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-0.5">
                    {actionNotice}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                title="Close editor"
              >
                <DismissRegular className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 flex overflow-hidden">
              <div className="flex-1 min-w-0 h-full">
                {editorElement('100%')}
              </div>

              {/* Right Sidebar: Color-coded Scoped Symbols + SG2000 Code Snippets */}
              <div className="w-80 shrink-0 border-l border-slate-200 bg-slate-50 flex flex-col overflow-hidden">
                <div className="grid grid-cols-2 border-b border-slate-200 bg-white shrink-0">
                  <button
                    type="button"
                    onClick={() => setSideTab('symbols')}
                    className={`py-2 text-[11px] font-semibold border-b-2 transition-colors ${
                      sideTab === 'symbols'
                        ? 'border-[#107C41] text-[#064E3B] bg-emerald-50/40'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Symbols ({completions.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSideTab('snippets')}
                    className={`py-2 text-[11px] font-semibold border-b-2 transition-colors ${
                      sideTab === 'snippets'
                        ? 'border-[#107C41] text-[#064E3B] bg-emerald-50/40'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Snippets ({snippets.length})
                  </button>
                </div>

                {sideTab === 'symbols' ? (
                  <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                    <div className="p-2.5 border-b border-slate-200 space-y-2 bg-slate-50 shrink-0">
                      <div className="relative">
                        <SearchRegular className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={symQuery}
                          onChange={(e) => setSymQuery(e.target.value)}
                          placeholder="Filter symbols..."
                          className="w-full h-7 pl-7 pr-2 text-[11px] bg-white border border-slate-300 rounded outline-none focus:border-[#107C41]"
                        />
                      </div>
                      {/* Color-coded symbol kind legend + filter chips */}
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => setSymFilter('all')}
                          className={`px-1.5 py-0.5 rounded border text-[9.5px] font-semibold transition-colors ${
                            symFilter === 'all'
                              ? 'bg-slate-800 text-white border-slate-800'
                              : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          All
                        </button>
                        {availableKinds.map((k) => {
                          const m = SYMBOL_KIND_META[k];
                          const active = symFilter === k;
                          return (
                            <button
                              key={k}
                              type="button"
                              onClick={() => setSymFilter(active ? 'all' : k)}
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] font-semibold transition-colors ${
                                active
                                  ? `${m.badgeCls} ring-1 ring-slate-500`
                                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              <span className={`font-mono font-bold inline-flex items-center justify-center w-3.5 h-3.5 rounded-[3px] border text-[9px] leading-none ${m.badgeCls}`}>
                                {m.glyph}
                              </span>
                              <span>{m.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
                      {filteredSymbols.length === 0 ? (
                        <div className="text-[11px] text-slate-400 italic text-center py-6">
                          No matching symbols
                        </div>
                      ) : (
                        filteredSymbols.map((sym) => {
                          const m = SYMBOL_KIND_META[sym.kind];
                          return (
                            <button
                              key={`${sym.kind}-${sym.label}`}
                              type="button"
                              onClick={() => {
                                const text = sym.insertText?.replace(/\$\{\d+:?([^}]*)\}/g, '$1') ?? sym.label;
                                insertAtCursor(text);
                                flashNotice(`Inserted ${sym.label}`);
                              }}
                              className={`w-full text-left rounded border border-slate-200 bg-white px-2 py-1.5 transition-colors flex items-start gap-2 ${m.cardBorderHover}`}
                              title={`[${m.label}] Click to insert at cursor`}
                            >
                              <span
                                className={`shrink-0 mt-0.5 w-4 h-4 rounded-[3px] border font-mono font-bold text-[10px] flex items-center justify-center leading-none ${m.badgeCls}`}
                              >
                                {m.glyph}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className={`text-[10.5px] font-mono font-semibold truncate ${m.textCls}`}>
                                  {sym.label}
                                </div>
                                <div className="text-[9.5px] text-slate-500 leading-tight break-words">
                                  {sym.detail}
                                </div>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                    <div className="p-2.5 border-b border-slate-200 space-y-2 bg-slate-50 shrink-0">
                      <div className="relative">
                        <SearchRegular className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={snipQuery}
                          onChange={(e) => setSnipQuery(e.target.value)}
                          placeholder="Search snippets (LED, IPC, mutex...)"
                          className="w-full h-7 pl-7 pr-2 text-[11px] bg-white border border-slate-300 rounded outline-none focus:border-[#107C41]"
                        />
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {snippetCategories.map((cat) => (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setSnipCategory(cat)}
                            className={`px-1.5 py-0.5 rounded border text-[9.5px] font-medium transition-colors ${
                              snipCategory === cat
                                ? 'bg-[#107C41] text-white border-[#107C41]'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {cat}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
                      {filteredSnippets.length === 0 ? (
                        <div className="text-[11px] text-slate-400 italic text-center py-6">
                          No matching snippets
                        </div>
                      ) : (
                        filteredSnippets.map((sn) => (
                          <div
                            key={sn.id}
                            className="rounded-md border border-slate-200 bg-white overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                          >
                            <div className="px-2.5 py-2 space-y-1">
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-[11px] font-semibold text-slate-900 leading-tight">
                                  {sn.title}
                                </span>
                                <span className="shrink-0 px-1.5 py-0.2 rounded bg-slate-100 border border-slate-200 text-[9px] font-medium text-slate-600">
                                  {sn.category}
                                </span>
                              </div>
                              <p className="text-[9.5px] text-slate-500 leading-snug">
                                {sn.description}
                              </p>
                              <pre className="mt-1 p-1.5 rounded bg-slate-900 text-slate-100 font-mono text-[9.5px] leading-snug overflow-x-auto max-h-28">
                                {sn.code}
                              </pre>
                              <div className="pt-1 flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    insertAtCursor(sn.code);
                                    flashNotice(`Inserted "${sn.title}"`);
                                  }}
                                  className="flex-1 h-6 px-2 rounded bg-[#107C41] hover:bg-[#0D6835] text-white text-[10px] font-semibold inline-flex items-center justify-center gap-1"
                                  title="Insert snippet at cursor position"
                                >
                                  <AddRegular className="w-3 h-3" />
                                  <span>Insert</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleLoadSnippet(sn.code, sn.title)}
                                  className="h-6 px-2 rounded border border-slate-300 bg-white hover:bg-amber-50 hover:border-amber-300 text-slate-700 text-[10px] font-medium inline-flex items-center justify-center gap-1"
                                  title="Replace editor content with this snippet"
                                >
                                  <ArrowDownloadRegular className="w-3 h-3" />
                                  <span>Load</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleCopySnippet(sn.id, sn.code)}
                                  className="h-6 px-2 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[10px] font-medium inline-flex items-center justify-center gap-1"
                                  title="Copy snippet to clipboard"
                                >
                                  {copiedId === sn.id ? (
                                    <>
                                      <CheckmarkRegular className="w-3 h-3 text-emerald-600" />
                                      <span className="text-emerald-700">Copied</span>
                                    </>
                                  ) : (
                                    <>
                                      <CopyRegular className="w-3 h-3" />
                                      <span>Copy</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
