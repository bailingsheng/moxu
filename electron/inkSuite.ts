import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

export const INKSUITE_PROTOCOL = 1 as const;
const APP_ID_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
export const MAX_BODY_BYTES = 16 * 1024 * 1024;
const MAX_ICON_BYTES = 512 * 1024;

export interface SuiteWindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized?: boolean;
}

export interface SuiteInstallRecord {
  protocol: 1;
  id: string;
  name: string;
  nameEn: string;
  version: string;
  executablePath: string;
  launchArgs: string[];
  cwd: string;
  iconPath: string;
  capabilities: string[];
  updatedAt: number;
}

export interface SuiteRuntimeRecord {
  protocol: 1;
  id: string;
  pid: number;
  port: number;
  token: string;
  startedAt: number;
  theme?: 'light' | 'dark';
  stylePreset?: 'swiss' | 'craft';
  inboxDir?: string;
}

export interface SuitePeerInfo {
  id: string;
  name: string;
  nameEn: string;
  version: string;
  capabilities: string[];
  iconDataUrl: string | null;
  running: boolean;
}

export interface SuiteDiscussPayload {
  docId: string;
  versionId: string;
  docTitle: string;
  versionLabel: string;
  blobHash: string;
  contentText: string;
}

export interface SuiteActivateRequest {
  from: string;
  bounds?: SuiteWindowBounds;
  theme?: 'light' | 'dark';
  stylePreset?: 'swiss' | 'craft';
  action?: 'flip' | 'discuss-version';
  payload?: SuiteDiscussPayload;
}

export interface SuiteNotifyRequest {
  from: string;
  type: 'theme-sync' | 'task-status';
  theme?: 'light' | 'dark';
  stylePreset?: 'swiss' | 'craft';
  busy?: boolean;
  completedWhileHidden?: boolean;
  title?: string;
  phase?: string;
}

export interface SuiteSaveVersionRequest {
  from: string;
  docId: string;
  parentVersionId: string;
  expectedBlobHash: string;
  aiModel: string;
  note: string;
  contentText: string;
  fileExt?: string;
}

export interface SuiteArchiveChatRequest {
  from: string;
  chatId: string;
  title: string;
  markdown: string;
}

export function resolveRegistryDir(): string {
  const override = (process.env.INKSUITE_REGISTRY_DIR || '').trim();
  if (override) return path.resolve(override);
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'InkSuite', 'apps');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'InkSuite', 'apps');
  }
  const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'InkSuite', 'apps');
}

export function assertValidAppId(id: string): void {
  if (typeof id !== 'string' || !APP_ID_RE.test(id)) {
    throw new Error(`Invalid InkSuite app id: ${String(id)}`);
  }
}

export function installFilePath(registryDir: string, id: string): string {
  assertValidAppId(id);
  return path.join(registryDir, `${id}.install.json`);
}

export function runtimeFilePath(registryDir: string, id: string): string {
  assertValidAppId(id);
  return path.join(registryDir, `${id}.runtime.json`);
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const content = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  try {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        fs.renameSync(tmp, filePath);
        return;
      } catch (err: unknown) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') break;
        const waitUntil = Date.now() + 25 * (attempt + 1);
        while (Date.now() < waitUntil) {
          // short spin for Windows atomic replace contention
        }
      }
    }
    throw lastErr;
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup errors
    }
    throw err;
  }
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === 'EPERM';
  }
}

export interface AppLaunchTargetOptions {
  isPackaged: boolean;
  executablePath: string;
  appRoot: string;
  appId: string;
  appName: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  tempDirs?: string[];
}

export interface ResolvedAppLaunchTarget {
  executablePath: string;
  launchArgs: string[];
  cwd: string;
  isPortable: boolean;
}

