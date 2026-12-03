import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import {
  ActiveLicenseSession,
  IntegrationConfigView,
  LicensePlan,
  LicenseRecord,
  LicenseStatus,
} from '../src/types';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const LICENSE_STORE_PATH = path.resolve(DATA_DIR, 'licenses.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Runtime fallback secret is persisted inside gitignored data/licenses.json on first run
const FALLBACK_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

interface StoredIntegrationConfig {
  mode: 'local' | 'remote';
  remoteVerifyUrl: string;
  remoteApiKey?: string;
  webhookCallbackUrl: string;
  portalUrl?: string;
  contactWhatsapp?: string;
  contactTiktok?: string;
  announcement?: string;
}

interface LicenseStoreSchema {
  sessionSecret?: string;
  adminPassHash?: string;
  integrationApiKeyHash: string;
  integrationKeyPreview: string;
  integrationConfig: StoredIntegrationConfig;
  licenses: LicenseRecord[];
}

export interface AdminTokenPayload {
  role: 'admin';
  exp: number;
}

export interface LicenseTokenPayload {
  role: 'license';
  licenseId: string;
  key: string;
  deviceId: string;
  mode: 'local' | 'remote';
  remoteSession?: ActiveLicenseSession;
  exp: number;
}

function hashSha256(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex');
}

function hashPasswordScrypt(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordScrypt(passcode: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(passcode, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateIntegrationKey(): { rawKey: string; hash: string; preview: string } {
  const rawKey = `LP-INT-${crypto.randomBytes(16).toString('hex').toUpperCase()}`;
  return {
    rawKey,
    hash: hashSha256(rawKey),
    preview: `${rawKey.slice(0, 10)}••••${rawKey.slice(-4)}`,
  };
}

function loadStore(): LicenseStoreSchema {
  if (fs.existsSync(LICENSE_STORE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(LICENSE_STORE_PATH, 'utf-8')) as LicenseStoreSchema;
      if (parsed && Array.isArray(parsed.licenses)) {
        if (!parsed.sessionSecret) {
          parsed.sessionSecret = crypto.randomBytes(32).toString('hex');
          fs.writeFileSync(LICENSE_STORE_PATH, JSON.stringify(parsed, null, 2), 'utf-8');
        }
        return parsed;
      }
    } catch {
      // fall through to fresh store
    }
  }

  const initKey = generateIntegrationKey();
  const initial: LicenseStoreSchema = {
    sessionSecret: crypto.randomBytes(32).toString('hex'),
    integrationApiKeyHash: initKey.hash,
    integrationKeyPreview: initKey.preview,
    integrationConfig: {
      mode: 'local',
      remoteVerifyUrl: 'https://limopancer.com/reels/api/integration/licenses/verify',
      webhookCallbackUrl: '',
      portalUrl: 'https://limopancer.com',
      contactWhatsapp: 'https://wa.me/6281234567890?text=Halo%20Admin%2C%20saya%20ingin%20sewa%20lisensi%20ReelsCutter',
      contactTiktok: 'https://www.tiktok.com/@limopancer',
    },
    licenses: [],
  };
  fs.writeFileSync(LICENSE_STORE_PATH, JSON.stringify(initial, null, 2), 'utf-8');
  return initial;
}

let store: LicenseStoreSchema = loadStore();

function getSessionSecret(): string {
  return process.env.LICENSE_SESSION_SECRET || store.sessionSecret || FALLBACK_EPHEMERAL_SECRET;
}

function saveStore(): void {
  const tmpPath = `${LICENSE_STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf-8');
  fs.renameSync(tmpPath, LICENSE_STORE_PATH);
}

function todayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function refreshLicenseComputedFields(lic: LicenseRecord): LicenseRecord {
  const today = todayDateKey();
  if (lic.usageDate !== today) {
    lic.usageDate = today;
    lic.usageCountToday = 0;
  }
  if (lic.status === 'active' && lic.expiresAt && new Date(lic.expiresAt).getTime() <= Date.now()) {
    lic.status = 'expired';
  }
  return lic;
}

function computeDaysRemaining(expiresAt?: string, durationDays = 30): number {
  if (!expiresAt) return durationDays;
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  return Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
}

export function generateLicenseKeyString(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const block = () =>
    Array.from(crypto.randomBytes(4))
      .map((b) => chars[b % chars.length])
      .join('');
  return `RC-${block()}-${block()}-${block()}`;
}

export function signToken(payload: object, ttlSeconds: number): string {
  const fullPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken<T extends { exp: number }>(token: string): T | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  if (!timingSafeEqualString(sig, expectedSig)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as T;
    if (!decoded || typeof decoded.exp !== 'number') return null;
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function signMediaAccess(jobId: string, licenseId: string): { sig: string; exp: number } {
  const exp = Math.floor(Date.now() / 1000) + 7200; // 2 hours
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${jobId}:${licenseId}:${exp}`)
    .digest('hex');
  return { sig, exp };
}

export function verifyMediaAccess(jobId: string, licenseId: string, sig: string, exp: number): boolean {
  if (!sig || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${jobId}:${licenseId}:${exp}`)
    .digest('hex');
  return timingSafeEqualString(sig, expected);
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) {
    return true;
  }
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  const parts = normalized.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  const [a, b] = parts;
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export async function validateSafeIntegrationUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('URL integrasi jarak jauh wajib menggunakan protokol HTTPS.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname === 'localhost' || net.isIP(hostname) !== 0) {
    throw new Error('Hostname server integrasi tidak valid.');
  }
  const resolved = await dns.lookup(hostname, { all: true });
  if (!resolved.length || resolved.some((r) => isPrivateOrLoopbackIp(r.address))) {
    throw new Error('Alamat IP server integrasi ditolak demi keamanan.');
  }
  return parsed;
}

// --- Admin Authentication ---

export function getAdminAuthStatus(): { needsSetup: boolean; envOverride: boolean } {
  const envPass = (process.env.ADMIN_PASSCODE || '').trim();
  if (envPass.length > 0) {
    return { needsSetup: false, envOverride: true };
  }
  return {
    needsSetup: !store.adminPassHash,
    envOverride: false,
  };
}

export function claimAdminPasscode(passcode: string): string {
  const envPass = (process.env.ADMIN_PASSCODE || '').trim();
  if (envPass.length > 0 || store.adminPassHash) {
    throw new Error('Password admin sudah dikonfigurasi.');
  }
  const trimmed = passcode.trim();
  if (trimmed.length < 6) {
    throw new Error('Password admin minimal 6 karakter.');
  }
  store.adminPassHash = hashPasswordScrypt(trimmed);
  saveStore();
  return signToken({ role: 'admin' }, 60 * 60 * 12);
}

export function loginAdmin(passcode: string): string {
  const trimmed = passcode.trim();
  const envPass = (process.env.ADMIN_PASSCODE || '').trim();

  if (envPass.length > 0) {
    if (!timingSafeEqualString(trimmed, envPass)) {
      throw new Error('Password admin salah.');
    }
    return signToken({ role: 'admin' }, 60 * 60 * 12);
  }

  if (!store.adminPassHash) {
    throw new Error('Password admin belum dibuat. Silakan atur password pertama kali.');
  }

  if (!verifyPasswordScrypt(trimmed, store.adminPassHash)) {
    throw new Error('Password admin salah.');
  }

  return signToken({ role: 'admin' }, 60 * 60 * 12);
}

// --- License CRUD & 1-User-1-Key Activation ---

function sanitizePublicHttpUrl(raw: string | undefined, fallback: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Allow plain WhatsApp phone digits like 6281234567890
    if (/^[0-9+]{8,18}$/.test(trimmed)) {
      const digits = trimmed.replace(/\D/g, '');
      return `https://wa.me/${digits}?text=Halo%20Admin%2C%20saya%20ingin%20sewa%20lisensi%20ReelsCutter`;
    }
    // Allow TikTok handle like @limopancer
    if (/^@[a-zA-Z0-9._]{2,32}$/.test(trimmed)) {
      return `https://www.tiktok.com/${trimmed}`;
    }
  }
  return fallback;
}

export function getPublicLicenseInfo() {
  return {
    brand: 'ReelsCutter',
    poweredBy: 'limopancer.com',
    mode: store.integrationConfig.mode,
    portalUrl: store.integrationConfig.portalUrl || 'https://limopancer.com',
    contactWhatsapp:
      store.integrationConfig.contactWhatsapp ??
      'https://wa.me/6281234567890?text=Halo%20Admin%2C%20saya%20ingin%20sewa%20lisensi%20ReelsCutter',
    contactTiktok:
      store.integrationConfig.contactTiktok ?? 'https://www.tiktok.com/@limopancer',
    announcement: store.integrationConfig.announcement || '',
  };
}

let cachedRemotePublicInfo: { fetchedAt: number; data: Partial<ReturnType<typeof getPublicLicenseInfo>> } | null = null;

export async function getPublicLicenseInfoAsync() {
  const local = getPublicLicenseInfo();
  if (local.mode !== 'remote' || !store.integrationConfig.remoteVerifyUrl) {
    return local;
  }
  const now = Date.now();
  if (cachedRemotePublicInfo && now - cachedRemotePublicInfo.fetchedAt < 15000) {
    return { ...local, ...cachedRemotePublicInfo.data };
  }
  try {
    const rawVerify = store.integrationConfig.remoteVerifyUrl.trim();
    const derivedPublicUrl = rawVerify.includes('route=/api/integration/licenses/verify')
      ? rawVerify.replace('route=/api/integration/licenses/verify', 'route=/api/license/public-info')
      : rawVerify.replace(/\/api\/integration\/licenses\/verify\/?$/i, '/api/license/public-info');
    const safeUrl = await validateSafeIntegrationUrl(derivedPublicUrl);
    const resp = await fetch(safeUrl.toString(), {
      signal: AbortSignal.timeout(2500),
    });
    if (resp.ok) {
      const remote = (await resp.json()) as Partial<ReturnType<typeof getPublicLicenseInfo>>;
      const merged: Partial<ReturnType<typeof getPublicLicenseInfo>> = {};
      if (typeof remote.portalUrl === 'string' && remote.portalUrl) {
        merged.portalUrl = sanitizePublicHttpUrl(remote.portalUrl, local.portalUrl);
      }
      if (typeof remote.contactWhatsapp === 'string') {
        merged.contactWhatsapp = sanitizePublicHttpUrl(remote.contactWhatsapp, '');
      }
      if (typeof remote.contactTiktok === 'string') {
        merged.contactTiktok = sanitizePublicHttpUrl(remote.contactTiktok, '');
      }
      if (typeof remote.announcement === 'string') {
        merged.announcement = remote.announcement.trim().slice(0, 400);
      }
      cachedRemotePublicInfo = { fetchedAt: now, data: merged };
      return { ...local, ...merged };
    }
  } catch {
    // Fallback gracefully to local settings when remote panel is unreachable
  }
  return local;
}

export function listAllLicenses(): LicenseRecord[] {
  let dirty = false;
  const list = store.licenses.map((lic) => {
    const prevStatus = lic.status;
    const prevDate = lic.usageDate;
    const updated = refreshLicenseComputedFields(lic);
    if (updated.status !== prevStatus || updated.usageDate !== prevDate) {
      dirty = true;
    }
    return updated;
  });
  if (dirty) saveStore();
  return [...list].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export function getIntegrationConfigView(): IntegrationConfigView {
  return {
    mode: store.integrationConfig.mode,
    remoteVerifyUrl: store.integrationConfig.remoteVerifyUrl,
    remoteApiKeyConfigured: Boolean(store.integrationConfig.remoteApiKey),
    integrationKeyPreview: store.integrationKeyPreview,
    webhookCallbackUrl: store.integrationConfig.webhookCallbackUrl || '',
    portalUrl: store.integrationConfig.portalUrl || 'https://limopancer.com',
    contactWhatsapp:
      store.integrationConfig.contactWhatsapp ??
      'https://wa.me/6281234567890?text=Halo%20Admin%2C%20saya%20ingin%20sewa%20lisensi%20ReelsCutter',
    contactTiktok:
      store.integrationConfig.contactTiktok ?? 'https://www.tiktok.com/@limopancer',
    announcement: store.integrationConfig.announcement || '',
  };
}

export async function updateIntegrationSettings(params: {
  mode?: 'local' | 'remote';
  remoteVerifyUrl?: string;
  remoteApiKey?: string;
  webhookCallbackUrl?: string;
  portalUrl?: string;
  contactWhatsapp?: string;
  contactTiktok?: string;
  announcement?: string;
  regenerateKey?: boolean;
}): Promise<{ config: IntegrationConfigView; newlyGeneratedKey?: string }> {
  if (params.mode === 'remote') {
    const targetUrl = (params.remoteVerifyUrl ?? store.integrationConfig.remoteVerifyUrl).trim();
    await validateSafeIntegrationUrl(targetUrl);
    store.integrationConfig.mode = 'remote';
    store.integrationConfig.remoteVerifyUrl = targetUrl;
  } else if (params.mode === 'local') {
    store.integrationConfig.mode = 'local';
  }

  if (typeof params.remoteVerifyUrl === 'string' && params.remoteVerifyUrl.trim()) {
    const trimmedVerify = params.remoteVerifyUrl.trim();
    if (params.mode === 'remote' || trimmedVerify !== store.integrationConfig.remoteVerifyUrl) {
      await validateSafeIntegrationUrl(trimmedVerify);
    }
    store.integrationConfig.remoteVerifyUrl = trimmedVerify;
  }

  if (typeof params.remoteApiKey === 'string' && params.remoteApiKey.trim()) {
    store.integrationConfig.remoteApiKey = params.remoteApiKey.trim();
  }

  if (typeof params.webhookCallbackUrl === 'string') {
    const trimmedWebhook = params.webhookCallbackUrl.trim();
    if (trimmedWebhook) {
      await validateSafeIntegrationUrl(trimmedWebhook);
    }
    store.integrationConfig.webhookCallbackUrl = trimmedWebhook;
  }

  if (typeof params.portalUrl === 'string') {
    store.integrationConfig.portalUrl = sanitizePublicHttpUrl(
      params.portalUrl,
      'https://limopancer.com'
    );
  }
  if (typeof params.contactWhatsapp === 'string') {
    store.integrationConfig.contactWhatsapp = sanitizePublicHttpUrl(
      params.contactWhatsapp,
      ''
    );
  }
  if (typeof params.contactTiktok === 'string') {
    store.integrationConfig.contactTiktok = sanitizePublicHttpUrl(
      params.contactTiktok,
      ''
    );
  }
  if (typeof params.announcement === 'string') {
    store.integrationConfig.announcement = params.announcement.trim().slice(0, 400);
  }

  let newlyGeneratedKey: string | undefined;
  if (params.regenerateKey) {
    const next = generateIntegrationKey();
    store.integrationApiKeyHash = next.hash;
    store.integrationKeyPreview = next.preview;
    newlyGeneratedKey = next.rawKey;
  }

  saveStore();
  return {
    config: getIntegrationConfigView(),
    newlyGeneratedKey,
  };
}

export function verifyIntegrationApiKey(rawKey: string | undefined): boolean {
  if (!rawKey) return false;
  const candidateHash = hashSha256(rawKey.trim());
  return timingSafeEqualString(candidateHash, store.integrationApiKeyHash);
}

export function createLicense(params: {
  customerName: string;
  customerContact?: string;
  customKey?: string;
  plan: LicensePlan;
  durationDays: number;
  dailyLimit: number;
  notes?: string;
}): LicenseRecord {
  const durationDays = Math.min(3650, Math.max(1, Math.round(params.durationDays || 30)));
  const dailyLimit = Math.min(1000, Math.max(0, Math.round(params.dailyLimit ?? 0)));

  let finalKey = '';
  const rawCustom = (params.customKey || '').trim().toUpperCase();
  if (rawCustom.length > 0) {
    if (!/^[A-Z0-9_-]{3,40}$/.test(rawCustom)) {
      throw new Error(
        'Kode lisensi manual minimal 3 karakter dan hanya boleh huruf, angka, "-" atau "_".'
      );
    }
    if (store.licenses.some((l) => l.key.toUpperCase() === rawCustom)) {
      throw new Error(`Kode lisensi "${rawCustom}" sudah terdaftar. Gunakan kode lain.`);
    }
    finalKey = rawCustom;
  } else {
    finalKey = generateLicenseKeyString();
    while (store.licenses.some((l) => l.key.toUpperCase() === finalKey)) {
      finalKey = generateLicenseKeyString();
    }
  }

  const record: LicenseRecord = {
    id: crypto.randomUUID(),
    key: finalKey,
    customerName: (params.customerName || 'Penyewa ReelsCutter').trim().slice(0, 80),
    customerContact: params.customerContact?.trim().slice(0, 80) || undefined,
    plan: params.plan || 'monthly',
    durationDays,
    dailyLimit,
    status: 'active',
    createdAt: new Date().toISOString(),
    usageDate: todayDateKey(),
    usageCountToday: 0,
    totalJobsRun: 0,
    notes: params.notes?.trim().slice(0, 200) || undefined,
  };

  store.licenses.unshift(record);
  saveStore();
  return record;
}

export function updateLicenseByAdmin(
  id: string,
  action: {
    type:
      | 'extend'
      | 'set-days'
      | 'reset-device'
      | 'suspend'
      | 'activate'
      | 'revoke'
      | 'edit'
      | 'reset-quota';
    extraDays?: number;
    customerName?: string;
    customerContact?: string;
    dailyLimit?: number;
    resetQuota?: boolean;
    notes?: string;
  }
): LicenseRecord {
  const lic = store.licenses.find((l) => l.id === id);
  if (!lic) {
    throw new Error('Lisensi tidak ditemukan.');
  }

  refreshLicenseComputedFields(lic);

  switch (action.type) {
    case 'extend': {
      const days = Math.min(3650, Math.max(1, Math.round(action.extraDays || 30)));
      const baseTime =
        lic.expiresAt && new Date(lic.expiresAt).getTime() > Date.now()
          ? new Date(lic.expiresAt).getTime()
          : Date.now();
      lic.expiresAt = new Date(baseTime + days * 24 * 60 * 60 * 1000).toISOString();
      lic.durationDays += days;
      if (lic.status === 'expired') lic.status = 'active';
      break;
    }
    case 'set-days': {
      const days = Math.min(3650, Math.max(1, Math.round(action.extraDays || 30)));
      lic.durationDays = days;
      if (lic.activatedAt) {
        lic.expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
      }
      if (lic.status === 'expired') lic.status = 'active';
      break;
    }
    case 'reset-device': {
      lic.boundDeviceId = undefined;
      lic.boundDeviceLabel = undefined;
      break;
    }
    case 'reset-quota': {
      lic.usageDate = todayDateKey();
      lic.usageCountToday = 0;
      break;
    }
    case 'suspend': {
      lic.status = 'suspended';
      break;
    }
    case 'revoke': {
      lic.status = 'revoked';
      break;
    }
    case 'activate': {
      if (lic.expiresAt && new Date(lic.expiresAt).getTime() <= Date.now()) {
        throw new Error('Masa sewa sudah habis. Gunakan tombol Perpanjang terlebih dahulu.');
      }
      lic.status = 'active';
      break;
    }
    case 'edit': {
      if (typeof action.customerName === 'string' && action.customerName.trim()) {
        lic.customerName = action.customerName.trim().slice(0, 80);
      }
      if (typeof action.customerContact === 'string') {
        lic.customerContact = action.customerContact.trim().slice(0, 80) || undefined;
      }
      if (typeof action.dailyLimit === 'number' && Number.isFinite(action.dailyLimit)) {
        lic.dailyLimit = Math.min(1000, Math.max(0, Math.round(action.dailyLimit)));
      }
      if (action.resetQuota) {
        lic.usageDate = todayDateKey();
        lic.usageCountToday = 0;
      }
      if (typeof action.notes === 'string') {
        lic.notes = action.notes.trim().slice(0, 200) || undefined;
      }
      break;
    }
  }

  saveStore();
  return lic;
}

export function deleteLicenseByAdmin(id: string): boolean {
  const idx = store.licenses.findIndex((l) => l.id === id);
  if (idx === -1) return false;
  store.licenses.splice(idx, 1);
  saveStore();
  return true;
}

export function activateLicenseLocally(params: {
  licenseKey: string;
  deviceId: string;
  deviceLabel: string;
}): { token: string; session: ActiveLicenseSession; record: LicenseRecord } {
  const normalizedKey = params.licenseKey.trim().toUpperCase();
  const cleanDeviceId = params.deviceId.trim().slice(0, 128);
  const cleanLabel = (params.deviceLabel || 'Browser Perangkat').trim().slice(0, 80);

  if (!normalizedKey) {
    throw new Error('Masukkan kode lisensi Anda terlebih dahulu.');
  }
  if (!cleanDeviceId || cleanDeviceId.length < 8) {
    throw new Error('Identitas perangkat tidak valid.');
  }

  const lic = store.licenses.find((l) => l.key.toUpperCase() === normalizedKey);
  if (!lic) {
    throw new Error('Kode lisensi tidak terdaftar. Hubungi admin limopancer.com untuk menyewa lisensi resmi.');
  }

  refreshLicenseComputedFields(lic);

  if (lic.status === 'revoked') {
    throw new Error('Lisensi ini telah dicabut oleh admin limopancer.com.');
  }
  if (lic.status === 'suspended') {
    throw new Error('Lisensi sedang ditangguhkan sementara oleh admin.');
  }
  if (lic.status === 'expired') {
    saveStore();
    throw new Error('Masa sewa lisensi telah berakhir. Silakan perpanjang melalui admin.');
  }

  // Enforce 1 User 1 Key
  if (lic.boundDeviceId && lic.boundDeviceId !== cleanDeviceId) {
    throw new Error(
      `Lisensi ini sudah terkunci pada perangkat lain (${lic.boundDeviceLabel || 'Perangkat Terdaftar'}). Aturan 1 User 1 Key: hubungi admin limopancer.com untuk Reset Perangkat.`
    );
  }

  const now = new Date();
  if (!lic.activatedAt) {
    lic.activatedAt = now.toISOString();
    lic.expiresAt = new Date(
      now.getTime() + lic.durationDays * 24 * 60 * 60 * 1000
    ).toISOString();
  }

  lic.boundDeviceId = cleanDeviceId;
  lic.boundDeviceLabel = cleanLabel;
  lic.lastUsedAt = now.toISOString();
  saveStore();
  void dispatchIntegrationWebhook('license.activated', {
    id: lic.id,
    key: lic.key,
    customerName: lic.customerName,
    boundDeviceLabel: cleanLabel,
    activatedAt: lic.activatedAt,
    expiresAt: lic.expiresAt,
  });

  const expiresAt = lic.expiresAt || new Date(now.getTime() + 86400000).toISOString();
  const session: ActiveLicenseSession = {
    id: lic.id,
    key: lic.key,
    customerName: lic.customerName,
    plan: lic.plan,
    durationDays: lic.durationDays,
    expiresAt,
    daysRemaining: computeDaysRemaining(expiresAt, lic.durationDays),
    dailyLimit: lic.dailyLimit,
    usageCountToday: lic.usageCountToday,
    boundDeviceLabel: cleanLabel,
  };

  const token = signToken(
    {
      role: 'license',
      licenseId: lic.id,
      key: lic.key,
      deviceId: cleanDeviceId,
      mode: 'local',
    },
    60 * 60 * 24 * 30
  );

  return { token, session, record: lic };
}

async function dispatchIntegrationWebhook(
  event: string,
  payload: Record<string, unknown>
): Promise<void> {
  const rawUrl = store.integrationConfig.webhookCallbackUrl?.trim();
  if (!rawUrl) return;
  try {
    const safeUrl = await validateSafeIntegrationUrl(rawUrl);
    await fetch(safeUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(store.integrationConfig.remoteApiKey
          ? { 'X-Integration-Key': store.integrationConfig.remoteApiKey }
          : {}),
      },
      body: JSON.stringify({
        event,
        timestamp: new Date().toISOString(),
        data: payload,
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    // non-blocking webhook failure
  }
}

export async function activateLicenseWithMode(params: {
  licenseKey: string;
  deviceId: string;
  deviceLabel: string;
}): Promise<{ token: string; session: ActiveLicenseSession }> {
  if (store.integrationConfig.mode === 'remote') {
    const remoteUrl = await validateSafeIntegrationUrl(store.integrationConfig.remoteVerifyUrl);
    const resp = await fetch(remoteUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(store.integrationConfig.remoteApiKey
          ? { 'X-Integration-Key': store.integrationConfig.remoteApiKey }
          : {}),
      },
      body: JSON.stringify({
        licenseKey: params.licenseKey.trim().toUpperCase(),
        deviceId: params.deviceId,
        deviceLabel: params.deviceLabel,
      }),
      signal: AbortSignal.timeout(15000),
    });
    const data = (await resp.json()) as {
      valid?: boolean;
      error?: string;
      session?: ActiveLicenseSession;
    };
    if (!resp.ok || !data.valid || !data.session) {
      throw new Error(data.error || 'Verifikasi lisensi ke server pusat limopancer.com gagal.');
    }

    const token = signToken(
      {
        role: 'license',
        licenseId: data.session.id,
        key: data.session.key,
        deviceId: params.deviceId,
        mode: 'remote',
        remoteSession: data.session,
      },
      60 * 60 * 6
    );
    return { token, session: data.session };
  }

  const res = activateLicenseLocally(params);
  return { token: res.token, session: res.session };
}

export function validateActiveLicenseBearer(token: string): ActiveLicenseSession {
  const payload = verifyToken<LicenseTokenPayload>(token);
  if (!payload || payload.role !== 'license') {
    throw new Error('Sesi lisensi tidak valid atau kedaluwarsa. Silakan masukkan kode lisensi.');
  }

  if (payload.mode === 'remote' && payload.remoteSession) {
    if (new Date(payload.remoteSession.expiresAt).getTime() <= Date.now()) {
      throw new Error('Masa sewa lisensi Anda sudah berakhir.');
    }
    return payload.remoteSession;
  }

  const lic = store.licenses.find((l) => l.id === payload.licenseId);
  if (!lic) {
    throw new Error('Lisensi tidak ditemukan.');
  }
  refreshLicenseComputedFields(lic);
  if (lic.status !== 'active') {
    throw new Error(`Status lisensi saat ini: ${lic.status}.`);
  }
  if (lic.boundDeviceId && lic.boundDeviceId !== payload.deviceId) {
    throw new Error('Lisensi telah direset atau dipindahkan ke perangkat lain.');
  }

  const expiresAt = lic.expiresAt || new Date().toISOString();
  return {
    id: lic.id,
    key: lic.key,
    customerName: lic.customerName,
    plan: lic.plan,
    durationDays: lic.durationDays,
    expiresAt,
    daysRemaining: computeDaysRemaining(expiresAt, lic.durationDays),
    dailyLimit: lic.dailyLimit,
    usageCountToday: lic.usageCountToday,
    boundDeviceLabel: lic.boundDeviceLabel || 'Perangkat Aktif',
  };
}

export function recordLicenseJobUsage(licenseId: string): void {
  const lic = store.licenses.find((l) => l.id === licenseId);
  if (!lic) return;
  refreshLicenseComputedFields(lic);
  if (lic.dailyLimit > 0 && lic.usageCountToday >= lic.dailyLimit) {
    throw new Error(
      `Kuota harian tercapai (${lic.dailyLimit} video/hari). Silakan tunggu besok atau upgrade paket sewa.`
    );
  }
  lic.usageCountToday += 1;
  lic.totalJobsRun += 1;
  lic.lastUsedAt = new Date().toISOString();
  saveStore();
}
