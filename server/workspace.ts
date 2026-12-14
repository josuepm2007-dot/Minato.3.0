import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  BackupRecord,
  OperationRecord,
  WorkspaceFileEntry,
  WorkspaceProject,
} from './types.ts';

function resolveDataRoot(): string {
  const envDir = process.env.MINATO_DATA_DIR?.trim();
  if (envDir) return path.resolve(envDir);
  const home = os.homedir();
  if (home && home !== '/' && fs.existsSync(home)) {
    const candidate = path.join(home, '.minato');
    try {
      fs.mkdirSync(candidate, { recursive: true });
      return candidate;
    } catch {
      // Fallback to /tmp if home directory is read-only
    }
  }
  return '/tmp';
}

const DATA_ROOT = resolveDataRoot();
export const SANDBOX_ROOT = path.resolve(DATA_ROOT, 'minato-workspaces');
export const BACKUPS_ROOT = path.resolve(DATA_ROOT, 'minato-backups');

export const IGNORED_DIRS = new Set([
  '.git',
  '.venv',
  '__pycache__',
  'node_modules',
  'dist',
  'build',
  '.pytest_cache',
  '.mypy_cache',
]);

function buildForbiddenSystemPaths(): string[] {
  const base = [
    '/',
    '/bin',
    '/boot',
    '/dev',
    '/etc',
    '/lib',
    '/lib64',
    '/proc',
    '/root',
    '/run',
    '/sbin',
    '/sys',
    '/usr',
    '/var',
  ];
  const home = os.homedir();
  if (home && home !== '/') {
    base.push(
      path.join(home, '.ssh'),
      path.join(home, '.aws'),
      path.join(home, '.gnupg'),
      path.join(home, '.config'),
      path.join(home, '.kube'),
      path.join(home, '.docker')
    );
  }
  return Array.from(new Set(base.map((p) => path.resolve(p))));
}

export const FORBIDDEN_SYSTEM_PATHS: string[] = buildForbiddenSystemPaths();

export function isForbiddenSystemPath(resolvedPath: string): boolean {
  const normalized = path.resolve(resolvedPath);
  if (normalized.startsWith(`${SANDBOX_ROOT}${path.sep}`)) {
    return false;
  }
  return FORBIDDEN_SYSTEM_PATHS.some((forbidden) => {
    if (forbidden === '/') {
      return normalized === '/';
    }
    return normalized === forbidden || normalized.startsWith(`${forbidden}${path.sep}`);
  });
}

export const SENSITIVE_FILENAMES = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  'providers.json',
  'secrets.json',
  'credentials.json',
  'id_rsa',
  'id_ed25519',
]);

export const SENSITIVE_SUFFIXES = ['.pem', '.key'];

export function isSensitiveFilename(filename: string): boolean {
  const lower = filename.toLowerCase();
  return (
    SENSITIVE_FILENAMES.has(filename) ||
    lower.startsWith('.env.') ||
    SENSITIVE_SUFFIXES.some((suffix) => lower.endsWith(suffix))
  );
}

