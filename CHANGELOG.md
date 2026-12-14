# Changelog

## [2.0.0] - 2026-12-13

### Seguridad de API, aprobaciones y aislamiento
- Autenticación obligatoria en rutas `/api/*` mediante tokens HMAC efímeros (`X-Minato-Session`) en memoria del cliente y verificación de mismo origen.
- Aprobación validada en el servidor con tokens HMAC de un solo uso ligados al digest del payload para escrituras de archivos, restauraciones, ejecución de comandos y aplicación de diffs del agente (`previewToken`, `proposalToken`, `approvalToken`).
- Endurecimiento de `AgentTools`: eliminación de `node`, `npm`, `cat`, `head` y `tail` de la terminal controlada, restricción estricta de `python -m`, validación de rutas en argumentos y saneamiento de variables de entorno hijas (`buildSafeChildEnv`).
- Endurecimiento de `WorkspaceManager`: comparación por prefijo de rutas de sistema prohibidas, protección de directorios sensibles del usuario (`~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config`, `~/.kube`, `~/.docker`), verificación real con `fs.realpathSync` y almacenamiento persistente en `~/.minato` (con respaldo en `/tmp`).
- Guardia SSRF con resolución DNS y bloqueo de rangos privados/reservados IPv4/IPv6 en `server/providers.ts`, manteniendo HTTP loopback únicamente para Ollama local.
- Incorporación de `helmet`, `express-rate-limit`, validación de entradas con `zod` y cancelación inmediata de streams al proveedor cuando el cliente cierra la petición.
- Opción de privacidad *Solo en navegador* para conservar API keys únicamente en `localStorage` sin subirlas a Firestore.

### Arquitectura, proveedores e interfaz
- Modularización de `server.ts` en routers dedicados (`server/routes/chat.ts`, `providers.ts`, `workspace.ts`, `agent.ts`) más `server/security.ts` y `server/validation.ts`.
- Respeto estricto al proveedor y modelo elegidos por el usuario tanto en Chat IA como en Agente, con sincronización directa al guardar o probar conexión y catálogo embebido de respaldo en `server/defaultFileFormats.ts`.
- Actualización visual con tokens CSS, superficies glassmorphism, acentos cyan accesibles, cursor de streaming, soporte `prefers-reduced-motion` y limpieza de `package.json`.
- Incorporación de suite automatizada de seguridad en `tests/security.test.ts` (Vitest).

## [1.0.0] - 2026-12-12

### Base inicial
- Prototipo inicial multi-proveedor, explorador de workspace, backups atómicos y Coding Agent.
