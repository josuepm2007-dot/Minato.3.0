export type TabId =
  | 'dashboard'
  | 'global-chat'
  | 'chat'
  | 'agents'
  | 'providers'
  | 'models'
  | 'media'
  | 'documents'
  | 'repos'
  | 'tasks'
  | 'workspace'
  | 'history'
  | 'settings';

export type ProviderType =
  | 'auto'
  | 'openai_compatible'
  | 'gemini'
  | 'anthropic'
  | 'ollama';

export type ProviderAccessTier = 'free_keyless' | 'free' | 'trial' | 'paid';

export type ModelCapability =
  | 'chat'
  | 'reasoning'
  | 'code'
  | 'vision'
  | 'image_generation';

export interface BackupKeyEntry {
  label: string;
  key: string;
  exhausted?: boolean;
}

export interface PublicBackupKey {
  label: string;
  keyPreview: string;
  exhausted: boolean;
}

export interface PublicProvider {
  name: string;
  type: ProviderType;
  url: string;
  model: string;
  hasKey: boolean;
  keyPreview?: string;
  backupKeys?: PublicBackupKey[];
  enabled: boolean;
  priority: number;
  source: 'env' | 'session';
  tier?: 'free' | 'paid';
  accessTier?: ProviderAccessTier;
  capabilities?: ModelCapability[];
}

export interface ProviderPreset {
  type: ProviderType;
  url: string;
  model: string;
  tier: 'free' | 'paid';
  accessTier?: ProviderAccessTier;
  capabilities?: ModelCapability[];
  billingNote: string;
  keyUrl: string;
  keyLabel: string;
}

export interface ModelCatalogEntry {
  id: string;
  providerName: string;
  displayName: string;
  capabilities: ModelCapability[];
  tier: ProviderAccessTier;
  freeModeAllowed: boolean;
  contextWindow?: number;
  source: 'preset' | 'discovered' | 'custom';
  description?: string;
}

export interface Conversation {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
  customInstructions?: string;
}

export type ValidationStatus =
  | 'valid'
  | 'warning'
  | 'spoofed'
  | 'corrupted'
  | 'encrypted'
  | 'unsupported';

export interface UploadedAttachment {
  id: string;
  filename: string;
  size: number;
  sha256: string;
  formatId: string;
  formatName: string;
  category: string;
  categoryName: string;
  mimeType: string;
  detectionMethod: 'signature' | 'extension' | 'content-heuristic' | 'unknown';
  supportedLevel: 'full' | 'metadata' | 'container' | 'header';
  validationStatus: ValidationStatus;
  warnings: string[];
  errors: string[];
  metadata: Record<string, string | number | boolean>;
  extractedPreview: string;
  extractedLength: number;
  hasInlineImage: boolean;
}

export interface StoredDocumentItem extends UploadedAttachment {
  createdAt: string;
  projectPath?: string;
  extractedText: string;
  truncated: boolean;
}

export interface FormatCategoryInfo {
  id: string;
  key: string;
  name: string;
  description: string;
}

export interface FormatDefinitionInfo {
  id: string;
  name: string;
  category: string;
  extensions: string[];
  mime_types: string[];
  signatures: Array<{ offset: number; hex: string }>;
  description: string;
  parser: string;
  text_extraction: boolean;
  metadata_extraction: boolean;
  ai_analysis: boolean;
  encrypted_possible: boolean;
  supported_level: 'full' | 'metadata' | 'container' | 'header';
}

export interface FormatRegistrySnapshot {
  categories: FormatCategoryInfo[];
  formats: FormatDefinitionInfo[];
  stats: {
    totalCategories: number;
    totalFormatSpecs: number;
    totalExtensions: number;
  };
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant';
  content: string;
  provider: string;
  model: string;
  created_at: string;
  attachments?: UploadedAttachment[];
}

export interface WorkspaceProject {
  name: string;
  path: string;
}

export interface WorkspaceFile {
  path: string;
  size: number;
}

export interface OperationLog {
  timestamp: string;
  action: string;
  project: string;
  target: string;
  detail: string;
  status: string;
}

export interface BackupEntry {
  id: string;
  path: string;
  relative_path: string;
  timestamp: string;
  size: number;
  project_path: string;
}

export interface ProposalItem {
  path: string;
  action: 'modify' | 'create';
  reason: string;
  content: string;
  mode: string;
}

export interface PreparedChange {
  path: string;
  action: 'modify' | 'create';
  original_hash: string | null;
  new_content: string;
}