function canonicalPath(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

function isSubPathWin(parentDir: string, candidatePath: string): boolean {
  const parent = canonicalPath(parentDir).toLowerCase().replace(/[\\\/]+$/, '');
  const child = canonicalPath(candidatePath).toLowerCase();
  if (!parent || child === parent) return false;
  return child.startsWith(`${parent}\\`) || child.startsWith(`${parent}/`);
}

function writeBufferAtomic(filePath: string, data: Buffer): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 });
  try {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        fs.renameSync(tmp, filePath);
        return;
      } catch (err: unknown) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') break;
        const waitUntil = Date.now() + 25 * (attempt + 1);
        while (Date.now() < waitUntil) {
          // short spin for Windows atomic replace contention
        }
      }
    }
    throw lastErr;
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup errors
    }
    throw err;
  }
}

export function persistAppIcon(registryDir: string, appId: string, sourceIconPath: string): string {
  assertValidAppId(appId);
  if (!sourceIconPath || !path.isAbsolute(sourceIconPath)) return sourceIconPath;
  try {
    if (!fs.existsSync(sourceIconPath)) return sourceIconPath;
    const stat = fs.statSync(sourceIconPath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_ICON_BYTES) return sourceIconPath;
    const ext = path.extname(sourceIconPath).toLowerCase();
    if (ext !== '.png' && ext !== '.webp' && ext !== '.svg') return sourceIconPath;

    const cachedPath = path.join(registryDir, 'icons', `${appId}${ext}`);
    if (canonicalPath(sourceIconPath).toLowerCase() === canonicalPath(cachedPath).toLowerCase()) {
      return cachedPath;
    }
    const bytes = fs.readFileSync(sourceIconPath);
    let unchanged = false;
    try {
      if (fs.existsSync(cachedPath)) {
        const existing = fs.readFileSync(cachedPath);
        unchanged = existing.length === bytes.length && existing.equals(bytes);
      }
    } catch {
      unchanged = false;
    }
    if (!unchanged) {
      writeBufferAtomic(cachedPath, bytes);
    }
    return cachedPath;
  } catch {
    return sourceIconPath;
  }
}

export function resolveAppLaunchTarget(opts: AppLaunchTargetOptions): ResolvedAppLaunchTarget {
  if (!opts.isPackaged) {
    return {
      executablePath: opts.executablePath,
      launchArgs: [opts.appRoot],
      cwd: opts.appRoot,
      isPortable: false,
    };
  }

  const fallback: ResolvedAppLaunchTarget = {
    executablePath: opts.executablePath,
    launchArgs: [],
    cwd: path.dirname(opts.executablePath),
    isPortable: false,
  };

  const platform = opts.platform ?? process.platform;
  if (platform !== 'win32') return fallback;

  const env = opts.env ?? process.env;
  const portableFileRaw = (env.PORTABLE_EXECUTABLE_FILE || '').trim();
  const portableDirRaw = (env.PORTABLE_EXECUTABLE_DIR || '').trim();
  const portableAppRaw = (env.PORTABLE_EXECUTABLE_APP_FILENAME || '').trim();
  if (!portableFileRaw || !portableAppRaw || !path.isAbsolute(portableFileRaw) || !/\.exe$/i.test(portableFileRaw)) {
    return fallback;
  }

  try {
    if (!fs.existsSync(portableFileRaw) || !fs.statSync(portableFileRaw).isFile()) return fallback;
  } catch {
    return fallback;
  }

  const resolvedPortable = canonicalPath(portableFileRaw);
  const resolvedExec = canonicalPath(opts.executablePath);
  if (resolvedPortable.toLowerCase() === resolvedExec.toLowerCase()) return fallback;

  if (portableDirRaw) {
    if (canonicalPath(portableDirRaw).toLowerCase() !== path.dirname(resolvedPortable).toLowerCase()) {
      return fallback;
    }
  }

  // Verify the inherited portable env belongs to THIS app (not a portable peer that spawned us)
  const innerBase = path.basename(resolvedExec, path.extname(resolvedExec)).toLowerCase();
  const portableAppNorm = portableAppRaw.replace(/\.exe$/i, '').toLowerCase();
  const allowedNames = new Set(
    [innerBase, opts.appName.trim().toLowerCase(), opts.appId.trim().toLowerCase()].filter(Boolean)
  );
  if (!allowedNames.has(portableAppNorm)) {
    return fallback;
  }

  // NSIS portable wrappers always extract the inner exe under Windows TEMP (never permanent install dirs)
  const tempRoots = [env.TEMP, env.TMP, os.tmpdir(), ...(opts.tempDirs || [])].filter(
    (d): d is string => typeof d === 'string' && d.trim().length > 0
  );
  if (!tempRoots.some((root) => isSubPathWin(root, resolvedExec))) {
    return fallback;
  }

  return {
    executablePath: resolvedPortable,
    launchArgs: [],
    cwd: path.dirname(resolvedPortable),
    isPortable: true,
  };
}

