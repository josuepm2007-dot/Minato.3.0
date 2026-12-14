import { Router } from 'express';
import type { GlobalOrchestrator } from '../orchestrator.ts';
import type { StudioStore } from '../studioStore.ts';
import type { MemoryScope } from '../types.ts';
import {
  memoryCreateSchema,
  memoryUpdateSchema,
  parseWithSchema,
  studioSettingsUpdateSchema,
} from '../validation.ts';

export function createStudioRouter(
  studioStore: StudioStore,
  orchestrator: GlobalOrchestrator
): Router {
  const router = Router();

  // --- Studio Settings ---
  router.get('/settings', (_req, res) => {
    res.json({ settings: studioStore.getSettings() });
  });

  router.patch('/settings', (req, res) => {
    try {
      const parsed = parseWithSchema(studioSettingsUpdateSchema, req.body || {});
      const settings = studioStore.updateSettings(parsed);
      res.json({ settings });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // --- Documents Library ---
  router.get('/documents', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({ documents: studioStore.listDocuments(q) });
  });

  router.delete('/documents/:id', (req, res) => {
    const ok = studioStore.deleteDocument(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Documento no encontrado.' });
      return;
    }
    res.json({ ok: true, documents: studioStore.listDocuments() });
  });

  // --- Scoped Memory ---
  router.get('/memory', (req, res) => {
    const scope =
      typeof req.query.scope === 'string' && req.query.scope
        ? (req.query.scope as MemoryScope)
        : undefined;
    const scopeId =
      typeof req.query.scopeId === 'string' ? req.query.scopeId : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json({ items: studioStore.listMemory({ scope, scopeId, q }) });
  });

  router.post('/memory', (req, res) => {
    try {
      const parsed = parseWithSchema(memoryCreateSchema, req.body || {});
      const item = studioStore.addMemory({
        scope: parsed.scope,
        scopeId: parsed.scopeId || (parsed.scope === 'global' ? 'global' : ''),
        title: parsed.title,
        content: parsed.content,
        tags: parsed.tags,
        sourceAgentId: parsed.sourceAgentId,
        pinned: parsed.pinned,
      });
      res.json({ item });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.patch('/memory/:id', (req, res) => {
    try {
      const parsed = parseWithSchema(memoryUpdateSchema, req.body || {});
      const item = studioStore.updateMemory(req.params.id, parsed);
      if (!item) {
        res.status(404).json({ error: 'Elemento de memoria no encontrado.' });
        return;
      }
      res.json({ item });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.delete('/memory/:id', (req, res) => {
    const ok = studioStore.deleteMemory(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Elemento de memoria no encontrado.' });
      return;
    }
    res.json({ ok: true });
  });

  // --- Tasks Center ---
  router.get('/tasks', (_req, res) => {
    res.json({ tasks: studioStore.listTasks(100) });
  });

  router.post('/tasks/:id/cancel', (req, res) => {
    const task = studioStore.getTask(req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Tarea no encontrada.' });
      return;
    }
    const runId = typeof task.meta?.runId === 'string' ? task.meta.runId : '';
    if (runId) {
      orchestrator.cancelRun(runId);
    }
    const updated = studioStore.upsertTask({
      ...task,
      status: 'cancelled',
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - Date.parse(task.startedAt),
      error: 'Cancelada desde el Centro de Tareas.',
    });
    res.json({ task: updated });
  });

  return router;
}
