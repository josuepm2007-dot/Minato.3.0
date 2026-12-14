import crypto from 'node:crypto';
import { CodingAgent } from './agent.ts';
import {
  formatAttachmentsForPrompt,
  type UploadAnalyzerStore,
} from './fileAnalyzer.ts';
import type { ProviderRegistry } from './providers.ts';
import type { StudioStore } from './studioStore.ts';
import type {
  AgentProfile,
  AgentRunStatus,
  GlobalAgentExecution,
  GlobalChatMode,
  GlobalChatRound,
  GlobalChatRun,
  GlobalLiveNote,
  MemoryScope,
  TaskRecord,
} from './types.ts';
import type { WorkspaceManager } from './workspace.ts';

export interface GlobalChatRunInput {
  sessionId?: string;
  instruction: string;
  agentIds: string[];
  mode: GlobalChatMode;
  maxRounds: number;
  orchestratorProvider?: string;
  orchestratorModel?: string;
  allowPaid?: boolean;
  attachmentIds?: string[];
  documentIds?: string[];
  projectPath?: string;
  memoryScopes?: MemoryScope[];
}

export type GlobalChatEvent =
  | { event: 'run_started'; run: GlobalChatRun; taskId: string }
  | { event: 'orchestrator_plan'; runId: string; plan: string; tasks: Record<string, string> }
  | { event: 'round_start'; runId: string; roundNumber: number }
  | {
      event: 'agent_status';
      runId: string;
      roundNumber: number;
      agentId: string;
      status: AgentRunStatus;
      progress: number;
      providerName: string;
      modelId: string;
      task?: string;
      error?: string;
    }
  | {
      event: 'agent_delta';
      runId: string;
      roundNumber: number;
      agentId: string;
      delta: string;
    }
  | {
      event: 'agent_done';
      runId: string;
      roundNumber: number;
      execution: GlobalAgentExecution;
    }
  | { event: 'live_note'; runId: string; note: GlobalLiveNote }
  | { event: 'contradictions'; runId: string; roundNumber: number; items: string[] }
  | { event: 'synthesis_start'; runId: string; provider: string; model: string }
  | { event: 'synthesis_delta'; runId: string; delta: string }
  | { event: 'run_done'; run: GlobalChatRun };