export interface ToolRunResult {
  command: string;
  returncode: number;
  stdout: string;
  stderr: string;
  duration_ms: number;
  ok: boolean;
}

export interface StudioSettings {
  freeModeOnly: boolean;
  defaultMaxRounds: number;
  defaultMaxConcurrentAgents: number;
  defaultAgentTimeoutSec: number;
  maxCallsPerRun: number;
}

export interface SystemStatus {
  availableProviders: string[];
  activeProject: { name: string; path: string } | null;
  freeModeOnly?: boolean;
  settings?: StudioSettings;
  paths: {
    sandboxRoot: string;
    backupsRoot: string;
    storageMode: string;
  };
}

export type AgentRole =
  | 'architect'
  | 'developer'
  | 'designer'
  | 'analyst'
  | 'auditor'
  | 'documenter'
  | 'creative'
  | 'researcher'
  | 'custom';

export type AgentToolId =
  | 'workspace_read'
  | 'diff_propose'
  | 'doc_search'
  | 'image_gen'
  | 'memory_rw'
  | 'code_diagnostics';

export interface AgentProfile {
  id: string;
  name: string;
  role: AgentRole;
  specialty: string;
  providerName: string;
  modelId: string;
  systemInstructions: string;
  allowedTools: AgentToolId[];
  canWriteFiles: boolean;
  color: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export type AgentRunStatus =
  | 'disconnected'
  | 'connecting'
  | 'available'
  | 'working'
  | 'waiting'
  | 'completed'
  | 'error'
  | 'cancelled';

export type GlobalChatMode = 'parallel' | 'rounds' | 'review';

export interface GlobalAgentExecution {
  agentId: string;
  agentName: string;
  role: AgentRole;
  specialty: string;
  providerName: string;
  modelId: string;
  status: AgentRunStatus;
  task: string;
  round: number;
  progress: number;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  output: string;
  error?: string;
  dependsOnAgentIds?: string[];
}

export interface GlobalChatRound {
  roundNumber: number;
  orchestratorPlan: string;
  executions: GlobalAgentExecution[];
  contradictions: string[];
  synthesis: string;
}

export interface GlobalLiveNote {
  id: string;
  role: 'user' | 'orchestrator';
  content: string;
  createdAt: string;
}

export interface GlobalChatRun {
  id: string;
  sessionId: string;
  instruction: string;
  mode: GlobalChatMode;
  maxRounds: number;
  freeModeOnly: boolean;
  orchestratorProvider: string;
  orchestratorModel: string;
  status: 'running' | 'completed' | 'error' | 'cancelled';
  createdAt: string;
  finishedAt?: string;
  rounds: GlobalChatRound[];
  finalSynthesis: string;
  liveNotes: GlobalLiveNote[];
  attachmentIds?: string[];
  memoryScopesUsed?: MemoryScope[];
}

export interface GlobalSession {
  id: string;
  title: string;
  projectPath: string;
  mode: GlobalChatMode;
  maxRounds: number;
  freeModeOnly: boolean;
  selectedAgentIds: string[];
  runs: GlobalChatRun[];
  createdAt: string;
  updatedAt: string;
}

export type MemoryScope =
  | 'global'
  | 'project'
  | 'conversation'
  | 'agent'
  | 'task_history';

export interface MemoryItem {
  id: string;
  scope: MemoryScope;
  scopeId: string;
  title: string;
  content: string;
  tags: string[];
  sourceAgentId?: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export type TaskType =
  | 'global_chat'
  | 'image_gen'
  | 'repo_import'
  | 'doc_analysis'
  | 'agent_task';

export type TaskStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface TaskRecord {
  id: string;
  type: TaskType;
  title: string;
  status: TaskStatus;
  progress: number;
  agentIds: string[];
  dependsOn: string[];
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  error?: string;
  resultSummary?: string;
  meta?: Record<string, string | number | boolean>;
}

export interface MediaAsset {
  id: string;
  prompt: string;
  revisedPrompt?: string;
  providerName: string;
  modelId: string;
  width: number;
  height: number;
  aspectRatio: string;
  mimeType: string;
  filename: string;
  fileUrl: string;
  projectPath?: string;
  savedToWorkspacePath?: string;
  createdAt: string;
}

export interface RepoSource {
  id: string;
  name: string;
  sourceType: 'local' | 'github_https';
  remoteUrl?: string;
  branch?: string;
  localPath: string;
  lastSyncedAt: string;
  fileCount: number;
  summary?: string;
}

