import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const SIGNING_KEY =
  process.env.MINATO_API_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const APPROVAL_TTL_MS = 10 * 60 * 1000;

export type ApprovalScope =
  | 'agent_preview'
  | 'agent_apply'
  | 'agent_propose_batch'
  | 'agent_apply_all'
  | 'agent_autonomous'
  | 'agent_command'
  | 'agent_tests'
  | 'workspace_file_create'
  | 'workspace_file_save'
  | 'backup_restore'
  | 'media_save_to_project'
  | 'repo_import';

interface SignedTokenPayload {
  kind: 'session' | 'approval';
  sid?: string;
  scope?: ApprovalScope;
  digest?: string;
  nonce: string;
  exp: number;
}

const consumedApprovals = new Map<string, number>();

function cleanupConsumed(now = Date.now()) {
  if (consumedApprovals.size < 200) return;
  for (const [nonce, exp] of consumedApprovals.entries()) {
    if (exp < now) {
      consumedApprovals.delete(nonce);
    }
  }
}

function signPayload(payload: SignedTokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SIGNING_KEY)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

function verifySignedToken(token: string): SignedTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!body || !sig) return null;

  const expected = crypto
    .createHmac('sha256', SIGNING_KEY)
    .update(body)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf-8');
  const expBuf = Buffer.from(expected, 'utf-8');
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf-8')
    ) as SignedTokenPayload;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function hashPayload(value: unknown): string {
  return crypto
    .createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex');
}

export function issueSessionToken(): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const token = signPayload({
    kind: 'session',
    sid: crypto.randomUUID(),
    nonce: crypto.randomBytes(12).toString('hex'),
    exp: expiresAt,
  });
  return { token, expiresAt };
}

export function verifySessionToken(token: string): boolean {
  const staticSecret = process.env.MINATO_API_TOKEN?.trim();
  if (staticSecret && token) {
    const a = Buffer.from(token, 'utf-8');
    const b = Buffer.from(staticSecret, 'utf-8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  const parsed = verifySignedToken(token);
  return Boolean(parsed && parsed.kind === 'session');
}

export function issueApprovalToken(
  scope: ApprovalScope,
  digest: string,
  ttlMs = APPROVAL_TTL_MS
): string {
  return signPayload({
    kind: 'approval',
    scope,
    digest,
    nonce: crypto.randomBytes(16).toString('hex'),
    exp: Date.now() + ttlMs,
  });
}

export function verifyApprovalToken(
  token: string,
  expectedScope: ApprovalScope,
  expectedDigest: string,
  options?: { consume?: boolean }
): boolean {
  const parsed = verifySignedToken(token);
  if (!parsed || parsed.kind !== 'approval') return false;
  if (parsed.scope !== expectedScope) return false;
  if (parsed.digest !== expectedDigest) return false;
  if (consumedApprovals.has(parsed.nonce)) return false;

  if (options?.consume !== false) {
    cleanupConsumed();
    consumedApprovals.set(parsed.nonce, parsed.exp);
  }
  return true;
}

export function isSameOriginBrowserRequest(req: Request): boolean {
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (secFetchSite === 'cross-site') {
    return false;
  }

  const requestHost = String(
    req.headers['x-forwarded-host'] || req.headers.host || ''
  )
    .split(',')[0]
    .trim()
    .toLowerCase();

  const origin = String(req.headers.origin || '').trim();
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (!requestHost || originHost !== requestHost) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  const referer = String(req.headers.referer || '').trim();
  if (referer) {
    try {
      const refHost = new URL(referer).host.toLowerCase();
      if (!requestHost || refHost !== requestHost) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  // Fallback for browser contexts that omit Origin/Referer on same-origin GET
  return secFetchSite === 'same-origin';
}

export function requireApiSession(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (req.path === '/health' || req.path === '/auth/session') {
    next();
    return;
  }

  const headerToken = String(req.headers['x-minato-session'] || '').trim();
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';

  const token = headerToken || bearerToken;
  if (!token || !verifySessionToken(token)) {
    res.status(401).json({
      error:
        'Sesión de API inválida o expirada. Recarga la página o autentica la petición.',
    });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    const origin = String(req.headers.origin || '').trim();
    const requestHost = String(
      req.headers['x-forwarded-host'] || req.headers.host || ''
    )
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (origin && requestHost) {
      try {
        if (new URL(origin).host.toLowerCase() !== requestHost) {
          res.status(403).json({ error: 'Origen no autorizado.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Origen inválido.' });
        return;
      }
    }
  }

  next();
}
