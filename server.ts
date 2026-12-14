import path from 'node:path';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { createServer as createViteServer } from 'vite';
import { ConversationStore } from './server/conversations.ts';
import { UploadAnalyzerStore } from './server/fileAnalyzer.ts';
import { GlobalOrchestrator } from './server/orchestrator.ts';
import { ProviderRegistry } from './server/providers.ts';
import { createAgentRouter } from './server/routes/agent.ts';
import { createChatAndFilesRouter } from './server/routes/chat.ts';
import { createGlobalChatRouter } from './server/routes/globalChat.ts';
import { createMediaRouter } from './server/routes/media.ts';
import { createProvidersRouter } from './server/routes/providers.ts';
import { createReposRouter } from './server/routes/repos.ts';
import { createStudioRouter } from './server/routes/studio.ts';
import { createWorkspaceRouter } from './server/routes/workspace.ts';
import { StudioStore } from './server/studioStore.ts';
import {
  hashPayload,
  isSameOriginBrowserRequest,
  issueApprovalToken,
  issueSessionToken,
  requireApiSession,
} from './server/security.ts';
import { approvalConfirmSchema, parseWithSchema } from './server/validation.ts';
import { BACKUPS_ROOT, SANDBOX_ROOT, WorkspaceManager } from './server/workspace.ts';

const PORT = Number(process.env.PORT || 3000);
// Keep 0.0.0.0 default so AI Studio / Cloud Run preview proxy can reach port 3000;
// local-only deployments can set HOST=127.0.0.1.
const HOST = process.env.HOST?.trim() || '0.0.0.0';
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', 1);

// Configure Helmet safely for AI Studio preview iframe, Vite dev module scripts, and Firebase Auth popups
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginEmbedderPolicy: false,
    xFrameOptions: false,
  })
);
app.use(express.json({ limit: '5mb' }));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas peticiones. Espera unos segundos.' },
});

const aiAndAgentLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 45,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Límite temporal de peticiones de IA/Agente alcanzado. Reintenta en un momento.',
  },
});

const globalChatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 90,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Límite temporal de Chat Global alcanzado. Reintenta en unos segundos.',
  },
});

const conversations = new ConversationStore();
const providers = new ProviderRegistry();
const workspace = new WorkspaceManager();
const uploadStore = new UploadAnalyzerStore();
const studioStore = new StudioStore();
const orchestrator = new GlobalOrchestrator(
  providers,
  studioStore,
  workspace,
  uploadStore
);

app.use('/api', apiLimiter);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/auth/session', (req, res) => {
  const customHeader = String(req.headers['x-requested-with'] || '').trim();
  if (customHeader !== 'MinatoStudio' || !isSameOriginBrowserRequest(req)) {
    res.status(403).json({
      error: 'Solicitud de sesión bloqueada fuera del navegador autorizado.',
    });
    return;
  }
  const session = issueSessionToken();
  res.json(session);
});

// Require valid session token on all remaining /api/* routes
app.use('/api', requireApiSession);

app.post('/api/approvals/confirm', (req, res) => {
  try {
    if (!isSameOriginBrowserRequest(req)) {
      res.status(403).json({ error: 'Origen no autorizado para aprobar acciones.' });
      return;
    }
    const parsed = parseWithSchema(approvalConfirmSchema, req.body || {});
    const approvalToken = issueApprovalToken(
      parsed.scope,
      hashPayload(parsed.payload ?? {})
    );
    res.json({ approvalToken });
  } catch (err: unknown) {
    res.status(400).json({
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.get('/api/status', (_req, res) => {
  const available = providers.availableProviders();
  const active = workspace.getActivePath();
  const isHomeBacked = !SANDBOX_ROOT.startsWith('/tmp');
  const settings = studioStore.getSettings();
  res.json({
    availableProviders: available,
    freeModeOnly: settings.freeModeOnly,
    settings,
    activeProject: active
      ? { name: path.basename(active), path: active }
      : null,
    paths: {
      sandboxRoot: SANDBOX_ROOT,
      backupsRoot: BACKUPS_ROOT,
      storageMode: isHomeBacked
        ? 'Directorio local persistente (~/.minato) + sesión segura'
        : 'Memoria de sesión + Sandbox efímero (/tmp)',
    },
  });
});

app.use('/api/providers', createProvidersRouter(providers, studioStore));
app.use('/api', createWorkspaceRouter(workspace));
app.use('/api/chat/stream', aiAndAgentLimiter);
app.use(
  '/api/agent',
  aiAndAgentLimiter,
  createAgentRouter(workspace, providers, studioStore)
);
app.use('/api/global-chat', globalChatLimiter);
app.use('/api', createGlobalChatRouter(studioStore, providers, orchestrator));
app.use('/api/media', createMediaRouter(studioStore, providers, workspace));
app.use('/api/repos', createReposRouter(studioStore, workspace));
app.use('/api', createStudioRouter(studioStore, orchestrator));
app.use(
  '/api',
  createChatAndFilesRouter(
    conversations,
    providers,
    workspace,
    uploadStore,
    studioStore
  )
);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Endpoint de API no encontrado.' });
});

app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (req.path.startsWith('/api')) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg || 'Error interno del servidor.' });
      return;
    }
    next(err);
  }
);

async function startServer() {
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
let lastInsertedStyle;
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) { return url; }
export class ErrorOverlay {}
`);
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`MINATO AI STUDIO server running on http://${HOST}:${PORT}`);
  });
}

startServer();