export function writeInstallRecord(
  registryDir: string,
  record: Omit<SuiteInstallRecord, 'protocol' | 'updatedAt'>
): SuiteInstallRecord {
  assertValidAppId(record.id);
  const persistedIconPath = record.iconPath ? persistAppIcon(registryDir, record.id, record.iconPath) : '';
  const full: SuiteInstallRecord = {
    protocol: INKSUITE_PROTOCOL,
    ...record,
    iconPath: persistedIconPath,
    updatedAt: Date.now(),
  };
  writeJsonAtomic(installFilePath(registryDir, record.id), full);
  return full;
}

function isRealDirectory(dirPath: string): boolean {
  if (!dirPath || !path.isAbsolute(dirPath)) return false;
  // Electron patches fs.statSync inside .asar to report isDirectory()=true,
  // yet OS process spawn (CreateProcess/exec) cannot use an .asar archive as cwd.
  if (/(?:^|[\\/])[^\\/]+\.asar(?:$|[\\/])/i.test(dirPath)) return false;
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

export function readInstallRecord(registryDir: string, id: string): SuiteInstallRecord | null {
  try {
    assertValidAppId(id);
    const file = installFilePath(registryDir, id);
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<SuiteInstallRecord>;
    if (
      !raw ||
      raw.protocol !== INKSUITE_PROTOCOL ||
      raw.id !== id ||
      typeof raw.name !== 'string' ||
      !raw.name.trim() ||
      typeof raw.executablePath !== 'string' ||
      !path.isAbsolute(raw.executablePath) ||
      !fs.existsSync(raw.executablePath)
    ) {
      return null;
    }
    const args = Array.isArray(raw.launchArgs)
      ? raw.launchArgs.filter((a): a is string => typeof a === 'string')
      : [];
    // If launched via dev Electron (`electron.exe <appDir>`), verify the app directory still exists
    if (args.length > 0 && path.isAbsolute(args[0]) && !fs.existsSync(args[0])) {
      return null;
    }
    const cwd =
      typeof raw.cwd === 'string' && isRealDirectory(raw.cwd)
        ? raw.cwd
        : path.dirname(raw.executablePath);
    return {
      protocol: INKSUITE_PROTOCOL,
      id,
      name: raw.name.trim(),
      nameEn: typeof raw.nameEn === 'string' && raw.nameEn.trim() ? raw.nameEn.trim() : raw.name.trim(),
      version: typeof raw.version === 'string' ? raw.version : '0.0.0',
      executablePath: raw.executablePath,
      launchArgs: args,
      cwd,
      iconPath: typeof raw.iconPath === 'string' && path.isAbsolute(raw.iconPath) ? raw.iconPath : '',
      capabilities: Array.isArray(raw.capabilities)
        ? raw.capabilities.filter((c): c is string => typeof c === 'string')
        : [],
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

export function readRuntimeRecord(registryDir: string, id: string): SuiteRuntimeRecord | null {
  try {
    assertValidAppId(id);
    const file = runtimeFilePath(registryDir, id);
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<SuiteRuntimeRecord>;
    if (
      !raw ||
      raw.protocol !== INKSUITE_PROTOCOL ||
      raw.id !== id ||
      typeof raw.pid !== 'number' ||
      typeof raw.port !== 'number' ||
      raw.port <= 0 ||
      raw.port > 65535 ||
      typeof raw.token !== 'string' ||
      raw.token.length < 32
    ) {
      return null;
    }
    if (!isPidAlive(raw.pid)) return null;
    return {
      protocol: INKSUITE_PROTOCOL,
      id,
      pid: raw.pid,
      port: raw.port,
      token: raw.token,
      startedAt: typeof raw.startedAt === 'number' ? raw.startedAt : 0,
      theme: raw.theme === 'dark' ? 'dark' : raw.theme === 'light' ? 'light' : undefined,
      stylePreset: raw.stylePreset === 'craft' ? 'craft' : raw.stylePreset === 'swiss' ? 'swiss' : undefined,
      inboxDir: typeof raw.inboxDir === 'string' ? raw.inboxDir : undefined,
    };
  } catch {
    return null;
  }
}

export function readIconDataUrl(iconPath: string): string | null {
  try {
    if (!iconPath || !path.isAbsolute(iconPath) || !fs.existsSync(iconPath)) return null;
    const stat = fs.statSync(iconPath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_ICON_BYTES) return null;
    const ext = path.extname(iconPath).toLowerCase();
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.webp'
          ? 'image/webp'
          : ext === '.svg'
            ? 'image/svg+xml'
            : null;
    if (!mime) return null;
    const b64 = fs.readFileSync(iconPath).toString('base64');
    return `data:${mime};base64,${b64}`;
  } catch {
    return null;
  }
}

export function discoverPeer(registryDir: string, peerId: string): SuitePeerInfo | null {
  const install = readInstallRecord(registryDir, peerId);
  if (!install) return null;
  const runtime = readRuntimeRecord(registryDir, peerId);
  return {
    id: install.id,
    name: install.name,
    nameEn: install.nameEn,
    version: install.version,
    capabilities: install.capabilities,
    iconDataUrl: readIconDataUrl(install.iconPath),
    running: Boolean(runtime),
  };
}

function timingSafeBearerMatch(header: string | undefined, expectedToken: string): boolean {
  if (!header || !header.startsWith('Bearer ')) return false;
  const provided = Buffer.from(header.slice(7), 'utf8');
  const expected = Buffer.from(expectedToken, 'utf8');
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        settled = true;
        req.pause();
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload'), { statusCode: 400 }));
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

export interface SuiteServerHandlers {
  getHealth: () => Record<string, unknown>;
  onActivate: (req: SuiteActivateRequest) => Promise<Record<string, unknown>> | Record<string, unknown>;
  onNotify?: (req: SuiteNotifyRequest) => Promise<void> | void;
  onSaveVersion?: (req: SuiteSaveVersionRequest) => Promise<Record<string, unknown>> | Record<string, unknown>;
  onArchiveChat?: (req: SuiteArchiveChatRequest) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

export interface SuiteBridgeHandle {
  port: number;
  token: string;
  updateRuntimeMeta: (patch: Partial<Pick<SuiteRuntimeRecord, 'theme' | 'stylePreset' | 'inboxDir'>>) => void;
  close: () => Promise<void>;
}

export async function startSuiteBridgeServer(
  registryDir: string,
  appId: string,
  initialMeta: Partial<Pick<SuiteRuntimeRecord, 'theme' | 'stylePreset' | 'inboxDir'>>,
  handlers: SuiteServerHandlers
): Promise<SuiteBridgeHandle> {
  assertValidAppId(appId);
  const token = crypto.randomBytes(32).toString('hex');
  const startedAt = Date.now();
  let runtimeMeta = { ...initialMeta };

  const server = http.createServer(async (req, res) => {
    const sendJson = (statusCode: number, body: unknown) => {
      const payload = JSON.stringify(body);
      res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'close',
      });
      res.end(payload);
    };

    // Block browser cross-origin / DNS-rebinding attempts
    if (req.headers.origin) {
      sendJson(403, { ok: false, error: 'Cross-origin requests are forbidden' });
      return;
    }

    if (!timingSafeBearerMatch(req.headers.authorization, token)) {
      sendJson(401, { ok: false, error: 'Unauthorized' });
      return;
    }

    const urlPath = (req.url || '/').split('?')[0];
    try {
      if (req.method === 'GET' && urlPath === '/health') {
        sendJson(200, { ok: true, id: appId, pid: process.pid, ...handlers.getHealth() });
        return;
      }

      if (req.method !== 'POST') {
        sendJson(405, { ok: false, error: 'Method not allowed' });
        return;
      }

      const body = (await readJsonBody(req)) as Record<string, unknown>;
      if (urlPath === '/activate') {
        const result = await handlers.onActivate(body as unknown as SuiteActivateRequest);
        sendJson(200, { ok: true, ...result });
        return;
      }
      if (urlPath === '/notify' && handlers.onNotify) {
        await handlers.onNotify(body as unknown as SuiteNotifyRequest);
        sendJson(200, { ok: true });
        return;
      }
      if (urlPath === '/save-version' && handlers.onSaveVersion) {
        const result = await handlers.onSaveVersion(body as unknown as SuiteSaveVersionRequest);
        sendJson(200, { ok: true, ...result });
        return;
      }
      if (urlPath === '/archive-chat' && handlers.onArchiveChat) {
        const result = await handlers.onArchiveChat(body as unknown as SuiteArchiveChatRequest);
        sendJson(200, { ok: true, ...result });
        return;
      }

      sendJson(404, { ok: false, error: 'Not found' });
    } catch (err: unknown) {
      const statusCode = typeof (err as { statusCode?: number })?.statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
      const message = err instanceof Error ? err.message : 'Internal bridge error';
      sendJson(statusCode, { ok: false, error: message });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  if (!port) throw new Error('Failed to bind InkSuite bridge port');

  const rtFile = runtimeFilePath(registryDir, appId);
  const persistRuntime = () => {
    const record: SuiteRuntimeRecord = {
      protocol: INKSUITE_PROTOCOL,
      id: appId,
      pid: process.pid,
      port,
      token,
      startedAt,
      ...runtimeMeta,
    };
    writeJsonAtomic(rtFile, record);
  };
  persistRuntime();

  return {
    port,
    token,
    updateRuntimeMeta(patch) {
      runtimeMeta = { ...runtimeMeta, ...patch };
      try {
        persistRuntime();
      } catch {
        // ignore transient write failure
      }
    },
    async close() {
      // Only remove runtime file if it still belongs to this process & token
      try {
        if (fs.existsSync(rtFile)) {
          const cur = JSON.parse(fs.readFileSync(rtFile, 'utf8')) as Partial<SuiteRuntimeRecord>;
          if (cur.pid === process.pid && cur.token === token) {
            fs.unlinkSync(rtFile);
          }
        }
      } catch {
        // ignore cleanup error
      }
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export function requestPeerEndpoint<T = Record<string, unknown>>(
  runtime: SuiteRuntimeRecord,
  method: 'GET' | 'POST',
  endpoint: string,
  body?: unknown,
  timeoutMs = 3000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const req = http.request(
      {
        host: '127.0.0.1',
        port: runtime.port,
        path: endpoint,
        method,
        agent: false,
        timeout: timeoutMs,
        headers: {
          Authorization: `Bearer ${runtime.token}`,
          Connection: 'close',
          ...(payload !== undefined
            ? {
                'Content-Type': 'application/json; charset=utf-8',
                'Content-Length': Buffer.byteLength(payload),
              }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: Record<string, unknown> = {};
          try {
            parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
          } catch {
            // fallback
          }
          if ((res.statusCode || 500) >= 200 && (res.statusCode || 500) < 300) {
            resolve(parsed as T);
          } else {
            reject(new Error(String(parsed.error || `Peer request failed (${res.statusCode})`)));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Peer request timed out'));
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

export async function pingPeerRuntime(registryDir: string, peerId: string): Promise<SuiteRuntimeRecord | null> {
  const rt = readRuntimeRecord(registryDir, peerId);
  if (!rt) return null;
  try {
    const res = await requestPeerEndpoint<{ ok?: boolean; id?: string }>(rt, 'GET', '/health', undefined, 700);
    return res?.ok && res.id === peerId ? rt : null;
  } catch {
    return null;
  }
}

export async function ensurePeerRunning(
  registryDir: string,
  peerId: string,
  opts?: { waitTimeoutMs?: number }
): Promise<SuiteRuntimeRecord> {
  const existing = await pingPeerRuntime(registryDir, peerId);
  if (existing) return existing;

  const install = readInstallRecord(registryDir, peerId);
  if (!install) {
    throw new Error(`未检测到已安装的配套应用（${peerId}）`);
  }

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  // Clear NSIS portable wrapper env vars so a portable caller never pollutes an installed/portable peer
  delete env.PORTABLE_EXECUTABLE_FILE;
  delete env.PORTABLE_EXECUTABLE_DIR;
  delete env.PORTABLE_EXECUTABLE_APP_FILENAME;
  if (registryDir) env.INKSUITE_REGISTRY_DIR = registryDir;

  const safeCwd = isRealDirectory(install.cwd) ? install.cwd : path.dirname(install.executablePath);
  const spawnState: { error: Error | null } = { error: null };
  const child = spawn(install.executablePath, [...install.launchArgs, '--inksuite-handoff'], {
    cwd: safeCwd,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    env,
  });
  child.once('error', (err) => {
    spawnState.error = err;
  });
  child.unref();

  const deadline = Date.now() + (opts?.waitTimeoutMs ?? 25000);
  while (Date.now() < deadline) {
    if (spawnState.error) {
      throw new Error(`启动「${install.name}」失败：${spawnState.error.message}`);
    }
    await new Promise((r) => setTimeout(r, 140));
    const live = await pingPeerRuntime(registryDir, peerId);
    if (live) return live;
  }
  if (spawnState.error) {
    throw new Error(`启动「${install.name}」失败：${spawnState.error.message}`);
  }
  throw new Error(`启动「${install.name}」超时，请检查安装路径是否有效`);
}

export async function activatePeer(
  registryDir: string,
  peerId: string,
  request: SuiteActivateRequest
): Promise<Record<string, unknown>> {
  const runtime = await ensurePeerRunning(registryDir, peerId);
  return requestPeerEndpoint(runtime, 'POST', '/activate', request, 4000);
}

export async function notifyPeerIfRunning(
  registryDir: string,
  peerId: string,
  request: SuiteNotifyRequest
): Promise<boolean> {
  const runtime = await pingPeerRuntime(registryDir, peerId);
  if (!runtime) return false;
  try {
    await requestPeerEndpoint(runtime, 'POST', '/notify', request, 1500);
    return true;
  } catch {
    return false;
  }
}

export function watchPeerInstall(
  registryDir: string,
  peerId: string,
  onChange: (peer: SuitePeerInfo | null) => void
): () => void {
  fs.mkdirSync(registryDir, { recursive: true });
  let lastKey = '';
  let timer: NodeJS.Timeout | null = null;

  const emit = () => {
    const info = discoverPeer(registryDir, peerId);
    const key = info
      ? `${info.id}:${info.version}:${info.running}:${info.iconDataUrl ? info.iconDataUrl.length : 0}`
      : 'null';
    if (key !== lastKey) {
      lastKey = key;
      onChange(info);
    }
  };

  let watcher: fs.FSWatcher | null = null;
  try {
    watcher = fs.watch(registryDir, () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(emit, 150);
    });
    watcher.on('error', () => {
      // Ignore transient watcher errors
    });
  } catch {
    // Fallback cleanly if fs.watch fails
  }

  return () => {
    if (timer) clearTimeout(timer);
    try {
      watcher?.close();
    } catch {
      // ignore
    }
  };
}
