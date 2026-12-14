import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Brain,
  CheckCircle2,
  ClipboardCopy,
  FileText,
  Layers,
  Loader2,
  MessageSquarePlus,
  Network,
  Paperclip,
  Play,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import type {
  AgentProfile,
  AgentRunStatus,
  GlobalAgentExecution,
  GlobalChatMode,
  GlobalChatRun,
  GlobalLiveNote,
  GlobalSession,
  MemoryScope,
  StoredDocumentItem,
  StudioSettings,
  UploadedAttachment,
} from '../types';
import { apiFetch, readJsonResponse } from '../utils/http';
import type { SavedProviderRecord } from '../utils/providerStorage';
import { MarkdownView } from './MarkdownView';

interface GlobalChatTabProps {
  sessions: GlobalSession[];
  agents: AgentProfile[];
  availableProviders: string[];
  documents: StoredDocumentItem[];
  activeProjectPath: string;
  settings: StudioSettings;
  getSavedProvidersForSync: () => SavedProviderRecord[];
  onRefreshSessions: () => Promise<void>;
  onRefreshTasks: () => Promise<void>;
  onOpenMemoryManager: () => void;
  onSendSynthesisToCodingAgent: (synthesisPrompt: string) => void;
  onAlert: (title: string, message: string) => Promise<void>;
  onConfirm: (
    title: string,
    message: string,
    variant?: 'info' | 'warning' | 'danger'
  ) => Promise<boolean>;
  onPrompt: (
    title: string,
    message: string,
    defaultValue?: string
  ) => Promise<string | null>;
  onStatusMessage: (msg: string) => void;
  onBusyChange: (busy: boolean) => void;
}

const STATUS_BADGE: Record<
  AgentRunStatus,
  { label: string; colorClass: string }
> = {
  disconnected: { label: 'Desconectado', colorClass: 'text-slate-500' },
  connecting: { label: 'Conectando...', colorClass: 'text-sky-400' },
  available: { label: 'Disponible', colorClass: 'text-slate-300' },
  working: { label: 'Trabajando...', colorClass: 'text-indigo-300' },
  waiting: { label: 'Esperando', colorClass: 'text-amber-300' },
  completed: { label: 'Completado', colorClass: 'text-emerald-400' },
  error: { label: 'Error', colorClass: 'text-rose-400' },
  cancelled: { label: 'Cancelado', colorClass: 'text-amber-400' },
};

