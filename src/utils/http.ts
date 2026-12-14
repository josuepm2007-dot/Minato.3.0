let memorySessionToken: string | null = null;
let sessionPromise: Promise<string> | null = null;

async function fetchSessionToken(forceRefresh = false): Promise<string> {
  if (memorySessionToken && !forceRefresh) {
    return memorySessionToken;
  }
  if (!sessionPromise || forceRefresh) {
    sessionPromise = (async () => {
      const res = await fetch('/api/auth/session', {
        method: 'GET',
        headers: {
          'X-Requested-With': 'MinatoStudio',
        },
      });
      if (!res.ok) {
        throw new Error(`No se pudo inicializar sesión segura (HTTP ${res.status}).`);
      }
      const data = (await res.json()) as { token?: string };
      if (!data.token) {
        throw new Error('El servidor no devolvió token de sesión.');
      }
      memorySessionToken = data.token;
      return data.token;
    })().finally(() => {
      sessionPromise = null;
    });
  }
  return sessionPromise;
}

export async function apiFetch(
  input: string,
  init: RequestInit = {}
): Promise<Response> {
  const token = await fetchSessionToken(false);
  const headers = new Headers(init.headers);
  headers.set('X-Minato-Session', token);
  let res = await fetch(input, { ...init, headers });
  if (res.status === 401) {
    const refreshed = await fetchSessionToken(true);
    headers.set('X-Minato-Session', refreshed);
    res = await fetch(input, { ...init, headers });
  }
  return res;
}

export type ClientApprovalScope =
  | 'agent_apply'
  | 'agent_apply_all'
  | 'agent_autonomous'
  | 'agent_command'
  | 'agent_tests'
  | 'workspace_file_create'
  | 'workspace_file_save'
  | 'backup_restore'
  | 'media_save_to_project'
  | 'repo_import';

export async function fetchAuthenticatedBlobUrl(url: string): Promise<string> {
  const res = await apiFetch(url);
  if (!res.ok) {
    throw new Error(`No se pudo cargar recurso (${res.status}).`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function requestServerApproval(
  scope: ClientApprovalScope,
  payload: unknown
): Promise<string> {
  const res = await apiFetch('/api/approvals/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope, payload }),
  });
  const data = await readJsonResponse<{ approvalToken?: string }>(
    res,
    'No se pudo obtener aprobación del servidor.'
  );
  if (!data.approvalToken) {
    throw new Error('Token de aprobación faltante.');
  }
  return data.approvalToken;
}

export async function readJsonResponse<T = Record<string, unknown>>(
  res: Response,
  fallbackMessage = 'Error en la comunicación con el servidor.'
): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`${fallbackMessage} (HTTP ${res.status})`);
    }
    return {} as T;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const looksLikeHtml =
      trimmed.startsWith('<') || trimmed.toLowerCase().includes('<!doctype');
    if (looksLikeHtml) {
      throw new Error(
        `El servidor devolvió una respuesta HTML inesperada (HTTP ${res.status}). Si el servidor se estaba reiniciando, intenta nuevamente en unos segundos.`
      );
    }
    throw new Error(
      `Respuesta no válida del servidor (HTTP ${res.status}): ${trimmed.slice(0, 180)}`
    );
  }

  if (!res.ok) {
    const errMsg =
      parsed &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      typeof (parsed as { error?: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `${fallbackMessage} (HTTP ${res.status})`;
    throw new Error(errMsg);
  }

  return parsed as T;
}