function formatTimestamp(): string {
  const now = new Date();
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const micro = String(now.getMilliseconds() * 1000).padStart(6, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}_${micro}`;
}

export class WorkspaceManager {
  private activePath = '';
  private projects: WorkspaceProject[] = [];
  private operations: OperationRecord[] = [];
  private backupIndex = new Map<string, BackupRecord>();

  constructor() {
    fs.mkdirSync(SANDBOX_ROOT, { recursive: true });
    fs.mkdirSync(BACKUPS_ROOT, { recursive: true });
    this.seedDefaultWorkspace();
  }

  private seedDefaultWorkspace() {
    const demoDir = path.join(SANDBOX_ROOT, 'minato-demo-api');
    const srcDir = path.join(demoDir, 'src');
    const testsDir = path.join(demoDir, 'tests');

    if (!fs.existsSync(demoDir)) {
      fs.mkdirSync(srcDir, { recursive: true });
      fs.mkdirSync(testsDir, { recursive: true });

      fs.writeFileSync(
        path.join(demoDir, 'README.md'),
        `# Minato Demo Project\n\nProyecto de demostración dentro del sandbox de MINATO AI STUDIO.\nPuedes editar archivos, generar diffs, ejecutar pruebas y probar el Coding Agent.\n`,
        'utf-8'
      );

      fs.writeFileSync(
        path.join(srcDir, 'calculator.py'),
        `def add(a: float, b: float) -> float:\n    return a + b\n\n\ndef subtract(a: float, b: float) -> float:\n    return a - b\n\n\ndef divide(a: float, b: float) -> float:\n    if b == 0:\n        raise ValueError("Cannot divide by zero")\n    return a / b\n`,
        'utf-8'
      );

      fs.writeFileSync(
        path.join(testsDir, 'test_calculator.py'),
        `import unittest\nfrom src.calculator import add, subtract, divide\n\n\nclass TestCalculator(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(2, 3), 5)\n\n    def test_subtract(self):\n        self.assertEqual(subtract(10, 4), 6)\n\n    def test_divide(self):\n        self.assertEqual(divide(8, 2), 4)\n        with self.assertRaises(ValueError):\n            divide(5, 0)\n\n\nif __name__ == "__main__":\n    unittest.main()\n`,
        'utf-8'
      );
    }

    this.authorizeProject(demoDir);
  }

  private getBackupBucket(workspacePath?: string): string {
    const base = workspacePath || this.activePath;
    return crypto.createHash('sha1').update(base).digest('hex').slice(0, 12);
  }

  recordOperation(
    action: string,
    target = '',
    detail = '',
    status = 'ok',
    project = ''
  ): OperationRecord {
    const entry: OperationRecord = {
      timestamp: new Date().toISOString().slice(0, 19),
      action,
      project: project || this.activePath,
      target,
      detail,
      status,
    };
    this.operations.unshift(entry);
    if (this.operations.length > 200) {
      this.operations.length = 200;
    }
    return entry;
  }

  listOperations(limit = 50): OperationRecord[] {
    return this.operations.slice(0, limit);
  }

  getActivePath(): string {
    return this.activePath;
  }

  listProjects(): WorkspaceProject[] {
    return [...this.projects];
  }

  validateProjectDir(folderPath: string): string {
    const raw = String(folderPath || '').trim();
    if (!raw) {
      throw new Error('La carpeta seleccionada está vacía.');
    }
    if (fs.existsSync(raw) && fs.lstatSync(raw).isSymbolicLink()) {
      throw new Error('No se permite autorizar enlaces simbólicos como proyecto.');
    }
    const resolved = path.resolve(raw);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error('La carpeta seleccionada no existe.');
    }
    const canonical = fs.realpathSync(resolved);
    if (isForbiddenSystemPath(resolved) || isForbiddenSystemPath(canonical)) {
      throw new Error(`Ruta de sistema restringida: ${resolved}`);
    }
    return canonical;
  }

  authorizeProject(folderPath: string): string {
    const resolved = this.validateProjectDir(folderPath);
    const name = path.basename(resolved) || resolved;
    this.projects = [
      { name, path: resolved },
      ...this.projects.filter((p) => p.path !== resolved),
    ].slice(0, 20);
    this.activePath = resolved;
    this.recordOperation(
      'authorize_project',
      resolved,
      'Proyecto autorizado',
      'ok',
      resolved
    );
    return resolved;
  }

  createSandboxProject(name: string): string {
    const clean = String(name || '')
      .trim()
      .replace(/[^A-Za-z0-9._-]/g, '-');
    if (!clean || clean === '.' || clean === '..') {
      throw new Error('Nombre de proyecto inválido.');
    }
    const targetDir = path.join(SANDBOX_ROOT, clean);
    fs.mkdirSync(targetDir, { recursive: true });
    const readme = path.join(targetDir, 'README.md');
    if (!fs.existsSync(readme)) {
      fs.writeFileSync(
        readme,
        `# ${clean}\n\nProyecto creado en el sandbox de MINATO AI STUDIO.\n`,
        'utf-8'
      );
    }
    return this.authorizeProject(targetDir);
  }

  switchProject(folderPath: string): string {
    return this.authorizeProject(folderPath);
  }

  removeProject(folderPath: string): string {
    const targetStr = folderPath ? path.resolve(folderPath) : '';
    this.projects = this.projects.filter((p) => p.path !== targetStr);
    if (this.activePath === targetStr) {
      this.activePath = this.projects[0]?.path || '';
    }
    this.recordOperation(
      'remove_project',
      targetStr,
      'Proyecto quitado de la lista',
      'ok',
      targetStr
    );
    return this.activePath;
  }

  activeRoot(workspacePath?: string): string {
    const base = workspacePath || this.activePath;
    if (!base) {
      throw new Error('No hay ningún proyecto autorizado.');
    }
    return this.validateProjectDir(base);
  }

  safePath(
    relativePath: string,
    workspacePath?: string,
    allowSensitive = false
  ): string {
    const root = this.activeRoot(workspacePath);
    const rawRel = String(relativePath || '').trim();
    if (!rawRel) {
      throw new Error('Ruta vacía.');
    }
    if (path.isAbsolute(rawRel)) {
      throw new Error('No se permiten rutas absolutas.');
    }

    const parts = rawRel.split(/[\\/]+/).filter(Boolean);
    if (parts.length === 0) {
      throw new Error('Ruta vacía.');
    }

    let current = root;
    for (const part of parts) {
      if (part === '.') continue;
      if (part === '..') {
        throw new Error('No se permiten rutas ascendentes.');
      }
      if (part === '.git') {
        throw new Error('Acceso restringido al directorio .git.');
      }
      current = path.join(current, part);
      if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) {
        throw new Error('No se permiten enlaces simbólicos.');
      }
    }

    const target = path.resolve(root, ...parts);
    const relCheck = path.relative(root, target);
    if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      throw new Error('Ruta fuera del proyecto autorizado.');
    }

    if (fs.existsSync(target)) {
      const canonicalTarget = fs.realpathSync(target);
      const relReal = path.relative(root, canonicalTarget);
      if (relReal.startsWith('..') || path.isAbsolute(relReal)) {
        throw new Error('La ruta real escapa del proyecto autorizado.');
      }
    }

    const baseName = path.basename(target);
    if (!allowSensitive && isSensitiveFilename(baseName)) {
      throw new Error(`Archivo sensible protegido: ${baseName}`);
    }

    return target;
  }

  listFiles(
    query = '',
    workspacePath?: string,
    maxFiles = 500
  ): WorkspaceFileEntry[] {
    const root = this.activeRoot(workspacePath);
    const needle = query.trim().toLowerCase();
    const items: WorkspaceFileEntry[] = [];

    const walk = (dir: string) => {
      if (items.length >= maxFiles) return;
      const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name)
      );
      for (const entry of entries) {
        if (items.length >= maxFiles) return;
        if (IGNORED_DIRS.has(entry.name)) continue;
        if (entry.isSymbolicLink()) continue;

        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(root, full).split(path.sep).join('/');
          if (needle && !rel.toLowerCase().includes(needle)) continue;
          try {
            const stat = fs.statSync(full);
            items.push({ path: rel, size: stat.size });
          } catch {
            continue;
          }
        }
      }
    };

    walk(root);
    return items;
  }

  readFile(relativePath: string, workspacePath?: string): string {
    const target = this.safePath(relativePath, workspacePath, false);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      throw new Error('El archivo no existe.');
    }
    if (fs.statSync(target).size > 2_000_000) {
      throw new Error('Límite de lectura: 2 MB.');
    }
    return fs.readFileSync(target, 'utf-8');
  }

  createFile(
    relativePath: string,
    content = '',
    approved = false,
    workspacePath?: string
  ): string {
    if (!approved) {
      throw new Error('Creación de archivo requiere aprobación explícita.');
    }
    const target = this.safePath(relativePath, workspacePath, false);
    if (fs.existsSync(target)) {
      throw new Error('El archivo ya existe.');
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.minato-tmp`;
    try {
      fs.writeFileSync(tmp, content, 'utf-8');
      fs.renameSync(tmp, target);
    } catch (err) {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      throw err;
    }
    this.recordOperation('create_file', relativePath, 'Archivo creado');
    return target;
  }

  saveFile(
    relativePath: string,
    content: string,
    approved = false,
    workspacePath?: string
  ): { saved: string; backup: string } {
    if (!approved) {
      throw new Error('Modificación de archivo requiere aprobación explícita.');
    }
    const root = this.activeRoot(workspacePath);
    const target = this.safePath(relativePath, root, false);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      throw new Error('El archivo no existe.');
    }

    const timestamp = formatTimestamp();
    const bucket = this.getBackupBucket(root);
    const backupPath = path.join(
      BACKUPS_ROOT,
      bucket,
      timestamp,
      ...relativePath.split(/[\\/]+/)
    );
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    fs.copyFileSync(target, backupPath);

    const record: BackupRecord = {
      id: `${timestamp}/${relativePath}`,
      path: backupPath,
      relative_path: relativePath.split(/[\\/]+/).join('/'),
      timestamp,
      size: fs.statSync(backupPath).size,
      project_path: root,
    };
    this.backupIndex.set(`${bucket}:${record.id}`, record);

    const tmp = `${target}.minato-tmp`;
    try {
      fs.writeFileSync(tmp, content, 'utf-8');
      fs.renameSync(tmp, target);
    } catch (err) {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      throw err;
    }

    this.recordOperation(
      'save_file',
      relativePath,
      `Backup: ${timestamp}`
    );
    return { saved: target, backup: backupPath };
  }

  createBackupRecord(
    relativePath: string,
    sourceFile: string,
    workspacePath?: string,
    prefix = ''
  ): string {
    const root = this.activeRoot(workspacePath);
    const timestamp = `${prefix}${formatTimestamp()}`;
    const bucket = this.getBackupBucket(root);
    const backupPath = path.join(
      BACKUPS_ROOT,
      bucket,
      timestamp,
      ...relativePath.split(/[\\/]+/)
    );
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    fs.copyFileSync(sourceFile, backupPath);

    const record: BackupRecord = {
      id: `${timestamp}/${relativePath}`,
      path: backupPath,
      relative_path: relativePath.split(/[\\/]+/).join('/'),
      timestamp,
      size: fs.statSync(backupPath).size,
      project_path: root,
    };
    this.backupIndex.set(`${bucket}:${record.id}`, record);
    return backupPath;
  }

  listBackups(workspacePath?: string, includeSafety = false): BackupRecord[] {
    const root = workspacePath ? this.validateProjectDir(workspacePath) : this.activePath;
    if (!root) return [];
    const bucket = this.getBackupBucket(root);
    const bucketDir = path.join(BACKUPS_ROOT, bucket);
    if (!fs.existsSync(bucketDir)) return [];

    const records: BackupRecord[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(bucketDir, full).split(path.sep);
          if (rel.length < 2) continue;
          const timestamp = rel[0];
          if (
            !includeSafety &&
            (timestamp.startsWith('before-restore-') ||
              timestamp.includes('_before_restore'))
          ) {
            continue;
          }
          const relativePath = rel.slice(1).join('/');
          records.push({
            id: `${timestamp}/${relativePath}`,
            path: full,
            relative_path: relativePath,
            timestamp,
            size: fs.statSync(full).size,
            project_path: root,
          });
        }
      }
    };

    walk(bucketDir);
    return records.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  restoreBackup(
    backupId: string,
    approved = false,
    workspacePath?: string
  ): { restored: string; safety_backup: string } {
    if (!approved) {
      throw new Error('Restauración no autorizada.');
    }
    const root = this.activeRoot(workspacePath);
    const bucket = this.getBackupBucket(root);
    const bucketDir = path.resolve(BACKUPS_ROOT, bucket);
    const cleanId = String(backupId || '').trim();
    const parts = cleanId.split('/').filter(Boolean);
    if (parts.length < 2) {
      throw new Error('Ruta de backup inválida.');
    }

    const backupFile = path.resolve(bucketDir, ...parts);
    const relFromBucket = path.relative(bucketDir, backupFile);
    if (relFromBucket.startsWith('..') || path.isAbsolute(relFromBucket)) {
      throw new Error('Backup fuera del directorio autorizado.');
    }
    if (
      !fs.existsSync(backupFile) ||
      fs.lstatSync(backupFile).isSymbolicLink() ||
      !fs.statSync(backupFile).isFile()
    ) {
      throw new Error('Backup inexistente.');
    }

    const relTarget = parts.slice(1).join('/');
    const target = this.safePath(relTarget, root, false);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      throw new Error('El archivo que se restaurará no existe.');
    }

    const safetyBackup = this.createBackupRecord(
      relTarget,
      target,
      root,
      'before-restore-'
    );

    const tmp = `${target}.minato-restore-tmp`;
    try {
      fs.copyFileSync(backupFile, tmp);
      fs.renameSync(tmp, target);
    } catch (err) {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      throw err;
    }

    this.recordOperation('restore_backup', cleanId, target, 'ok', root);
    return { restored: target, safety_backup: safetyBackup };
  }
}
