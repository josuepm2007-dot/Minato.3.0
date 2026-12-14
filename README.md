# MINATO AI STUDIO

Entorno web multi-proveedor y multi-agente en **TypeScript, React, Vite y Express** para trabajar con múltiples modelos de IA (Groq, Gemini, OpenRouter, NVIDIA NIM, Cohere, Mistral, OpenAI, Anthropic, DeepSeek, Cerebras y Ollama local), gestionar conversaciones persistentes, inspeccionar archivos de cualquier formato e interactuar con proyectos dentro de un sandbox controlado.

## Arquitectura del proyecto

```text
├── server.ts                     # Entrada Express (helmet, rate-limit, sesión API, Vite/estáticos)
├── server/
│   ├── routes/
│   │   ├── chat.ts               # Conversaciones, análisis de archivos y /api/chat/stream (SSE)
│   │   ├── providers.ts          # Alta, sincronización, prueba, listado de modelos y rotación de keys
│   │   ├── workspace.ts          # Explorador, lectura/creación/edición atómica y restauración de backups
│   │   └── agent.ts              # Coding Agent: análisis, propuestas diff, diagnóstico y terminal
│   ├── providers.ts              # Adaptadores multi-proveedor, rotación de claves y guardia SSRF/DNS
│   ├── agent.ts                  # Coding Agent y AgentTools (terminal controlada y análisis sintáctico)
│   ├── workspace.ts              # WorkspaceManager con aislamiento, backups y registro de auditoría
│   ├── fileAnalyzer.ts           # Identificación por firma binaria, validación y extracción multimodal
│   ├── defaultFileFormats.ts     # Catálogo embebido de respaldo para firmas y reglas de archivo
│   ├── conversations.ts          # Almacén en memoria para conversaciones de sesión
│   ├── security.ts               # Tokens HMAC de sesión y aprobaciones de un solo uso (/api/approvals/confirm)
│   └── validation.ts             # Esquemas Zod para validación estricta de payloads HTTP
├── src/
│   ├── App.tsx                   # Shell principal, autenticación Google/Firebase y estado global
│   ├── firebase.ts               # Inicialización Firebase Auth + Firestore
│   ├── services/firestoreStore.ts# Persistencia privada en Firestore (con modo solo-navegador para API keys)
│   ├── utils/http.ts             # Cliente apiFetch (X-Minato-Session) y requestServerApproval
│   ├── utils/providerStorage.ts  # Almacenamiento local de proveedores y rotación de respaldo
│   └── components/               # ChatTab, AgentTab, WorkspaceTab, ProvidersTab, RollbackTab, SettingsTab
├── data/file-formats/            # Catálogo JSON de categorías, firmas y reglas de validación
├── tests/security.test.ts        # Suite Vitest de seguridad y validaciones
├── firestore.rules               # Reglas de seguridad Firestore aisladas por UID
└── package.json                  # Scripts de desarrollo, build, lint, typecheck y pruebas
```

## Seguridad integrada

- **Autenticación de API por sesión:** todas las rutas `/api/*` (excepto `/api/health` y `/api/auth/session`) exigen un token firmado `X-Minato-Session` emitido solo para peticiones del mismo origen y nunca persistido en `localStorage`.
- **Aprobación validada en servidor:** las operaciones destructivas o de escritura (`create`, `save`, `restore`, `apply`, `apply-all`, `command`, `tests`, `autonomous`) exigen un token HMAC de un solo uso ligado al hash exacto del payload (`previewToken` / `proposalToken` + `approvalToken`).
- **Rutas autorizadas y protección de secretos:** bloqueo por prefijo de rutas del sistema (`/etc`, `/usr`, `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config`), bloqueo de path traversal (`..`), verificación real con `realpathSync` contra enlaces simbólicos y exclusión de `.git`, `.env*`, `providers.json`, `*.pem`, `*.key`.
- **Terminal controlada:** ejecución sin shell (`execFile`), lista blanca estricta (`python3`, `pytest`, `git` solo lectura, `ls`, `wc`, `ruff`, `flake8`, `mypy`), bloqueo de metacaracteres shell, `python -c` y argumentos con rutas sensibles, además de entorno limpio (`buildSafeChildEnv`) sin exponer variables API del servidor.
- **Protección SSRF y DNS:** bloqueo de `http://` remoto (permitido únicamente en loopback para Ollama local) y verificación por resolución DNS (`dns.lookup`) contra rangos privados/reservados IPv4 e IPv6 (`10.*`, `172.16-31.*`, `192.168.*`, `169.254.*`, `100.64.*`, `::1`, `fc00::/7`, `fe80::/10`).
- **Privacidad de API Keys en la nube:** opción activa por defecto (*Solo en navegador*) para mantener las API keys únicamente en `localStorage` mientras Firestore sincroniza chats y metadatos.
- **Cabeceras y límites:** `helmet`, `express-rate-limit` y cancelación automática de streams hacia el proveedor cuando el cliente aborta o cierra la conexión.

## Requisitos y ejecución

1. Instala dependencias (Node.js >= 20):

```bash
npm install
```

2. Opcionalmente copia `.env.example` a `.env` si deseas precargar claves de servidor:

```bash
cp .env.example .env
```

3. Inicia el servidor de desarrollo (Express + Vite en el puerto `3000`):

```bash
npm run dev
```

Atajos útiles:
- `Ctrl+Enter` en el cuadro de chat: envía el mensaje al proveedor seleccionado (con rotación automática de claves si se configuraron respaldos).

## Verificación, linting y pruebas

```bash
npm test           # Suite de pruebas de seguridad (Vitest)
npm run typecheck  # Verificación de tipos TypeScript
npm run lint:eslint# Reglas ESLint (incluyendo reglas de seguridad Firestore)
npm run build      # Compilación de producción (Vite)
```