export function GlobalChatTab({
  sessions,
  agents,
  availableProviders,
  documents,
  activeProjectPath,
  settings,
  getSavedProvidersForSync,
  onRefreshSessions,
  onRefreshTasks,
  onOpenMemoryManager,
  onSendSynthesisToCodingAgent,
  onAlert,
  onConfirm,
  onPrompt,
  onStatusMessage,
  onBusyChange,
}: GlobalChatTabProps) {
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>([]);
  const [mode, setMode] = useState<GlobalChatMode>('parallel');
  const [maxRounds, setMaxRounds] = useState<number>(settings.defaultMaxRounds || 2);
  const [orchestratorProvider, setOrchestratorProvider] = useState<string>('');
  const [allowPaid, setAllowPaid] = useState<boolean>(!settings.freeModeOnly);
  const [memoryScopes, setMemoryScopes] = useState<MemoryScope[]>([
    'global',
    'project',
    'agent',
  ]);
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>([]);
  const [uploadedAttachments, setUploadedAttachments] = useState<
    UploadedAttachment[]
  >([]);
  const [instruction, setInstruction] = useState('');
  const [uploading, setUploading] = useState(false);

  // Live run state
  const [running, setRunning] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string>('');
  const [livePlan, setLivePlan] = useState<string>('');
  const [currentRoundNum, setCurrentRoundNum] = useState<number>(1);
  const [liveExecutions, setLiveExecutions] = useState<
    Record<string, GlobalAgentExecution>
  >({});
  const [liveSynthesis, setLiveSynthesis] = useState<string>('');
  const [liveContradictions, setLiveContradictions] = useState<string[]>([]);
  const [liveNotes, setLiveNotes] = useState<GlobalLiveNote[]>([]);
  const [liveNoteDraft, setLiveNoteDraft] = useState('');
  const [selectedHistoryRunId, setSelectedHistoryRunId] = useState<string>('');
  const [showDocsDrawer, setShowDocsDrawer] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const enabledAgents = useMemo(
    () => agents.filter((a) => a.enabled),
    [agents]
  );

  // Sync default active session
  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      const first = sessions[0];
      setActiveSessionId(first.id);
      setMode(first.mode || 'parallel');
      setMaxRounds(first.maxRounds || 2);
      if (first.selectedAgentIds.length > 0) {
        setSelectedAgentIds(first.selectedAgentIds);
      }
    }
  }, [sessions, activeSessionId]);

  // Default selected agents when none chosen yet
  useEffect(() => {
    if (selectedAgentIds.length === 0 && enabledAgents.length > 0) {
      setSelectedAgentIds(enabledAgents.map((a) => a.id));
    }
  }, [enabledAgents, selectedAgentIds.length]);

  useEffect(() => {
    if (
      availableProviders.length > 0 &&
      !availableProviders.includes(orchestratorProvider)
    ) {
      setOrchestratorProvider(availableProviders[0]);
    }
  }, [availableProviders, orchestratorProvider]);

  useEffect(() => {
    setAllowPaid(!settings.freeModeOnly);
  }, [settings.freeModeOnly]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const displayedHistoryRun: GlobalChatRun | null = useMemo(() => {
    if (!activeSession || activeSession.runs.length === 0) return null;
    if (selectedHistoryRunId) {
      const found = activeSession.runs.find((r) => r.id === selectedHistoryRunId);
      if (found) return found;
    }
    return activeSession.runs[0];
  }, [activeSession, selectedHistoryRunId]);

  const handleSelectSession = (session: GlobalSession) => {
    if (running) return;
    setActiveSessionId(session.id);
    setMode(session.mode);
    setMaxRounds(session.maxRounds);
    if (session.selectedAgentIds.length > 0) {
      setSelectedAgentIds(session.selectedAgentIds);
    }
    setSelectedHistoryRunId(session.runs[0]?.id || '');
    setLivePlan('');
    setLiveExecutions({});
    setLiveSynthesis('');
    setLiveContradictions([]);
    setLiveNotes([]);
  };

  const handleCreateSession = async () => {
    const title = await onPrompt(
      'Nueva sesión de Chat Global',
      'Nombre de la sala operativa multiagente:',
      `Operación ${sessions.length + 1}`
    );
    if (!title || !title.trim()) return;
    try {
      const res = await apiFetch('/api/global-sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          projectPath: activeProjectPath,
          mode,
          maxRounds,
          freeModeOnly: !allowPaid,
          selectedAgentIds,
        }),
      });
      const data = await readJsonResponse<{ session: GlobalSession }>(
        res,
        'No se pudo crear la sesión global.'
      );
      await onRefreshSessions();
      setActiveSessionId(data.session.id);
      setSelectedHistoryRunId('');
      setLiveExecutions({});
      setLiveSynthesis('');
      setLivePlan('');
    } catch (err: unknown) {
      await onAlert('Chat Global', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteSession = async () => {
    if (!activeSession || sessions.length <= 1) {
      await onAlert(
        'Chat Global',
        'Debe quedar al menos una sesión global activa.'
      );
      return;
    }
    const ok = await onConfirm(
      'Eliminar sesión global',
      `¿Eliminar la sesión "${activeSession.title}" y sus ejecuciones?`,
      'danger'
    );
    if (!ok) return;
    try {
      const res = await apiFetch(
        `/api/global-sessions/${encodeURIComponent(activeSession.id)}`,
        { method: 'DELETE' }
      );
      await readJsonResponse(res, 'Error eliminando sesión.');
      await onRefreshSessions();
    } catch (err: unknown) {
      await onAlert('Chat Global', err instanceof Error ? err.message : String(err));
    }
  };

  const toggleAgentSelection = (id: string) => {
    setSelectedAgentIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleMemoryScope = (scope: MemoryScope) => {
    setMemoryScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setUploading(true);
    try {
      const formData = new FormData();
      for (const file of files.slice(0, 10)) {
        formData.append('files', file);
      }
      const res = await apiFetch('/api/files/analyze', {
        method: 'POST',
        body: formData,
      });
      const data = await readJsonResponse<{ files?: UploadedAttachment[] }>(
        res,
        'Error analizando archivos.'
      );
      setUploadedAttachments((prev) => [...prev, ...(data.files || [])]);
      onStatusMessage(
        `${data.files?.length || 0} archivo(s) listos para Chat Global`
      );
    } catch (err: unknown) {
      await onAlert('Archivos', err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRunGlobalChat = async () => {
    const cleanInstruction = instruction.trim();
    if (!cleanInstruction) {
      await onAlert(
        'Chat Global',
        'Escribe la instrucción principal para distribuir entre los agentes.'
      );
      return;
    }
    if (selectedAgentIds.length === 0) {
      await onAlert(
        'Chat Global',
        'Selecciona al menos un agente para ejecutar en paralelo.'
      );
      return;
    }
    if (availableProviders.length === 0) {
      await onAlert(
        'Chat Global',
        'No hay proveedores de IA configurados y activos. Configura al menos uno en Proveedores.'
      );
      return;
    }

    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    onBusyChange(true);
    setLivePlan('');
    setLiveSynthesis('');
    setLiveContradictions([]);
    setLiveNotes([]);
    setCurrentRoundNum(1);
    setActiveRunId('');
    onStatusMessage(
      `Coordinando ${selectedAgentIds.length} agentes en paralelo...`
    );

    // Pre-seed cards immediately so user sees connecting state
    const initialMap: Record<string, GlobalAgentExecution> = {};
    for (const id of selectedAgentIds) {
      const ag = agents.find((a) => a.id === id);
      if (!ag) continue;
      initialMap[id] = {
        agentId: ag.id,
        agentName: ag.name,
        role: ag.role,
        specialty: ag.specialty,
        providerName: ag.providerName || availableProviders[0] || '',
        modelId: ag.modelId || '',
        status: 'connecting',
        task: 'Esperando distribución del orquestador...',
        round: 1,
        progress: 5,
        output: '',
      };
    }
    setLiveExecutions(initialMap);

    try {
      const sessionId = activeSession?.id || sessions[0]?.id || 'global-default';
      const res = await apiFetch('/api/global-chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          sessionId,
          instruction: cleanInstruction,
          agentIds: selectedAgentIds,
          mode,
          maxRounds: mode === 'parallel' ? 1 : maxRounds,
          orchestratorProvider: orchestratorProvider || availableProviders[0],
          allowPaid,
          attachmentIds: uploadedAttachments.map((a) => a.id),
          documentIds: selectedDocumentIds,
          projectPath: activeProjectPath,
          memoryScopes,
          providerConfigs: getSavedProvidersForSync(),
        }),
      });

      if (!res.ok) {
        await readJsonResponse(res, 'No se pudo iniciar la ejecución global.');
      }
      const reader = res.body?.getReader();
      if (!reader) throw new Error('Stream de Chat Global no disponible.');
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split(/\r?\n\r?\n/);
        buffer = chunks.pop() ?? '';

        for (const rawBlock of chunks) {
          for (const rawLine of rawBlock.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const jsonText = line.slice(5).trim();
            if (!jsonText || jsonText === '[DONE]') continue;

            let ev: Record<string, unknown>;
            try {
              ev = JSON.parse(jsonText);
            } catch {
              continue;
            }

            if (ev.event === 'run_started') {
              const runObj = ev.run as GlobalChatRun | undefined;
              setActiveRunId(String(runObj?.id || ev.runId || ''));
            } else if (ev.event === 'round_start') {
              setCurrentRoundNum(Number(ev.roundNumber ?? ev.round ?? 1));
            } else if (ev.event === 'orchestrator_plan') {
              setLivePlan(String(ev.plan || ''));
              const tasksMap =
                ev.tasks && typeof ev.tasks === 'object'
                  ? (ev.tasks as Record<string, string>)
                  : null;
              const assignments = Array.isArray(ev.assignments)
                ? (ev.assignments as Array<{
                    agentId: string;
                    task: string;
                    dependsOnAgentIds?: string[];
                  }>)
                : [];
              if (tasksMap || assignments.length > 0) {
                setLiveExecutions((prev) => {
                  const next = { ...prev };
                  if (tasksMap) {
                    for (const [aid, taskText] of Object.entries(tasksMap)) {
                      if (next[aid] && typeof taskText === 'string') {
                        next[aid] = { ...next[aid], task: taskText };
                      }
                    }
                  }
                  for (const item of assignments) {
                    if (next[item.agentId]) {
                      next[item.agentId] = {
                        ...next[item.agentId],
                        task: item.task,
                        dependsOnAgentIds: item.dependsOnAgentIds,
                      };
                    }
                  }
                  return next;
                });
              }
            } else if (ev.event === 'agent_status') {
              const ex = ev.execution as GlobalAgentExecution | undefined;
              const flatAgentId = String(ex?.agentId || ev.agentId || '');
              if (flatAgentId) {
                setLiveExecutions((prev) => {
                  const cur = prev[flatAgentId];
                  const merged: GlobalAgentExecution = {
                    agentId: flatAgentId,
                    agentName: ex?.agentName || cur?.agentName || flatAgentId,
                    role: ex?.role || cur?.role || 'custom',
                    specialty: ex?.specialty || cur?.specialty || '',
                    providerName:
                      ex?.providerName ||
                      String(ev.providerName || cur?.providerName || ''),
                    modelId: ex?.modelId || String(ev.modelId || cur?.modelId || ''),
                    status: (ex?.status || ev.status || cur?.status || 'working') as GlobalAgentExecution['status'],
                    task: ex?.task || String(ev.task || cur?.task || ''),
                    round: Number(ex?.round || ev.roundNumber || cur?.round || 1),
                    progress: Number(ex?.progress ?? ev.progress ?? cur?.progress ?? 25),
                    output: ex?.output || cur?.output || '',
                    error: ex?.error || (typeof ev.error === 'string' ? ev.error : cur?.error),
                    dependsOnAgentIds: ex?.dependsOnAgentIds || cur?.dependsOnAgentIds,
                  };
                  return { ...prev, [flatAgentId]: merged };
                });
              }
            } else if (ev.event === 'agent_delta') {
              const agentId = String(ev.agentId || '');
              const delta = String(ev.delta || '');
              if (agentId) {
                setLiveExecutions((prev) => {
                  const cur = prev[agentId];
                  if (!cur) return prev;
                  return {
                    ...prev,
                    [agentId]: {
                      ...cur,
                      status: 'working',
                      progress: Math.min(95, Math.max(cur.progress, cur.progress + 2)),
                      output: `${cur.output}${delta}`,
                    },
                  };
                });
              }
            } else if (ev.event === 'agent_done') {
              const ex = ev.execution as GlobalAgentExecution | undefined;
              if (ex?.agentId) {
                setLiveExecutions((prev) => ({
                  ...prev,
                  [ex.agentId]: ex,
                }));
              }
            } else if (ev.event === 'live_note') {
              const note = ev.note as GlobalLiveNote | undefined;
              if (note) {
                setLiveNotes((prev) => [...prev, note]);
              }
            } else if (ev.event === 'synthesis_start') {
              setLiveSynthesis('');
              onStatusMessage('Orquestador consolidando resultados...');
            } else if (ev.event === 'synthesis_delta') {
              const delta = String(ev.delta || '');
              setLiveSynthesis((prev) => `${prev}${delta}`);
            } else if (ev.event === 'run_done') {
              const run = ev.run as GlobalChatRun | undefined;
              if (run) {
                setLiveSynthesis(run.finalSynthesis || '');
                const lastRound = run.rounds[run.rounds.length - 1];
                if (lastRound?.contradictions) {
                  setLiveContradictions(lastRound.contradictions);
                }
                setSelectedHistoryRunId(run.id);
              }
              onStatusMessage('Ejecución multiagente completada');
            } else if (ev.event === 'error') {
              throw new Error(String(ev.error || 'Error en Chat Global'));
            }
          }
        }
      }

      await onRefreshSessions();
      await onRefreshTasks();
    } catch (err: unknown) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        onStatusMessage('Ejecución global detenida');
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        onStatusMessage('Error en Chat Global');
        await onAlert('Chat Global - Error', msg);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setRunning(false);
      onBusyChange(false);
      onRefreshTasks().catch(() => {});
    }
  };

  const handleCancelAll = async () => {
    if (activeRunId) {
      try {
        await apiFetch('/api/global-chat/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ runId: activeRunId }),
        });
      } catch {
        // ignore
      }
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setRunning(false);
    onBusyChange(false);
    onStatusMessage('Ejecución multiagente cancelada');
  };

  const handleCancelAgent = async (agentId: string) => {
    if (!activeRunId) return;
    try {
      await apiFetch('/api/global-chat/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: activeRunId, agentId }),
      });
    } catch {
      // ignore
    }
  };

  const handleSendLiveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRunId || !liveNoteDraft.trim()) return;
    const text = liveNoteDraft.trim();
    setLiveNoteDraft('');
    try {
      await apiFetch('/api/global-chat/live-note', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: activeRunId, content: text }),
      });
    } catch (err: unknown) {
      await onAlert(
        'Nota en vivo',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  // Decide which executions/synthesis to render: live run OR selected historical run
  const executionCards: GlobalAgentExecution[] = useMemo(() => {
    const liveList = Object.values(liveExecutions);
    if (running || liveList.length > 0) {
      return liveList;
    }
    if (displayedHistoryRun && displayedHistoryRun.rounds.length > 0) {
      return displayedHistoryRun.rounds[displayedHistoryRun.rounds.length - 1]
        .executions;
    }
    return [];
  }, [liveExecutions, running, displayedHistoryRun]);

  const displayedSynthesis =
    liveSynthesis || displayedHistoryRun?.finalSynthesis || '';
  const displayedPlan =
    livePlan ||
    displayedHistoryRun?.rounds[displayedHistoryRun.rounds.length - 1]
      ?.orchestratorPlan ||
    '';

  const handleSaveSynthesisToMemory = async () => {
    if (!displayedSynthesis.trim()) return;
    const title = await onPrompt(
      'Guardar en Memoria Compartida',
      'Título para este resumen:',
      `Síntesis: ${(instruction || displayedHistoryRun?.instruction || 'Chat Global').slice(0, 50)}`
    );
    if (!title || !title.trim()) return;
    try {
      const res = await apiFetch('/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: activeProjectPath ? 'project' : 'global',
          scopeId: activeProjectPath || 'global',
          title: title.trim(),
          content: displayedSynthesis.slice(0, 8000),
          tags: ['chat-global', 'sintesis'],
          pinned: false,
        }),
      });
      await readJsonResponse(res, 'No se pudo guardar en memoria.');
      onStatusMessage('Síntesis guardada en memoria compartida');
    } catch (err: unknown) {
      await onAlert('Memoria', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="surface-canvas flex h-full min-h-0 flex-col">
      {/* Top Bar: Session & Coordination Controls */}
      <div className="surface-panel flex flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Network size={16} className="text-sky-400" />
          <select
            value={activeSession?.id || ''}
            disabled={running}
            onChange={(e) => {
              const found = sessions.find((s) => s.id === e.target.value);
              if (found) handleSelectSession(found);
            }}
            aria-label="Sesión global"
            className="field-input py-1 text-[12.5px]"
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} ({s.runs.length} ejecuciones)
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={running}
            onClick={handleCreateSession}
            className="btn-base py-1 text-[12px] text-sky-300"
          >
            <Plus size={13} />
            Nueva sesión
          </button>
          <button
            type="button"
            disabled={running || sessions.length <= 1}
            onClick={handleDeleteSession}
            title="Eliminar sesión global"
            className="btn-base btn-danger py-1 text-[12px]"
          >
            <Trash2 size={12} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <select
            value={mode}
            disabled={running}
            onChange={(e) => setMode(e.target.value as GlobalChatMode)}
            aria-label="Modo de coordinación"
            className="field-input py-1 text-[12px]"
          >
            <option value="parallel">Paralelo puro (1 ronda)</option>
            <option value="rounds">Debate / Rondas iterativas</option>
            <option value="review">Revisión cruzada entre IAs</option>
          </select>

          {mode !== 'parallel' && (
            <select
              value={maxRounds}
              disabled={running}
              onChange={(e) => setMaxRounds(Number(e.target.value))}
              aria-label="Número máximo de rondas"
              className="field-input tabular-nums py-1 text-[12px]"
            >
              <option value={2}>2 rondas</option>
              <option value={3}>3 rondas</option>
              <option value={4}>4 rondas</option>
              <option value={5}>5 rondas</option>
            </select>
          )}

          <select
            value={orchestratorProvider}
            disabled={running}
            onChange={(e) => setOrchestratorProvider(e.target.value)}
            aria-label="Proveedor orquestador"
            className="field-input py-1 text-[12px]"
            title="Proveedor que planifica y sintetiza"
          >
            {availableProviders.length === 0 ? (
              <option value="">Sin orquestador</option>
            ) : (
              availableProviders.map((p) => (
                <option key={p} value={p}>
                  Orquestador: {p}
                </option>
              ))
            )}
          </select>

          <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1 text-[11.5px] text-slate-300">
            <input
              type="checkbox"
              checked={!allowPaid}
              disabled={running}
              onChange={(e) => setAllowPaid(!e.target.checked)}
              className="h-3.5 w-3.5 accent-emerald-400"
            />
            Solo gratis
          </label>

          <button
            type="button"
            onClick={onOpenMemoryManager}
            className="btn-base py-1 text-[12px] text-sky-300"
          >
            <Brain size={13} />
            Memoria
          </button>
        </div>
      </div>

      {/* Main Scrollable Operations Workspace */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <div className="mx-auto max-w-[1550px] space-y-4">
          {/* A. Instruction Center + Agent Selector */}
          <section className="surface-panel rounded-xl border p-4">
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.35fr_1fr]">
              {/* Left: Instruction Composer */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles size={14} className="text-sky-400" />
                    <span className="text-[13px] font-semibold text-slate-100">
                      Centro de instrucciones
                    </span>
                    <span className="text-[11.5px] text-slate-400">
                      · Proyecto: {activeProjectPath ? activeProjectPath.split('/').pop() : 'Ninguno'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                    <span className="text-slate-500">Memoria:</span>
                    {(['global', 'project', 'agent'] as MemoryScope[]).map(
                      (sc) => {
                        const active = memoryScopes.includes(sc);
                        return (
                          <button
                            key={sc}
                            type="button"
                            disabled={running}
                            onClick={() => toggleMemoryScope(sc)}
                            className={`rounded border px-2 py-0.5 transition-colors ${
                              active
                                ? 'border-sky-500/40 bg-sky-500/15 text-sky-200'
                                : 'border-slate-700/70 bg-slate-900 text-slate-500'
                            }`}
                          >
                            {sc === 'global'
                              ? 'Global'
                              : sc === 'project'
                                ? 'Proyecto'
                                : 'Agentes'}
                          </button>
                        );
                      }
                    )}
                  </div>
                </div>

                <textarea
                  rows={3}
                  disabled={running}
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.ctrlKey && e.key === 'Enter') {
                      e.preventDefault();
                      handleRunGlobalChat();
                    }
                  }}
                  placeholder="Describe el objetivo, proyecto, código o análisis que quieres que todos los agentes seleccionados resuelvan simultáneamente (Ctrl+Enter para ejecutar)..."
                  className="field-input w-full resize-none bg-[#070a11] p-3 text-[13.5px] leading-relaxed"
                />

                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) handleUploadFiles(e.target.files);
                  }}
                />

                {(uploadedAttachments.length > 0 ||
                  selectedDocumentIds.length > 0) && (
                  <div className="flex flex-wrap gap-1.5 text-[11.5px]">
                    {uploadedAttachments.map((att) => (
                      <span
                        key={att.id}
                        className="inline-flex items-center gap-1.5 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-sky-200"
                      >
                        <FileText size={11} />
                        {att.filename}
                        <button
                          type="button"
                          onClick={() =>
                            setUploadedAttachments((prev) =>
                              prev.filter((a) => a.id !== att.id)
                            )
                          }
                          className="text-slate-400 hover:text-rose-300"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    {selectedDocumentIds.map((docId) => {
                      const found = documents.find((d) => d.id === docId);
                      return (
                        <span
                          key={docId}
                          className="inline-flex items-center gap-1.5 rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-indigo-200"
                        >
                          <FileText size={11} />
                          {found?.filename || docId}
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedDocumentIds((prev) =>
                                prev.filter((id) => id !== docId)
                              )
                            }
                            className="text-slate-400 hover:text-rose-300"
                          >
                            ×
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}

                {showDocsDrawer && documents.length > 0 && (
                  <div className="max-h-32 space-y-1 overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2.5 text-[12px]">
                    <div className="text-[11px] font-semibold text-slate-400">
                      Biblioteca de documentos guardados ({documents.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {documents.slice(0, 20).map((doc) => {
                        const checked = selectedDocumentIds.includes(doc.id);
                        return (
                          <button
                            key={doc.id}
                            type="button"
                            onClick={() =>
                              setSelectedDocumentIds((prev) =>
                                checked
                                  ? prev.filter((id) => id !== doc.id)
                                  : [...prev, doc.id]
                              )
                            }
                            className={`rounded border px-2 py-1 text-[11.5px] ${
                              checked
                                ? 'border-indigo-400/60 bg-indigo-500/20 text-indigo-100'
                                : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            {doc.filename}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={running || uploading}
                      onClick={() => fileInputRef.current?.click()}
                      className="btn-base py-1.5 text-[12px]"
                    >
                      <Paperclip size={13} />
                      {uploading ? 'Analizando...' : 'Subir archivos'}
                    </button>
                    {documents.length > 0 && (
                      <button
                        type="button"
                        disabled={running}
                        onClick={() => setShowDocsDrawer((v) => !v)}
                        className="btn-base py-1.5 text-[12px]"
                      >
                        <FileText size={13} />
                        Biblioteca ({documents.length})
                      </button>
                    )}
                    {activeSession && activeSession.runs.length > 0 && !running && (
                      <select
                        value={displayedHistoryRun?.id || ''}
                        onChange={(e) => {
                          setSelectedHistoryRunId(e.target.value);
                          setLiveExecutions({});
                          setLiveSynthesis('');
                          setLivePlan('');
                        }}
                        aria-label="Ver ejecución anterior"
                        className="field-input max-w-[260px] py-1.5 text-[12px]"
                      >
                        {activeSession.runs.map((r) => (
                          <option key={r.id} value={r.id}>
                            Historial: {r.instruction.slice(0, 38)} ({r.status})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {running && (
                      <button
                        type="button"
                        onClick={handleCancelAll}
                        className="btn-base btn-danger py-1.5 text-[12.5px]"
                      >
                        <Square size={12} />
                        Cancelar todo
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={running || selectedAgentIds.length === 0}
                      onClick={handleRunGlobalChat}
                      className="btn-base btn-primary py-1.5 text-[12.5px]"
                    >
                      {running ? (
                        <>
                          <Loader2 size={13} className="animate-spin" />
                          Ronda {currentRoundNum} en curso...
                        </>
                      ) : (
                        <>
                          <Play size={13} />
                          Ejecutar ({selectedAgentIds.length} agentes)
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* Right: Unlimited N-Agent Selector */}
              <div className="flex flex-col justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-200">
                    <Bot size={14} className="text-indigo-400" />
                    <span>
                      Agentes participantes ({selectedAgentIds.length}/
                      {enabledAgents.length})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      disabled={running}
                      onClick={() =>
                        setSelectedAgentIds(enabledAgents.map((a) => a.id))
                      }
                      className="text-sky-400 hover:text-sky-300"
                    >
                      Todos
                    </button>
                    <span className="text-slate-600">·</span>
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => setSelectedAgentIds([])}
                      className="text-slate-400 hover:text-slate-200"
                    >
                      Ninguno
                    </button>
                  </div>
                </div>

                <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                  {enabledAgents.map((ag) => {
                    const checked = selectedAgentIds.includes(ag.id);
                    return (
                      <button
                        key={ag.id}
                        type="button"
                        disabled={running}
                        onClick={() => toggleAgentSelection(ag.id)}
                        className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left transition-colors ${
                          checked
                            ? 'border-sky-500/45 bg-indigo-500/15 text-slate-100'
                            : 'border-slate-800 bg-[var(--bg-surface)] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: ag.color || '#38bdf8' }}
                            />
                            <span className="truncate text-[12px] font-semibold">
                              {ag.name}
                            </span>
                          </div>
                          <div className="truncate font-mono text-[10.5px] text-slate-400">
                            {ag.providerName || availableProviders[0] || 'Auto'}
                            {ag.modelId ? ` · ${ag.modelId}` : ''}
                          </div>
                        </div>
                        {checked && (
                          <CheckCircle2
                            size={13}
                            className="shrink-0 text-sky-400"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                  <span>Sin límite de agentes simultáneos</span>
                  <span>
                    Concurrencia: máx {settings.defaultMaxConcurrentAgents} a la vez
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* Orchestrator Plan + Live Intervention Bar */}
          {(displayedPlan || running || liveNotes.length > 0) && (
            <section className="surface-panel rounded-xl border p-4">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr]">
                <div>
                  <div className="mb-1.5 flex items-center gap-2 text-[12px] font-semibold text-sky-300">
                    <Layers size={13} />
                    Plan del Orquestador
                  </div>
                  <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-slate-300">
                    {displayedPlan ||
                      'Analizando instrucción y asignando subtareas a cada agente...'}
                  </p>
                </div>

                <div className="flex flex-col justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-slate-200">
                    <MessageSquarePlus size={13} className="text-emerald-400" />
                    Intervención en tiempo real
                  </div>
                  {liveNotes.length > 0 && (
                    <div className="mb-2 max-h-20 space-y-1 overflow-y-auto text-[11.5px]">
                      {liveNotes.map((n) => (
                        <div key={n.id} className="text-slate-300">
                          <span className="font-semibold text-sky-400">Tú:</span>{' '}
                          {n.content}
                        </div>
                      ))}
                    </div>
                  )}
                  <form onSubmit={handleSendLiveNote} className="flex gap-2">
                    <input
                      type="text"
                      disabled={!running || !activeRunId}
                      value={liveNoteDraft}
                      onChange={(e) => setLiveNoteDraft(e.target.value)}
                      placeholder={
                        running
                          ? 'Añadir indicación para la siguiente ronda o síntesis...'
                          : 'Disponible mientras los agentes están ejecutando'
                      }
                      className="field-input min-w-0 flex-1 py-1 text-[12px]"
                    />
                    <button
                      type="submit"
                      disabled={!running || !activeRunId || !liveNoteDraft.trim()}
                      className="btn-base py-1 text-[12px]"
                    >
                      <Send size={12} />
                    </button>
                  </form>
                </div>
              </div>
            </section>
          )}

          {/* B. Adaptive Multi-Agent Parallel Grid */}
          {executionCards.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[13px] font-semibold text-slate-200">
                  Ejecución simultánea de agentes ({executionCards.length})
                </h3>
                <span className="tabular-nums text-[12px] text-slate-400">
                  Completados:{' '}
                  {executionCards.filter((c) => c.status === 'completed').length}/
                  {executionCards.length}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {executionCards.map((ex) => {
                  const badge =
                    STATUS_BADGE[ex.status] || STATUS_BADGE.available;
                  const agProfile = agents.find((a) => a.id === ex.agentId);
                  const accent = agProfile?.color || '#38bdf8';
                  const isWorking =
                    ex.status === 'working' || ex.status === 'connecting';
                  return (
                    <article
                      key={ex.agentId}
                      className="surface-panel flex max-h-[430px] flex-col rounded-xl border"
                      style={{ borderTopColor: accent, borderTopWidth: '2px' }}
                    >
                      {/* Card Header */}
                      <div className="border-b border-[var(--border-hairline)] p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{ backgroundColor: accent }}
                              />
                              <h4 className="truncate text-[13.5px] font-semibold text-slate-100">
                                {ex.agentName}
                              </h4>
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                              {ex.providerName}
                              {ex.modelId ? ` · ${ex.modelId}` : ''}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <span
                              className={`text-[11px] font-semibold ${badge.colorClass}`}
                            >
                              {badge.label}
                            </span>
                            {running && isWorking && (
                              <button
                                type="button"
                                onClick={() => handleCancelAgent(ex.agentId)}
                                title="Cancelar solo este agente"
                                className="btn-base btn-danger px-1.5 py-0.5 text-[10.5px]"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Progress bar */}
                        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full transition-all duration-300 ${
                              ex.status === 'error'
                                ? 'bg-rose-500'
                                : ex.status === 'cancelled'
                                  ? 'bg-amber-400'
                                  : ex.status === 'completed'
                                    ? 'bg-emerald-400'
                                    : 'bg-sky-400'
                            }`}
                            style={{ width: `${Math.max(4, ex.progress)}%` }}
                          />
                        </div>

                        <p className="mt-2 line-clamp-2 text-[11.5px] text-slate-300">
                          {ex.task}
                        </p>
                      </div>

                      {/* Card Body */}
                      <div className="min-h-[140px] flex-1 overflow-y-auto p-3 text-[12.5px]">
                        {ex.error ? (
                          <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5 text-[12px] text-rose-200">
                            <ShieldAlert size={14} className="mt-0.5 shrink-0" />
                            <span>{ex.error}</span>
                          </div>
                        ) : ex.output ? (
                          <MarkdownView content={ex.output} />
                        ) : (
                          <div className="flex items-center gap-2 text-[12px] text-slate-500">
                            {isWorking && (
                              <Loader2 size={13} className="animate-spin text-sky-400" />
                            )}
                            <span>
                              {isWorking
                                ? 'Generando respuesta independiente...'
                                : 'Sin salida.'}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Card Footer */}
                      <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-3 py-1.5 text-[11px] text-slate-500">
                        <span className="truncate">{ex.specialty}</span>
                        <span className="tabular-nums shrink-0 font-mono">
                          {ex.durationMs
                            ? `${(ex.durationMs / 1000).toFixed(1)}s`
                            : `Ronda ${ex.round}`}
                        </span>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* C. Consolidated Synthesis Dock */}
          {(displayedSynthesis || liveContradictions.length > 0) && (
            <section className="surface-panel rounded-xl border border-sky-500/30 p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
                <div className="flex items-center gap-2">
                  <Sparkles size={16} className="text-sky-400" />
                  <div>
                    <h3 className="text-[14px] font-semibold text-slate-100">
                      Síntesis Central del Orquestador
                    </h3>
                    <p className="text-[11.5px] text-slate-400">
                      Conclusión unificada combinando todas las aportaciones paralelas
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(displayedSynthesis);
                      onStatusMessage('Síntesis copiada al portapapeles');
                    }}
                    className="btn-base py-1.5 text-[12px]"
                  >
                    <ClipboardCopy size={13} />
                    Copiar síntesis
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveSynthesisToMemory}
                    className="btn-base py-1.5 text-[12px] text-sky-300"
                  >
                    <Brain size={13} />
                    Guardar en Memoria
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSendSynthesisToCodingAgent(
                        `Implementa de forma segura en el proyecto los acuerdos de esta síntesis multiagente:\n\n${displayedSynthesis.slice(0, 6000)}`
                      )
                    }
                    className="btn-base btn-primary py-1.5 text-[12px]"
                  >
                    <Wrench size={13} />
                    Enviar al Agente Programador
                  </button>
                </div>
              </div>

              {liveContradictions.length > 0 && (
                <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-[12px] text-amber-200">
                  <div className="mb-1 flex items-center gap-1.5 font-semibold">
                    <AlertTriangle size={13} />
                    Puntos de atención detectados
                  </div>
                  <ul className="list-inside list-disc space-y-0.5">
                    {liveContradictions.map((c, idx) => (
                      <li key={idx}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}

              <MarkdownView content={displayedSynthesis} />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