interface ActiveRunControl {
  run: GlobalChatRun;
  taskId: string;
  masterAbort: AbortController;
  agentAborts: Map<string, AbortController>;
  callCount: number;
  maxCalls: number;
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  const limit = Math.max(1, concurrency);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

function stripThinkAndExtractJson(raw: string): Record<string, unknown> | null {
  const cleaned = String(raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  if (!cleaned) return null;
  const fenceMatches = cleaned.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/g);
  for (const m of fenceMatches) {
    try {
      return JSON.parse(m[1].trim()) as Record<string, unknown>;
    } catch {
      // continue
    }
  }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

function compactTextForBudget(text: string, maxChars: number): string {
  const clean = String(text || '').trim();
  if (!clean || clean.length <= maxChars) return clean;
  if (maxChars <= 200) return clean.slice(0, Math.max(0, maxChars));
  const headLen = Math.floor(maxChars * 0.68);
  const tailLen = Math.max(80, maxChars - headLen - 64);
  return `${clean.slice(0, headLen)}\n\n... [resumido por límite de tokens] ...\n\n${clean.slice(-tailLen)}`;
}

function isPayloadOrRateLimitError(msg: string): boolean {
  const lower = String(msg || '').toLowerCase();
  return (
    lower.includes('413') ||
    lower.includes('429') ||
    lower.includes('tpm') ||
    lower.includes('tokens per minute') ||
    lower.includes('request too large') ||
    lower.includes('payload too large') ||
    lower.includes('solicitud demasiado extensa') ||
    lower.includes('rate_limit') ||
    lower.includes('context_length')
  );
}

export class GlobalOrchestrator {
  private providers: ProviderRegistry;
  private studioStore: StudioStore;
  private workspace: WorkspaceManager;
  private uploadStore: UploadAnalyzerStore;
  private activeRuns = new Map<string, ActiveRunControl>();

  constructor(
    providers: ProviderRegistry,
    studioStore: StudioStore,
    workspace: WorkspaceManager,
    uploadStore: UploadAnalyzerStore
  ) {
    this.providers = providers;
    this.studioStore = studioStore;
    this.workspace = workspace;
    this.uploadStore = uploadStore;
  }

  getActiveRun(runId: string): GlobalChatRun | undefined {
    return this.activeRuns.get(runId)?.run;
  }

  cancelRun(runId: string, agentId?: string): boolean {
    const ctrl = this.activeRuns.get(runId);
    if (!ctrl) return false;
    if (agentId) {
      const agentCtrl = ctrl.agentAborts.get(agentId);
      if (agentCtrl) {
        agentCtrl.abort();
        return true;
      }
      return false;
    }
    ctrl.masterAbort.abort();
    ctrl.run.status = 'cancelled';
    const task = this.studioStore.getTask(ctrl.taskId);
    if (task && task.status === 'running') {
      this.studioStore.upsertTask({
        ...task,
        status: 'cancelled',
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - Date.parse(task.startedAt),
        error: 'Cancelado por el usuario.',
      });
    }
    return true;
  }

  addLiveNote(runId: string, content: string): GlobalLiveNote | null {
    const ctrl = this.activeRuns.get(runId);
    if (!ctrl) return null;
    const note: GlobalLiveNote = {
      id: `note-${crypto.randomUUID().slice(0, 8)}`,
      role: 'user',
      content: content.trim(),
      createdAt: new Date().toISOString(),
    };
    ctrl.run.liveNotes.push(note);
    return note;
  }

  private resolveOrchestratorTarget(
    preferredProvider: string | undefined,
    preferredModel: string | undefined,
    freeModeOnly: boolean,
    allowPaid: boolean
  ): { provider: string; model: string } {
    const available = this.providers.availableProviders();
    if (available.length === 0) {
      throw new Error(
        'No hay proveedores disponibles para ejecutar el Orquestador de Chat Global.'
      );
    }
    const candidates = preferredProvider ? [preferredProvider, ...available] : available;
    for (const candidate of candidates) {
      if (!available.includes(candidate)) continue;
      const cfg = this.providers.get(candidate);
      if (!cfg) continue;
      const model =
        candidate === preferredProvider && preferredModel?.trim()
          ? preferredModel.trim()
          : cfg.model;
      try {
        this.providers.checkFreeModeCompliance(candidate, model, freeModeOnly, allowPaid);
        return { provider: candidate, model };
      } catch {
        if (candidate === preferredProvider && preferredProvider) {
          throw new Error(
            `El proveedor orquestador "${candidate}" (${model}) no cumple con el Modo Gratis activo.`
          );
        }
      }
    }
    throw new Error(
      'Ningún proveedor activo cumple con el Modo Gratis actual. Configura un proveedor gratuito (Groq, Gemini, OpenRouter :free, Pollinations, Ollama) o desactiva el Modo Gratis.'
    );
  }

  private resolveAgentTarget(
    agent: AgentProfile,
    fallbackProvider: string,
    freeModeOnly: boolean,
    allowPaid: boolean
  ): { ok: true; provider: string; model: string } | { ok: false; status: AgentRunStatus; error: string } {
    const targetProvider = agent.providerName.trim() || fallbackProvider;
    const cfg = this.providers.get(targetProvider);
    if (!cfg) {
      return {
        ok: false,
        status: 'disconnected',
        error: `Proveedor "${targetProvider}" no configurado.`,
      };
    }
    const available = this.providers.availableProviders();
    if (!available.includes(targetProvider)) {
      return {
        ok: false,
        status: 'disconnected',
        error: !cfg.enabled
          ? `Proveedor "${targetProvider}" desactivado.`
          : `Falta API Key activa para "${targetProvider}".`,
      };
    }
    const modelId = agent.modelId.trim() || cfg.model;
    try {
      this.providers.checkFreeModeCompliance(
        targetProvider,
        modelId,
        freeModeOnly,
        allowPaid
      );
      return { ok: true, provider: targetProvider, model: modelId };
    } catch (err: unknown) {
      return {
        ok: false,
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private buildWorkspaceContext(instruction: string, projectPath: string): string {
    const targetRoot = projectPath || this.workspace.getActivePath();
    if (!targetRoot) return '';
    try {
      const entries = this.workspace.listFiles('', targetRoot, 100);
      if (entries.length === 0) return '';
      const codingAgent = new CodingAgent(this.workspace, this.providers);
      const relevant = codingAgent.selectRelevantFiles(instruction, 8);
      return JSON.stringify(
        {
          project: targetRoot,
          tree: entries.map((e) => e.path),
          files: relevant.map((f) => ({
            path: f.path,
            content: f.content.slice(0, 6000),
          })),
        },
        null,
        2
      );
    } catch {
      return '';
    }
  }

  async *runStream(
    input: GlobalChatRunInput,
    externalSignal?: AbortSignal
  ): AsyncGenerator<GlobalChatEvent> {
    const settings = this.studioStore.getSettings();
    const freeModeOnly = settings.freeModeOnly;
    const allowPaid = Boolean(input.allowPaid);
    const sessionId = input.sessionId?.trim() || `gsess-${crypto.randomUUID().slice(0, 8)}`;
    const runId = `grun-${crypto.randomUUID().slice(0, 10)}`;
    const taskId = `task-${crypto.randomUUID().slice(0, 8)}`;

    const selectedAgents = input.agentIds
      .map((id) => this.studioStore.getAgent(id))
      .filter((a): a is AgentProfile => Boolean(a));

    if (selectedAgents.length === 0) {
      throw new Error('No se encontraron agentes válidos para la sesión.');
    }

    const orchestratorTarget = this.resolveOrchestratorTarget(
      input.orchestratorProvider,
      input.orchestratorModel,
      freeModeOnly,
      allowPaid
    );

    const effectiveRounds =
      input.mode === 'parallel'
        ? 1
        : input.mode === 'review'
          ? Math.max(2, Math.min(input.maxRounds || 2, 3))
          : Math.max(1, Math.min(input.maxRounds || settings.defaultMaxRounds, 5));

    const masterAbort = new AbortController();
    if (externalSignal) {
      if (externalSignal.aborted) {
        masterAbort.abort();
      } else {
        externalSignal.addEventListener('abort', () => masterAbort.abort(), {
          once: true,
        });
      }
    }

    const run: GlobalChatRun = {
      id: runId,
      sessionId,
      instruction: input.instruction,
      mode: input.mode,
      maxRounds: effectiveRounds,
      freeModeOnly,
      orchestratorProvider: orchestratorTarget.provider,
      orchestratorModel: orchestratorTarget.model,
      status: 'running',
      createdAt: new Date().toISOString(),
      rounds: [],
      finalSynthesis: '',
      liveNotes: [],
      attachmentIds: input.attachmentIds,
      memoryScopesUsed: input.memoryScopes || ['global', 'project'],
    };

    const ctrl: ActiveRunControl = {
      run,
      taskId,
      masterAbort,
      agentAborts: new Map(),
      callCount: 0,
      maxCalls: settings.maxCallsPerRun,
    };
    this.activeRuns.set(runId, ctrl);

    const taskRecord: TaskRecord = {
      id: taskId,
      type: 'global_chat',
      title: `Chat Global (${selectedAgents.length} agentes): ${input.instruction.slice(0, 60)}`,
      status: 'running',
      progress: 5,
      agentIds: selectedAgents.map((a) => a.id),
      dependsOn: [],
      startedAt: run.createdAt,
      meta: {
        sessionId,
        runId,
        mode: input.mode,
        rounds: effectiveRounds,
      },
    };
    this.studioStore.upsertTask(taskRecord);

    yield { event: 'run_started', run, taskId };

    try {
      // Build shared context
      const projectPath = input.projectPath?.trim() || this.workspace.getActivePath() || '';
      const workspaceContext = this.buildWorkspaceContext(input.instruction, projectPath);
      const uploadedRecords = this.uploadStore.getMany(input.attachmentIds || []);
      const { contextText: uploadsContext } = formatAttachmentsForPrompt(uploadedRecords);
      const docRecords = this.studioStore.getDocumentsByIds(input.documentIds || []);
      const docsContext =
        docRecords.length > 0
          ? docRecords
              .map(
                (d) =>
                  `--- DOCUMENTO ${d.filename} (${d.formatName}) ---\n${d.extractedText.slice(0, 12_000)}`
              )
              .join('\n\n')
          : '';
      const sharedMemory = this.studioStore.buildScopedMemoryContext({
        scopes: input.memoryScopes || ['global', 'project'],
        projectPath,
      });

      const baseContextBlocks: string[] = [];
      if (sharedMemory) baseContextBlocks.push(`MEMORIA COMPARTIDA:\n${sharedMemory}`);
      if (workspaceContext) baseContextBlocks.push(`PROYECTO ACTIVO:\n${workspaceContext}`);
      if (uploadsContext) baseContextBlocks.push(`ARCHIVOS SUBIDOS:\n${uploadsContext}`);
      if (docsContext) baseContextBlocks.push(`DOCUMENTOS:\n${docsContext}`);
      const sharedContextText = compactTextForBudget(
        baseContextBlocks.join('\n\n'),
        15_000
      );

      // Step 1: Orchestrator task assignment plan
      const taskAssignments: Record<string, string> = {};
      const dependencyMap: Record<string, string[]> = {};
      let planSummary = `Coordinando ${selectedAgents.length} agentes en modo ${input.mode.toUpperCase()}.`;

      if (ctrl.callCount < ctrl.maxCalls && !masterAbort.signal.aborted) {
        ctrl.callCount += 1;
        try {
          const agentListDesc = selectedAgents
            .map(
              (a) =>
                `- id: "${a.id}", nombre: "${a.name}", rol: "${a.role}", especialidad: "${a.specialty}"`
            )
            .join('\n');
          const planRes = await this.providers.ask(
            [
              {
                role: 'system',
                content:
                  'Eres MINATO ORQUESTADOR CENTRAL. Tu función es distribuir una instrucción global entre los agentes disponibles para que trabajen en paralelo según su especialidad. ' +
                  'Devuelve SOLO JSON válido con esta estructura: {"plan":"resumen de estrategia","tasks":{"agentId":"subtarea concreta y accionable"},"dependencies":{"agentId":["id_previo_opcional"]}}. ' +
                  'Mantén las dependencias vacías salvo cuando sea estrictamente necesario.',
              },
              {
                role: 'user',
                content: `INSTRUCCIÓN GLOBAL:\n${input.instruction}\n\nAGENTES PARTICIPANTES:\n${agentListDesc}`,
              },
            ],
            orchestratorTarget.provider,
            masterAbort.signal,
            {
              modelOverride: orchestratorTarget.model,
              freeModeOnly,
              allowPaid,
              allowProviderFallback: true,
            }
          );
          const parsedPlan = stripThinkAndExtractJson(planRes.response);
          if (parsedPlan) {
            if (typeof parsedPlan.plan === 'string' && parsedPlan.plan.trim()) {
              planSummary = parsedPlan.plan.trim();
            }
            if (parsedPlan.tasks && typeof parsedPlan.tasks === 'object') {
              for (const [aid, t] of Object.entries(
                parsedPlan.tasks as Record<string, unknown>
              )) {
                if (typeof t === 'string' && t.trim()) {
                  taskAssignments[aid] = t.trim();
                }
              }
            }
            if (
              parsedPlan.dependencies &&
              typeof parsedPlan.dependencies === 'object'
            ) {
              for (const [aid, deps] of Object.entries(
                parsedPlan.dependencies as Record<string, unknown>
              )) {
                if (Array.isArray(deps)) {
                  dependencyMap[aid] = deps.map(String).filter(Boolean);
                }
              }
            }
          }
        } catch {
          // Fallback cleanly to role-specialized assignments without failing the run
        }
      }

      for (const agent of selectedAgents) {
        if (!taskAssignments[agent.id]) {
          taskAssignments[agent.id] = `Desde tu especialidad (${agent.specialty}), aborda: ${input.instruction}`;
        }
      }

      yield {
        event: 'orchestrator_plan',
        runId,
        plan: planSummary,
        tasks: taskAssignments,
      };

      // Step 2: Execute rounds with real parallel streaming via event queue
      let previousRoundExecutions: GlobalAgentExecution[] = [];

      for (let roundNum = 1; roundNum <= effectiveRounds; roundNum++) {
        if (masterAbort.signal.aborted) break;
        yield { event: 'round_start', runId, roundNumber: roundNum };

        const executions = new Map<string, GlobalAgentExecution>();
        const queue: GlobalChatEvent[] = [];
        const queueWaiter: { resolve: (() => void) | null } = { resolve: null };
        const wakeQueue = () => {
          const fn = queueWaiter.resolve;
          if (fn) {
            queueWaiter.resolve = null;
            fn();
          }
        };
        const pushEvent = (ev: GlobalChatEvent) => {
          queue.push(ev);
          wakeQueue();
        };

        const completedPeers = previousRoundExecutions.filter(
          (e) => e.status === 'completed' && e.output.trim()
        );
        const perPeerBudget = Math.max(
          700,
          Math.floor(7500 / Math.max(1, completedPeers.length))
        );
        const peerSummary =
          completedPeers.length > 0
            ? completedPeers
                .map(
                  (e) =>
                    `### ${e.agentName} (${e.role} · ${e.providerName}/${e.modelId}):\n${compactTextForBudget(e.output, perPeerBudget)}`
                )
                .join('\n\n')
            : '';

        const liveNotesText =
          run.liveNotes.length > 0
            ? run.liveNotes
                .map((n) => `- [${n.role.toUpperCase()}]: ${n.content}`)
                .join('\n')
            : '';

        // Prepare initial execution state & partition by dependencies (Wave 1 vs Wave 2 if any)
        const wave1: AgentProfile[] = [];
        const wave2: AgentProfile[] = [];
        const selectedSet = new Set(selectedAgents.map((a) => a.id));

        for (const agent of selectedAgents) {
          const deps =
            roundNum === 1
              ? (dependencyMap[agent.id] || []).filter(
                  (d) => d !== agent.id && selectedSet.has(d)
                )
              : [];
          if (deps.length > 0) {
            wave2.push(agent);
          } else {
            wave1.push(agent);
          }
        }

        const executeAgent = async (agent: AgentProfile) => {
          const target = this.resolveAgentTarget(
            agent,
            orchestratorTarget.provider,
            freeModeOnly,
            allowPaid
          );
          const assignedTask =
            roundNum === 1
              ? taskAssignments[agent.id]
              : input.mode === 'review'
                ? `Revisa críticamente las propuestas de tus compañeros (ronda ${roundNum - 1}), detecta errores/omisiones/contradicciones y entrega tu versión mejorada.`
                : `Ronda de colaboración ${roundNum}: integra los aportes útiles del equipo, resuelve discrepancias y refina tu solución.`;

          if (!target.ok) {
            const failedExec: GlobalAgentExecution = {
              agentId: agent.id,
              agentName: agent.name,
              role: agent.role,
              specialty: agent.specialty,
              providerName: agent.providerName || orchestratorTarget.provider,
              modelId: agent.modelId || '-',
              status: target.status,
              task: assignedTask,
              round: roundNum,
              progress: 0,
              output: '',
              error: target.error,
              dependsOnAgentIds: dependencyMap[agent.id] || [],
            };
            executions.set(agent.id, failedExec);
            pushEvent({
              event: 'agent_status',
              runId,
              roundNumber: roundNum,
              agentId: agent.id,
              status: failedExec.status,
              progress: 0,
              providerName: failedExec.providerName,
              modelId: failedExec.modelId,
              task: assignedTask,
              error: failedExec.error,
            });
            pushEvent({
              event: 'agent_done',
              runId,
              roundNumber: roundNum,
              execution: failedExec,
            });
            return;
          }

          if (ctrl.callCount >= ctrl.maxCalls) {
            const limitExec: GlobalAgentExecution = {
              agentId: agent.id,
              agentName: agent.name,
              role: agent.role,
              specialty: agent.specialty,
              providerName: target.provider,
              modelId: target.model,
              status: 'cancelled',
              task: assignedTask,
              round: roundNum,
              progress: 0,
              output: '',
              error: `Límite máximo de llamadas por ejecución (${ctrl.maxCalls}) alcanzado.`,
            };
            executions.set(agent.id, limitExec);
            pushEvent({
              event: 'agent_done',
              runId,
              roundNumber: roundNum,
              execution: limitExec,
            });
            return;
          }
          ctrl.callCount += 1;

          const agentAbort = new AbortController();
          ctrl.agentAborts.set(agent.id, agentAbort);
          const onMasterAbort = () => agentAbort.abort();
          masterAbort.signal.addEventListener('abort', onMasterAbort, {
            once: true,
          });
          const timeoutTimer = setTimeout(
            () => agentAbort.abort(),
            settings.defaultAgentTimeoutSec * 1000
          );

          const startedAt = new Date().toISOString();
          const startedMs = Date.now();
          const execObj: GlobalAgentExecution = {
            agentId: agent.id,
            agentName: agent.name,
            role: agent.role,
            specialty: agent.specialty,
            providerName: target.provider,
            modelId: target.model,
            status: 'connecting',
            task: assignedTask,
            round: roundNum,
            progress: 10,
            startedAt,
            output: '',
            dependsOnAgentIds: dependencyMap[agent.id] || [],
          };
          executions.set(agent.id, execObj);
          pushEvent({
            event: 'agent_status',
            runId,
            roundNumber: roundNum,
            agentId: agent.id,
            status: 'connecting',
            progress: 10,
            providerName: target.provider,
            modelId: target.model,
            task: assignedTask,
          });

          try {
            const agentMemory = this.studioStore.buildScopedMemoryContext({
              scopes: ['agent'],
              agentId: agent.id,
              maxChars: 2000,
            });

            // Include Wave 1 dependency results if this agent is in Wave 2
            const rawWaveDeps = (dependencyMap[agent.id] || [])
              .map((depId) => executions.get(depId))
              .filter((d): d is GlobalAgentExecution => Boolean(d && d.output.trim()));
            const perDepBudget = Math.max(
              700,
              Math.floor(5500 / Math.max(1, rawWaveDeps.length))
            );
            const waveDeps = rawWaveDeps
              .map(
                (d) =>
                  `--- RESULTADO DE DEPENDENCIA (${d.agentName}) ---\n${compactTextForBudget(d.output, perDepBudget)}`
              )
              .join('\n\n');

            const buildUserPrompt = (compactMode: boolean) => {
              const parts = [
                `INSTRUCCIÓN GLOBAL DEL USUARIO:\n${compactMode ? compactTextForBudget(input.instruction, 1500) : input.instruction}`,
                `TU SUBTAREA ASIGNADA (Ronda ${roundNum}):\n${assignedTask}`,
              ];
              if (sharedContextText) {
                parts.push(
                  compactMode
                    ? compactTextForBudget(sharedContextText, 3000)
                    : sharedContextText
                );
              }
              if (waveDeps) {
                parts.push(compactMode ? compactTextForBudget(waveDeps, 1800) : waveDeps);
              }
              if (peerSummary) {
                parts.push(
                  `RESULTADOS DE OTROS AGENTES DE LA RONDA ANTERIOR:\n${
                    compactMode ? compactTextForBudget(peerSummary, 2200) : peerSummary
                  }`
                );
              }
              if (liveNotesText) {
                parts.push(`INTERVENCIONES EN VIVO DEL USUARIO:\n${liveNotesText}`);
              }
              return parts.join('\n\n');
            };

            const sysPrompt = [
              `Eres el agente "${agent.name}" (rol: ${agent.role}) en MINATO AI STUDIO 3.0.`,
              `Especialidad: ${agent.specialty}.`,
              agent.systemInstructions,
              agentMemory ? `Tu memoria persistente:\n${agentMemory}` : '',
              'Responde en español con claridad técnica, estructura directa y sin relleno innecesario.',
            ]
              .filter(Boolean)
              .join('\n\n');

            execObj.status = 'working';
            execObj.progress = 25;
            pushEvent({
              event: 'agent_status',
              runId,
              roundNumber: roundNum,
              agentId: agent.id,
              status: 'working',
              progress: 25,
              providerName: target.provider,
              modelId: target.model,
            });

            const chunks: string[] = [];
            const runAgentAttempt = async (compactMode: boolean) => {
              for await (const ev of this.providers.askStream(
                [
                  { role: 'system', content: sysPrompt },
                  { role: 'user', content: buildUserPrompt(compactMode) },
                ],
                target.provider,
                agentAbort.signal,
                {
                  modelOverride: target.model,
                  freeModeOnly,
                  allowPaid,
                  allowProviderFallback: true,
                }
              )) {
                if (ev.event === 'start') {
                  execObj.providerName = ev.provider || execObj.providerName;
                  execObj.modelId = ev.model || execObj.modelId;
                } else if (ev.event === 'chunk' && ev.delta) {
                  chunks.push(ev.delta);
                  execObj.output += ev.delta;
                  execObj.providerName = ev.provider || execObj.providerName;
                  execObj.modelId = ev.model || target.model;
                  execObj.progress = Math.min(95, 25 + Math.floor(chunks.length / 2));
                  pushEvent({
                    event: 'agent_delta',
                    runId,
                    roundNumber: roundNum,
                    agentId: agent.id,
                    delta: ev.delta,
                  });
                } else if (ev.event === 'done') {
                  execObj.output = ev.response || execObj.output;
                  execObj.providerName = ev.provider || execObj.providerName;
                  execObj.modelId = ev.model || execObj.modelId;
                }
              }
            };

            try {
              await runAgentAttempt(false);
            } catch (firstErr: unknown) {
              const firstMsg =
                firstErr instanceof Error ? firstErr.message : String(firstErr);
              if (
                chunks.length === 0 &&
                !agentAbort.signal.aborted &&
                isPayloadOrRateLimitError(firstMsg)
              ) {
                await runAgentAttempt(true);
              } else {
                throw firstErr;
              }
            }

            execObj.status = 'completed';
            execObj.progress = 100;
            execObj.finishedAt = new Date().toISOString();
            execObj.durationMs = Date.now() - startedMs;
            pushEvent({
              event: 'agent_status',
              runId,
              roundNumber: roundNum,
              agentId: agent.id,
              status: 'completed',
              progress: 100,
              providerName: execObj.providerName,
              modelId: execObj.modelId,
            });
            pushEvent({
              event: 'agent_done',
              runId,
              roundNumber: roundNum,
              execution: { ...execObj },
            });
          } catch (err: unknown) {
            const isCancelled = agentAbort.signal.aborted;
            const errMsg = err instanceof Error ? err.message : String(err);
            execObj.status = isCancelled ? 'cancelled' : 'error';
            execObj.progress = 100;
            execObj.finishedAt = new Date().toISOString();
            execObj.durationMs = Date.now() - startedMs;
            execObj.error = isCancelled
              ? masterAbort.signal.aborted
                ? 'Ejecución global cancelada.'
                : 'Agente cancelado o tiempo de espera agotado.'
              : errMsg;
            pushEvent({
              event: 'agent_status',
              runId,
              roundNumber: roundNum,
              agentId: agent.id,
              status: execObj.status,
              progress: 100,
              providerName: execObj.providerName,
              modelId: execObj.modelId,
              error: execObj.error,
            });
            pushEvent({
              event: 'agent_done',
              runId,
              roundNumber: roundNum,
              execution: { ...execObj },
            });
          } finally {
            clearTimeout(timeoutTimer);
            masterAbort.signal.removeEventListener('abort', onMasterAbort);
            ctrl.agentAborts.delete(agent.id);
          }
        };

        // Mark wave2 agents initially as 'waiting'
        for (const w2 of wave2) {
          yield {
            event: 'agent_status',
            runId,
            roundNumber: roundNum,
            agentId: w2.id,
            status: 'waiting',
            progress: 5,
            providerName: w2.providerName || orchestratorTarget.provider,
            modelId: w2.modelId || '-',
            task: taskAssignments[w2.id],
          };
        }

        let finished = false;
        const runnerPromise = (async () => {
          try {
            await runWithConcurrency(
              wave1,
              settings.defaultMaxConcurrentAgents,
              executeAgent
            );
            if (wave2.length > 0 && !masterAbort.signal.aborted) {
              await runWithConcurrency(
                wave2,
                settings.defaultMaxConcurrentAgents,
                executeAgent
              );
            }
          } finally {
            finished = true;
            wakeQueue();
          }
        })();

        while (!finished || queue.length > 0) {
          if (queue.length > 0) {
            const nextEv = queue.shift()!;
            yield nextEv;
          } else if (!finished) {
            await new Promise<void>((resolve) => {
              queueWaiter.resolve = resolve;
            });
          }
        }
        await runnerPromise;

        const roundExecutions = selectedAgents
          .map((a) => executions.get(a.id))
          .filter((e): e is GlobalAgentExecution => Boolean(e));

        previousRoundExecutions = roundExecutions;

        const roundRecord: GlobalChatRound = {
          roundNumber: roundNum,
          orchestratorPlan: roundNum === 1 ? planSummary : `Ronda de colaboración #${roundNum}`,
          executions: roundExecutions,
          contradictions: [],
          synthesis: '',
        };
        run.rounds.push(roundRecord);

        const taskProg = Math.min(85, 20 + Math.round((roundNum / effectiveRounds) * 60));
        this.studioStore.upsertTask({
          ...taskRecord,
          progress: taskProg,
        });
      }

      // Step 3: Final Orchestrator Synthesis & Contradiction Analysis
      const completedOutputs = previousRoundExecutions.filter(
        (e) => e.status === 'completed' && e.output.trim()
      );
      if (!masterAbort.signal.aborted && completedOutputs.length > 0) {
        const buildSynthesisPrompt = (totalReportBudgetChars: number, instructionLimit: number) => {
          const perAgentBudget = Math.max(
            420,
            Math.floor(totalReportBudgetChars / Math.max(1, completedOutputs.length))
          );
          const blocks = previousRoundExecutions.map((e) => {
            if (e.status !== 'completed') {
              return `### ${e.agentName} (${e.role}) — ESTADO: ${e.status.toUpperCase()}\nError/Motivo: ${compactTextForBudget(e.error || 'Sin respuesta', 220)}`;
            }
            return `### ${e.agentName} (${e.role} · ${e.providerName}/${e.modelId})\n${compactTextForBudget(e.output, perAgentBudget)}`;
          });
          const liveNotesSummary =
            run.liveNotes.length > 0
              ? `\n\nNOTAS EN VIVO DEL USUARIO:\n${compactTextForBudget(
                  run.liveNotes.map((n) => `- ${n.content}`).join('\n'),
                  900
                )}`
              : '';
          return `INSTRUCCIÓN ORIGINAL:\n${compactTextForBudget(input.instruction, instructionLimit)}${liveNotesSummary}\n\nRESULTADOS POR AGENTE:\n${blocks.join('\n\n')}`;
        };

        const synthesisSystemPrompt =
          'Eres MINATO ORQUESTADOR CENTRAL en MINATO AI STUDIO 3.0. ' +
          'Sintetiza los resultados reales producidos por todos los agentes participantes. ' +
          'Incluye obligatoriamente: 1) Síntesis ejecutiva unificada y solución final accionable; 2) Contradicciones o riesgos detectados entre agentes (si existen); 3) Qué agentes aportaron o fallaron con transparencia absoluta (no inventes resultados de agentes que fallaron).';

        const synthesisPasses = [
          { reportBudget: 12_000, instructionLimit: 1_800 },
          { reportBudget: 5_200, instructionLimit: 900 },
        ];

        let lastSynthError = '';
        let synthesisSucceeded = false;

        for (let passIdx = 0; passIdx < synthesisPasses.length; passIdx++) {
          if (masterAbort.signal.aborted) break;
          const pass = synthesisPasses[passIdx];
          run.finalSynthesis = '';
          yield {
            event: 'synthesis_start',
            runId,
            provider: orchestratorTarget.provider,
            model: orchestratorTarget.model,
          };

          let streamedChunks = 0;
          try {
            for await (const ev of this.providers.askStream(
              [
                { role: 'system', content: synthesisSystemPrompt },
                {
                  role: 'user',
                  content: buildSynthesisPrompt(pass.reportBudget, pass.instructionLimit),
                },
              ],
              orchestratorTarget.provider,
              masterAbort.signal,
              {
                modelOverride: orchestratorTarget.model,
                freeModeOnly,
                allowPaid,
                allowProviderFallback: true,
              }
            )) {
              if (ev.event === 'start') {
                run.orchestratorProvider = ev.provider || run.orchestratorProvider;
                run.orchestratorModel = ev.model || run.orchestratorModel;
              } else if (ev.event === 'chunk' && ev.delta) {
                streamedChunks += 1;
                run.finalSynthesis += ev.delta;
                run.orchestratorProvider = ev.provider || run.orchestratorProvider;
                run.orchestratorModel = ev.model || run.orchestratorModel;
                yield { event: 'synthesis_delta', runId, delta: ev.delta };
              } else if (ev.event === 'done' && ev.response) {
                run.finalSynthesis = ev.response;
                run.orchestratorProvider = ev.provider || run.orchestratorProvider;
                run.orchestratorModel = ev.model || run.orchestratorModel;
              }
            }
            if (run.finalSynthesis.trim()) {
              synthesisSucceeded = true;
              if (run.rounds.length > 0) {
                run.rounds[run.rounds.length - 1].synthesis = run.finalSynthesis;
              }
              break;
            }
          } catch (synthErr: unknown) {
            lastSynthError =
              synthErr instanceof Error ? synthErr.message : String(synthErr);
            if (
              streamedChunks > 0 ||
              masterAbort.signal.aborted ||
              !isPayloadOrRateLimitError(lastSynthError)
            ) {
              break;
            }
          }
        }

        if (!synthesisSucceeded && !run.finalSynthesis.trim()) {
          run.finalSynthesis = `No se pudo generar la síntesis central automática (${lastSynthError || 'sin respuesta del sintetizador'}). Revisa las respuestas individuales de cada agente.`;
        }
      } else if (masterAbort.signal.aborted) {
        run.finalSynthesis = 'Ejecución cancelada por el usuario.';
      } else {
        run.finalSynthesis =
          'Ningún agente pudo completar la tarea en esta ejecución. Revisa el estado de conexión/API Key o el Modo Gratis en cada tarjeta.';
      }

      run.status = masterAbort.signal.aborted
        ? 'cancelled'
        : completedOutputs.length > 0
          ? 'completed'
          : 'error';
      run.finishedAt = new Date().toISOString();

      this.studioStore.saveGlobalSessionRun(sessionId, run);
      this.studioStore.upsertTask({
        ...taskRecord,
        status:
          run.status === 'cancelled'
            ? 'cancelled'
            : run.status === 'error'
              ? 'failed'
              : 'completed',
        progress: 100,
        finishedAt: run.finishedAt,
        durationMs: Date.now() - Date.parse(run.createdAt),
        resultSummary: run.finalSynthesis.slice(0, 240),
      });

      if (run.status === 'completed' && run.finalSynthesis.trim()) {
        this.studioStore.addMemory({
          scope: 'task_history',
          scopeId: projectPath || 'global',
          title: `Chat Global: ${input.instruction.slice(0, 70)}`,
          content: run.finalSynthesis.slice(0, 1200),
          tags: ['chat-global', input.mode],
          pinned: false,
        });
      }

      yield { event: 'run_done', run };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      run.status = masterAbort.signal.aborted ? 'cancelled' : 'error';
      run.finishedAt = new Date().toISOString();
      run.finalSynthesis = msg;
      this.studioStore.saveGlobalSessionRun(sessionId, run);
      this.studioStore.upsertTask({
        ...taskRecord,
        status: run.status === 'cancelled' ? 'cancelled' : 'failed',
        progress: 100,
        finishedAt: run.finishedAt,
        durationMs: Date.now() - Date.parse(run.createdAt),
        error: msg,
      });
      throw err;
    } finally {
      this.activeRuns.delete(runId);
    }
  }
}
