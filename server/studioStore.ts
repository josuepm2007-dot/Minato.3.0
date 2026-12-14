import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AgentProfile,
  GlobalSession,
  MediaAsset,
  MemoryItem,
  MemoryScope,
  RepoSource,
  StoredDocumentItem,
  StudioSettings,
  TaskRecord,
} from './types.ts';

function resolveStudioDataRoot(): string {
  const envDir = process.env.MINATO_DATA_DIR?.trim();
  const base = envDir
    ? path.resolve(envDir)
    : (() => {
        const home = os.homedir();
        if (home && home !== '/' && fs.existsSync(home)) {
          return path.join(home, '.minato');
        }
        return '/tmp';
      })();
  const studioDir = path.join(base, 'minato-studio-3');
  try {
    fs.mkdirSync(studioDir, { recursive: true });
    return studioDir;
  } catch {
    const fallback = path.join('/tmp', 'minato-studio-3');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

export const STUDIO_DATA_ROOT = resolveStudioDataRoot();
export const MEDIA_ASSETS_DIR = path.join(STUDIO_DATA_ROOT, 'media-assets');

function atomicWriteJson(targetPath: string, data: unknown): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.tmp-${crypto.randomUUID()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, targetPath);
}

function readJsonFile<T>(targetPath: string, fallback: T): T {
  try {
    if (!fs.existsSync(targetPath)) return fallback;
    const raw = fs.readFileSync(targetPath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function createDefaultAgents(): AgentProfile[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'agent-architect',
      name: 'Arquitecto',
      role: 'architect',
      specialty: 'Arquitectura de software, planificación modular y diseño de sistemas',
      providerName: '',
      modelId: '',
      systemInstructions:
        'Actúas como Arquitecto Principal. Diseña estructuras modulares claras, contratos de datos limpios, separación de responsabilidades y evaluación de riesgos técnicos antes de escribir código.',
      allowedTools: ['workspace_read', 'doc_search', 'memory_rw'],
      canWriteFiles: false,
      color: '#6366f1',
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'agent-developer',
      name: 'Programador',
      role: 'developer',
      specialty: 'Implementación de código limpio, refactorización y APIs',
      providerName: '',
      modelId: '',
      systemInstructions:
        'Actúas como Ingeniero Senior Full-Stack. Escribe código completo, tipado, mantenible y sin marcadores temporales, proponiendo cambios precisos listos para producción.',
      allowedTools: ['workspace_read', 'diff_propose', 'code_diagnostics', 'memory_rw'],
      canWriteFiles: false,
      color: '#38bdf8',
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'agent-designer',
      name: 'Diseñador',
      role: 'designer',
      specialty: 'UI/UX, jerarquía visual, accesibilidad y flujos de producto',
      providerName: '',
      modelId: '',
      systemInstructions:
        'Actúas como Diseñador de Producto y UI/UX. Prioriza claridad visual, estados completos, legibilidad, contraste accesible y experiencia intuitiva sin sobrecarga visual.',
      allowedTools: ['workspace_read', 'doc_search', 'image_gen'],
      canWriteFiles: false,
      color: '#a855f7',
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'agent-analyst',
      name: 'Analista',
      role: 'analyst',
      specialty: 'Razonamiento técnico, análisis de datos, requisitos y casos límite',
      providerName: '',
      modelId: '',
      systemInstructions:
        'Actúas como Analista Técnico y de Requisitos. Identifica supuestos ocultos, cuellos de botella, casos límite y métricas de éxito verificables.',
      allowedTools: ['workspace_read', 'doc_search', 'memory_rw'],
      canWriteFiles: false,
      color: '#14b8a6',
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'agent-auditor',
      name: 'Auditor',
      role: 'auditor',
      specialty: 'Seguridad, detección de bugs, revisión crítica y control de calidad',
      providerName: '',
      modelId: '',
      systemInstructions:
        'Actúas como Auditor de Seguridad y QA. Busca vulnerabilidades, fallos lógicos, fugas de datos, contradicciones entre propuestas y regresiones antes de aprobar.',
      allowedTools: ['workspace_read', 'code_diagnostics', 'doc_search'],
      canWriteFiles: false,
      color: '#f43f5e',
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'agent-documenter',
      name: 'Documentador',
      role: 'documenter',
      specialty: 'Documentación técnica, guías operativas y síntesis ejecutiva',
      providerName: '',
      modelId: '',
      systemInstructions:
        'Actúas como Technical Writer. Transforma decisiones técnicas y código en guías claras, estructuradas, precisas y accionables para usuarios y desarrolladores.',
      allowedTools: ['workspace_read', 'doc_search', 'memory_rw'],
      canWriteFiles: false,
      color: '#f59e0b',
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'agent-creative',
      name: 'Creativo',
      role: 'creative',
      specialty: 'Ideación, dirección artística y prompts multimedia',
      providerName: '',
      modelId: '',
      systemInstructions:
        'Actúas como Director Creativo. Aporta enfoques originales, narrativa de marca, conceptos visuales y prompts detallados para generación multimedia.',
      allowedTools: ['image_gen', 'doc_search', 'memory_rw'],
      canWriteFiles: false,
      color: '#ec4899',
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'agent-researcher',
      name: 'Investigador',
      role: 'researcher',
      specialty: 'Síntesis documental, comparativas técnicas y validación de evidencias',
      providerName: '',
      modelId: '',
      systemInstructions:
        'Actúas como Investigador Técnico. Contrasta fuentes disponibles en documentos y repositorios, resume hallazgos clave y señala explícitamente qué datos faltan.',
      allowedTools: ['doc_search', 'workspace_read', 'memory_rw'],
      canWriteFiles: false,
      color: '#8b5cf6',
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

const DEFAULT_SETTINGS: StudioSettings = {
  freeModeOnly: true,
  defaultMaxRounds: 2,
  defaultMaxConcurrentAgents: 8,
  defaultAgentTimeoutSec: 75,
  maxCallsPerRun: 30,
};

export class StudioStore {
  private agentsPath = path.join(STUDIO_DATA_ROOT, 'agents.json');
  private sessionsPath = path.join(STUDIO_DATA_ROOT, 'global-sessions.json');
  private memoryPath = path.join(STUDIO_DATA_ROOT, 'memory.json');
  private tasksPath = path.join(STUDIO_DATA_ROOT, 'tasks.json');
  private mediaPath = path.join(STUDIO_DATA_ROOT, 'media.json');
  private docsPath = path.join(STUDIO_DATA_ROOT, 'documents.json');
  private reposPath = path.join(STUDIO_DATA_ROOT, 'repos.json');
  private settingsPath = path.join(STUDIO_DATA_ROOT, 'settings.json');

  private agents: AgentProfile[];
  private sessions: GlobalSession[];
  private memory: MemoryItem[];
  private tasks: TaskRecord[];
  private media: MediaAsset[];
  private documents: StoredDocumentItem[];
  private repos: RepoSource[];
  private settings: StudioSettings;

  constructor() {
    fs.mkdirSync(MEDIA_ASSETS_DIR, { recursive: true });
    const loadedAgents = readJsonFile<AgentProfile[]>(this.agentsPath, []);
    this.agents = loadedAgents.length > 0 ? loadedAgents : createDefaultAgents();
    if (loadedAgents.length === 0) {
      atomicWriteJson(this.agentsPath, this.agents);
    }

    this.sessions = readJsonFile<GlobalSession[]>(this.sessionsPath, []);
    this.memory = readJsonFile<MemoryItem[]>(this.memoryPath, []);
    this.tasks = readJsonFile<TaskRecord[]>(this.tasksPath, []).map((t) =>
      t.status === 'running' || t.status === 'queued'
        ? {
            ...t,
            status: 'cancelled',
            finishedAt: new Date().toISOString(),
            error: 'Interrumpida al reiniciar el servidor.',
          }
        : t
    );
    this.media = readJsonFile<MediaAsset[]>(this.mediaPath, []);
    this.documents = readJsonFile<StoredDocumentItem[]>(this.docsPath, []);
    this.repos = readJsonFile<RepoSource[]>(this.reposPath, []);
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...readJsonFile<Partial<StudioSettings>>(this.settingsPath, {}),
    };
  }

  // --- Settings ---
  getSettings(): StudioSettings {
    return { ...this.settings };
  }

  updateSettings(patch: Partial<StudioSettings>): StudioSettings {
    this.settings = {
      ...this.settings,
      ...patch,
      defaultMaxRounds: Math.max(
        1,
        Math.min(5, Number(patch.defaultMaxRounds ?? this.settings.defaultMaxRounds))
      ),
      defaultMaxConcurrentAgents: Math.max(
        1,
        Math.min(
          16,
          Number(
            patch.defaultMaxConcurrentAgents ??
              this.settings.defaultMaxConcurrentAgents
          )
        )
      ),
      defaultAgentTimeoutSec: Math.max(
        15,
        Math.min(
          180,
          Number(patch.defaultAgentTimeoutSec ?? this.settings.defaultAgentTimeoutSec)
        )
      ),
      maxCallsPerRun: Math.max(
        2,
        Math.min(100, Number(patch.maxCallsPerRun ?? this.settings.maxCallsPerRun))
      ),
    };
    atomicWriteJson(this.settingsPath, this.settings);
    return this.getSettings();
  }

  // --- Agents ---
  listAgents(): AgentProfile[] {
    return [...this.agents];
  }

  getAgent(id: string): AgentProfile | undefined {
    return this.agents.find((a) => a.id === id);
  }

  upsertAgent(
    input: Omit<AgentProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ): AgentProfile {
    const now = new Date().toISOString();
    const existingIdx = input.id
      ? this.agents.findIndex((a) => a.id === input.id)
      : -1;
    if (existingIdx >= 0) {
      const updated: AgentProfile = {
        ...this.agents[existingIdx],
        ...input,
        id: this.agents[existingIdx].id,
        updatedAt: now,
      };
      this.agents[existingIdx] = updated;
      atomicWriteJson(this.agentsPath, this.agents);
      return updated;
    }
    const created: AgentProfile = {
      ...input,
      id: input.id?.trim() || `agent-${crypto.randomUUID().slice(0, 8)}`,
      createdAt: now,
      updatedAt: now,
    };
    this.agents.push(created);
    atomicWriteJson(this.agentsPath, this.agents);
    return created;
  }

  deleteAgent(id: string): boolean {
    const before = this.agents.length;
    this.agents = this.agents.filter((a) => a.id !== id);
    if (this.agents.length !== before) {
      atomicWriteJson(this.agentsPath, this.agents);
      return true;
    }
    return false;
  }

  // --- Global Sessions ---
  listGlobalSessions(): GlobalSession[] {
    return [...this.sessions].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
  }

  getGlobalSession(id: string): GlobalSession | undefined {
    return this.sessions.find((s) => s.id === id);
  }

  upsertGlobalSession(
    input: Partial<GlobalSession> & { id?: string; title?: string }
  ): GlobalSession {
    const now = new Date().toISOString();
    const existing = input.id
      ? this.sessions.find((s) => s.id === input.id)
      : undefined;
    if (existing) {
      Object.assign(existing, {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.projectPath !== undefined
          ? { projectPath: input.projectPath }
          : {}),
        ...(input.mode !== undefined ? { mode: input.mode } : {}),
        ...(input.maxRounds !== undefined ? { maxRounds: input.maxRounds } : {}),
        ...(input.freeModeOnly !== undefined
          ? { freeModeOnly: input.freeModeOnly }
          : {}),
        ...(input.selectedAgentIds !== undefined
          ? { selectedAgentIds: input.selectedAgentIds }
          : {}),
        ...(input.runs !== undefined ? { runs: input.runs } : {}),
        updatedAt: now,
      });
      atomicWriteJson(this.sessionsPath, this.sessions.slice(0, 40));
      return existing;
    }

    const created: GlobalSession = {
      id: input.id?.trim() || `gsess-${crypto.randomUUID().slice(0, 8)}`,
      title: input.title?.trim() || 'Sesión Global',
      projectPath: input.projectPath || '',
      mode: input.mode || 'rounds',
      maxRounds: input.maxRounds || this.settings.defaultMaxRounds,
      freeModeOnly: input.freeModeOnly ?? this.settings.freeModeOnly,
      selectedAgentIds:
        input.selectedAgentIds && input.selectedAgentIds.length > 0
          ? input.selectedAgentIds
          : this.agents.slice(0, 4).map((a) => a.id),
      runs: input.runs || [],
      createdAt: now,
      updatedAt: now,
    };
    this.sessions.unshift(created);
    this.sessions = this.sessions.slice(0, 40);
    atomicWriteJson(this.sessionsPath, this.sessions);
    return created;
  }

  saveGlobalSessionRun(sessionId: string, run: GlobalSession['runs'][number]): void {
    let sess = this.getGlobalSession(sessionId);
    if (!sess) {
      sess = this.upsertGlobalSession({
        id: sessionId,
        title: run.instruction.slice(0, 48),
        mode: run.mode,
        maxRounds: run.maxRounds,
        freeModeOnly: run.freeModeOnly,
      });
    }
    const idx = sess.runs.findIndex((r) => r.id === run.id);
    if (idx >= 0) {
      sess.runs[idx] = run;
    } else {
      sess.runs.unshift(run);
      sess.runs = sess.runs.slice(0, 20);
    }
    sess.updatedAt = new Date().toISOString();
    atomicWriteJson(this.sessionsPath, this.sessions.slice(0, 40));
  }

  deleteGlobalSession(id: string): boolean {
    const before = this.sessions.length;
    this.sessions = this.sessions.filter((s) => s.id !== id);
    if (this.sessions.length !== before) {
      atomicWriteJson(this.sessionsPath, this.sessions);
      return true;
    }
    return false;
  }

  // --- Shared Scoped Memory ---
  listMemory(filter?: {
    scope?: MemoryScope;
    scopeId?: string;
    q?: string;
  }): MemoryItem[] {
    let list = [...this.memory];
    if (filter?.scope) {
      list = list.filter((m) => m.scope === filter.scope);
    }
    if (filter?.scopeId !== undefined && filter.scopeId !== '') {
      list = list.filter((m) => m.scopeId === filter.scopeId);
    }
    if (filter?.q) {
      const q = filter.q.toLowerCase();
      list = list.filter(
        (m) =>
          m.title.toLowerCase().includes(q) ||
          m.content.toLowerCase().includes(q) ||
          m.tags.some((t) => t.toLowerCase().includes(q))
      );
    }
    return list.sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        b.updatedAt.localeCompare(a.updatedAt)
    );
  }

  buildScopedMemoryContext(options: {
    scopes?: MemoryScope[];
    projectPath?: string;
    conversationId?: string;
    agentId?: string;
    maxChars?: number;
  }): string {
    const allowedScopes = new Set<MemoryScope>(
      options.scopes && options.scopes.length > 0
        ? options.scopes
        : ['global', 'project']
    );
    const matches = this.memory.filter((m) => {
      if (!allowedScopes.has(m.scope)) return false;
      if (m.scope === 'global') return true;
      if (m.scope === 'project') {
        return Boolean(options.projectPath && m.scopeId === options.projectPath);
      }
      if (m.scope === 'conversation') {
        return Boolean(
          options.conversationId && m.scopeId === options.conversationId
        );
      }
      if (m.scope === 'agent') {
        return Boolean(options.agentId && m.scopeId === options.agentId);
      }
      if (m.scope === 'task_history') {
        return !options.projectPath || m.scopeId === options.projectPath || m.scopeId === 'global';
      }
      return false;
    });

    if (matches.length === 0) return '';
    const sorted = matches.sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        b.updatedAt.localeCompare(a.updatedAt)
    );
    const maxChars = options.maxChars ?? 6000;
    const chunks: string[] = [];
    let used = 0;
    for (const item of sorted.slice(0, 15)) {
      const entry = `- [${item.scope.toUpperCase()}] ${item.title}: ${item.content}`;
      if (used + entry.length > maxChars) break;
      chunks.push(entry);
      used += entry.length;
    }
    return chunks.join('\n');
  }

  addMemory(
    input: Omit<MemoryItem, 'id' | 'createdAt' | 'updatedAt'>
  ): MemoryItem {
    const now = new Date().toISOString();
    const item: MemoryItem = {
      ...input,
      id: `mem-${crypto.randomUUID().slice(0, 10)}`,
      createdAt: now,
      updatedAt: now,
    };
    this.memory.unshift(item);
    this.memory = this.memory.slice(0, 300);
    atomicWriteJson(this.memoryPath, this.memory);
    return item;
  }

  updateMemory(
    id: string,
    patch: Partial<Pick<MemoryItem, 'title' | 'content' | 'tags' | 'pinned'>>
  ): MemoryItem | null {
    const idx = this.memory.findIndex((m) => m.id === id);
    if (idx < 0) return null;
    this.memory[idx] = {
      ...this.memory[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    atomicWriteJson(this.memoryPath, this.memory);
    return this.memory[idx];
  }

  deleteMemory(id: string): boolean {
    const before = this.memory.length;
    this.memory = this.memory.filter((m) => m.id !== id);
    if (this.memory.length !== before) {
      atomicWriteJson(this.memoryPath, this.memory);
      return true;
    }
    return false;
  }

  // --- Tasks ---
  listTasks(limit = 100): TaskRecord[] {
    return [...this.tasks]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, limit);
  }

  getTask(id: string): TaskRecord | undefined {
    return this.tasks.find((t) => t.id === id);
  }

  upsertTask(task: TaskRecord): TaskRecord {
    const idx = this.tasks.findIndex((t) => t.id === task.id);
    if (idx >= 0) {
      this.tasks[idx] = task;
    } else {
      this.tasks.unshift(task);
      this.tasks = this.tasks.slice(0, 150);
    }
    atomicWriteJson(this.tasksPath, this.tasks);
    return task;
  }

  // --- Media Assets ---
  listMediaAssets(): MediaAsset[] {
    return [...this.media].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }

  getMediaAsset(id: string): MediaAsset | undefined {
    return this.media.find((m) => m.id === id);
  }

  saveMediaAsset(asset: MediaAsset, buffer: Buffer): MediaAsset {
    const targetFile = path.join(MEDIA_ASSETS_DIR, asset.filename);
    fs.writeFileSync(targetFile, buffer);
    this.media.unshift(asset);
    this.media = this.media.slice(0, 120);
    atomicWriteJson(this.mediaPath, this.media);
    return asset;
  }

  updateMediaAsset(id: string, patch: Partial<MediaAsset>): MediaAsset | null {
    const idx = this.media.findIndex((m) => m.id === id);
    if (idx < 0) return null;
    this.media[idx] = { ...this.media[idx], ...patch };
    atomicWriteJson(this.mediaPath, this.media);
    return this.media[idx];
  }

  deleteMediaAsset(id: string): boolean {
    const asset = this.getMediaAsset(id);
    if (!asset) return false;
    const targetFile = path.join(MEDIA_ASSETS_DIR, path.basename(asset.filename));
    if (fs.existsSync(targetFile)) {
      try {
        fs.unlinkSync(targetFile);
      } catch {
        // ignore unlink errors
      }
    }
    this.media = this.media.filter((m) => m.id !== id);
    atomicWriteJson(this.mediaPath, this.media);
    return true;
  }

  // --- Documents Library ---
  listDocuments(q = ''): StoredDocumentItem[] {
    const clean = q.trim().toLowerCase();
    const list = [...this.documents].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    if (!clean) return list;
    return list.filter(
      (d) =>
        d.filename.toLowerCase().includes(clean) ||
        d.formatName.toLowerCase().includes(clean) ||
        d.categoryName.toLowerCase().includes(clean) ||
        d.extractedText.toLowerCase().includes(clean)
    );
  }

  getDocument(id: string): StoredDocumentItem | undefined {
    return this.documents.find((d) => d.id === id);
  }

  getDocumentsByIds(ids: string[]): StoredDocumentItem[] {
    const map = new Map(this.documents.map((d) => [d.id, d]));
    return ids.map((id) => map.get(id)).filter((d): d is StoredDocumentItem => Boolean(d));
  }

  saveDocument(docItem: StoredDocumentItem): StoredDocumentItem {
    const idx = this.documents.findIndex(
      (d) => d.id === docItem.id || (d.sha256 === docItem.sha256 && d.filename === docItem.filename)
    );
    if (idx >= 0) {
      this.documents[idx] = { ...docItem, id: this.documents[idx].id };
    } else {
      this.documents.unshift(docItem);
      this.documents = this.documents.slice(0, 120);
    }
    atomicWriteJson(this.docsPath, this.documents);
    return docItem;
  }

  deleteDocument(id: string): boolean {
    const before = this.documents.length;
    this.documents = this.documents.filter((d) => d.id !== id);
    if (this.documents.length !== before) {
      atomicWriteJson(this.docsPath, this.documents);
      return true;
    }
    return false;
  }

  // --- Repositories ---
  listRepos(): RepoSource[] {
    return [...this.repos].sort((a, b) =>
      b.lastSyncedAt.localeCompare(a.lastSyncedAt)
    );
  }

  upsertRepo(repo: RepoSource): RepoSource {
    const idx = this.repos.findIndex(
      (r) => r.id === repo.id || r.localPath === repo.localPath
    );
    if (idx >= 0) {
      this.repos[idx] = repo;
    } else {
      this.repos.unshift(repo);
      this.repos = this.repos.slice(0, 40);
    }
    atomicWriteJson(this.reposPath, this.repos);
    return repo;
  }

  deleteRepo(id: string): boolean {
    const before = this.repos.length;
    this.repos = this.repos.filter((r) => r.id !== id);
    if (this.repos.length !== before) {
      atomicWriteJson(this.reposPath, this.repos);
      return true;
    }
    return false;
  }
}
