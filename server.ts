import { ZipArchive } from 'archiver';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  activateLicenseLocally,
  activateLicenseWithMode,
  AdminTokenPayload,
  claimAdminPasscode,
  createLicense,
  deleteLicenseByAdmin,
  getAdminAuthStatus,
  getIntegrationConfigView,
  getPublicLicenseInfo,
  getPublicLicenseInfoAsync,
  listAllLicenses,
  loginAdmin,
  recordLicenseJobUsage,
  signMediaAccess,
  signToken,
  updateIntegrationSettings,
  updateLicenseByAdmin,
  validateActiveLicenseBearer,
  verifyIntegrationApiKey,
  verifyMediaAccess,
  verifyToken,
} from './server/licenseManager';
import {
  ExportPackageTarget,
  streamExportZipPackage,
} from './server/packageExporter';
import {
  createJobId,
  downloadMediaStream,
  extractFacebookVideoInfo,
  generateDemoVideo,
  processVideoPipeline,
  resolveSafeJobPath,
  STORAGE_ROOT,
  validateSafeFacebookOrCdnUrl,
} from './server/mediaProcessor';
import {
  LicensePlan,
  PipelineConfig,
  VideoJob,
  VocalMode,
  WatermarkPosition,
} from './src/types';

const PORT = 3000;
const UPLOAD_STAGE_DIR = path.resolve(STORAGE_ROOT, '_uploads');
if (!fs.existsSync(UPLOAD_STAGE_DIR)) {
  fs.mkdirSync(UPLOAD_STAGE_DIR, { recursive: true });
}

const upload = multer({
  dest: UPLOAD_STAGE_DIR,
  limits: {
    fileSize: 2500 * 1024 * 1024, // 2.5GB for multi-hour 3h+ videos
    files: 2,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (file.fieldname === 'videoFile') {
      const allowedVideo = ['.mp4', '.mov', '.webm', '.mkv', '.m4v'];
      if (!allowedVideo.includes(ext)) {
        cb(new Error('Format video tidak didukung. Gunakan MP4, MOV, WebM, atau MKV.'));
        return;
      }
      cb(null, true);
      return;
    }
    if (file.fieldname === 'watermarkLogo') {
      const allowedImg = ['.png', '.jpg', '.jpeg', '.webp'];
      if (!allowedImg.includes(ext)) {
        cb(new Error('Format logo watermark harus PNG, JPG, atau WebP.'));
        return;
      }
      cb(null, true);
      return;
    }
    cb(new Error('Field upload tidak dikenal.'));
  },
});

const JOBS_INDEX_PATH = path.resolve(STORAGE_ROOT, 'jobs_index.json');
const jobsStore = new Map<string, VideoJob>();

function persistJobsIndex(): void {
  try {
    const list = Array.from(jobsStore.values());
    fs.writeFileSync(JOBS_INDEX_PATH, JSON.stringify(list, null, 2), 'utf-8');
  } catch {
    // ignore index write error
  }
}

function loadJobsIndex(): void {
  try {
    if (!fs.existsSync(JOBS_INDEX_PATH)) return;
    const raw = fs.readFileSync(JOBS_INDEX_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as VideoJob[];
    if (!Array.isArray(parsed)) return;
    for (const job of parsed) {
      if (
        job.status === 'queued' ||
        job.status === 'downloading' ||
        job.status === 'analyzing' ||
        job.status === 'processing'
      ) {
        job.status = 'error';
        job.stepLabel = 'Pemrosesan terhenti karena server dimulai ulang.';
        job.errorMessage =
          'Server dimulai ulang saat pemrosesan berlangsung. Silakan proses ulang video.';
      }
      jobsStore.set(job.id, job);
    }
  } catch {
    // ignore corrupt index
  }
}

loadJobsIndex();

function updateJob(jobId: string, patch: Partial<VideoJob>): void {
  const existing = jobsStore.get(jobId);
  if (!existing) return;
  const updated = { ...existing, ...patch };
  jobsStore.set(jobId, updated);
  if (patch.status || patch.segments || patch.metadata) {
    persistJobsIndex();
  }
}

function safeUnlink(filePath?: string): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup error
  }
}

function sanitizeConfigFromBody(body: Record<string, unknown>): PipelineConfig {
  const rawSource = String(body.sourceType || 'facebook');
  const sourceType =
    rawSource === 'upload' || rawSource === 'demo' ? rawSource : 'facebook';

  const autoCut = body.autoCut !== 'false' && body.autoCut !== false;
  const rawMinutes = Number(body.cutIntervalMinutes ?? 15);
  const rawSeconds = Number(body.cutIntervalSeconds ?? rawMinutes * 60);
  const cutIntervalSeconds = Math.min(
    7200,
    Math.max(10, Number.isFinite(rawSeconds) ? rawSeconds : 900)
  );
  const cutIntervalMinutes = Number((cutIntervalSeconds / 60).toFixed(2));

  const muteBacksound = body.muteBacksound !== 'false' && body.muteBacksound !== false;
  const vocalMode: VocalMode = body.vocalMode === 'strict' ? 'strict' : 'standard';

  const watermarkEnabled = body.watermarkEnabled !== 'false' && body.watermarkEnabled !== false;
  const watermarkText = String(body.watermarkText ?? 'limopancer.com · Hak Cipta').slice(0, 80);

  const partTitleOverlayEnabled =
    body.partTitleOverlayEnabled !== 'false' && body.partTitleOverlayEnabled !== false;
  const partTitleOverlayText = body.partTitleOverlayText
    ? String(body.partTitleOverlayText).replace(/[\r\n]+/g, ' ').trim().slice(0, 60)
    : undefined;

  const validPositions: WatermarkPosition[] = [
    'bottom-right',
    'bottom-left',
    'top-right',
    'top-left',
    'center',
  ];
  const rawPos = String(body.watermarkPosition || 'bottom-right') as WatermarkPosition;
  const watermarkPosition = validPositions.includes(rawPos) ? rawPos : 'bottom-right';

  const rawOpacity = Number(body.watermarkOpacity ?? 0.75);
  const watermarkOpacity = Math.min(
    0.95,
    Math.max(0.25, Number.isFinite(rawOpacity) ? rawOpacity : 0.75)
  );

  return {
    sourceType,
    facebookUrl: body.facebookUrl ? String(body.facebookUrl).trim() : undefined,
    autoCut,
    cutIntervalMinutes,
    cutIntervalSeconds,
    muteBacksound,
    vocalMode,
    watermarkEnabled,
    watermarkText,
    watermarkPosition,
    watermarkOpacity,
    partTitleOverlayEnabled,
    partTitleOverlayText,
  };
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

interface AuthenticatedActor {
  kind: 'admin' | 'license';
  licenseId: string;
}

function authenticateStudioActor(req: Request): AuthenticatedActor {
  const token = extractBearerToken(req);
  if (!token) {
    throw new Error('Lisensi belum aktif. Masukkan kode lisensi Anda terlebih dahulu.');
  }

  const maybeAdmin = verifyToken<AdminTokenPayload>(token);
  if (maybeAdmin && maybeAdmin.role === 'admin') {
    return { kind: 'admin', licenseId: 'admin' };
  }

  const session = validateActiveLicenseBearer(token);
  return { kind: 'license', licenseId: session.id };
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const payload = token ? verifyToken<AdminTokenPayload>(token) : null;
  if (!payload || payload.role !== 'admin') {
    res.status(401).json({ error: 'Akses admin diperlukan. Silakan masuk ke Panel Admin.' });
    return;
  }
  next();
}

function serializeJobWithSignedUrls(job: VideoJob, actorLicenseId: string): VideoJob {
  const ownerId = job.licenseId || actorLicenseId || 'admin';
  const { sig, exp } = signMediaAccess(job.id, ownerId);
  const authQuery = `sig=${encodeURIComponent(sig)}&exp=${exp}`;

  return {
    ...job,
    segments: job.segments.map((seg) => ({
      ...seg,
      streamUrl: `/api/jobs/${job.id}/segments/${seg.index}/stream?${authQuery}`,
      downloadUrl: `/api/jobs/${job.id}/segments/${seg.index}/download?${authQuery}`,
    })),
    zipDownloadUrl: job.zipDownloadUrl
      ? `/api/jobs/${job.id}/download-all?${authQuery}`
      : undefined,
  };
}

function verifyMediaRequest(req: Request, job: VideoJob): boolean {
  // 1. Check Bearer header if present
  const bearer = extractBearerToken(req);
  if (bearer) {
    const maybeAdmin = verifyToken<AdminTokenPayload>(bearer);
    if (maybeAdmin?.role === 'admin') return true;
    try {
      const session = validateActiveLicenseBearer(bearer);
      if (!job.licenseId || job.licenseId === session.id) return true;
    } catch {
      return false;
    }
  }

  // 2. Check signed media query params (?sig=...&exp=...)
  const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
  const exp = Number(req.query.exp || 0);
  const ownerId = job.licenseId || 'admin';

  if (verifyMediaAccess(job.id, ownerId, sig, exp)) {
    // Also ensure license has not been revoked/suspended since signature was issued
    if (job.licenseId && job.licenseId !== 'admin') {
      const lic = listAllLicenses().find((l) => l.id === job.licenseId);
      if (lic && lic.status !== 'active') return false;
    }
    return true;
  }

  // Fallback: if job had no licenseId (legacy pre-license job) and admin signed URL
  if (!job.licenseId && verifyMediaAccess(job.id, 'admin', sig, exp)) {
    return true;
  }

  return false;
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin && req.path.startsWith('/api/')) {
      const allowedOrigins = new Set<string>([
        'https://limopancer.com',
        'https://www.limopancer.com',
        'https://localhost',
        'http://localhost',
        'capacitor://localhost',
        'ionic://localhost',
      ]);
      const customOrigin = (process.env.ADMIN_ALLOWED_ORIGIN || '').trim();
      if (customOrigin) allowedOrigins.add(customOrigin);
      try {
        const portal = getPublicLicenseInfo().portalUrl;
        if (portal) allowedOrigins.add(new URL(portal).origin);
      } catch {
        // ignore invalid URL
      }

      if (allowedOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-Admin-Token, X-License-Token, X-Integration-Key, Range'
        );
        res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Range, Content-Length, Accept-Ranges');
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // --- Public License Info & Activation (1 User 1 Key) ---

  app.get('/api/license/public-info', async (_req: Request, res: Response) => {
    res.json(await getPublicLicenseInfoAsync());
  });

  app.post('/api/license/activate', async (req: Request, res: Response) => {
    try {
      const licenseKey = String(req.body?.licenseKey || '').trim();
      const deviceId = String(req.body?.deviceId || '').trim();
      const deviceLabel = String(req.body?.deviceLabel || 'Browser Perangkat').trim();

      const result = await activateLicenseWithMode({
        licenseKey,
        deviceId,
        deviceLabel,
      });

      res.json({
        token: result.token,
        license: result.session,
      });
    } catch (err) {
      res.status(403).json({
        error: err instanceof Error ? err.message : 'Aktivasi lisensi gagal.',
      });
    }
  });

  app.get('/api/license/me', (req: Request, res: Response) => {
    try {
      const token =
        extractBearerToken(req) || String(req.header('x-license-token') || '').trim() || null;
      if (!token) {
        res.status(401).json({ error: 'Token lisensi tidak ditemukan.' });
        return;
      }
      const session = validateActiveLicenseBearer(token);
      res.json({ license: session });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Sesi lisensi tidak valid.',
      });
    }
  });

  app.post('/api/license/consume', (req: Request, res: Response) => {
    try {
      const token =
        extractBearerToken(req) || String(req.header('x-license-token') || '').trim() || null;
      if (!token) {
        res.status(401).json({ error: 'Token lisensi tidak ditemukan.' });
        return;
      }
      const session = validateActiveLicenseBearer(token);
      recordLicenseJobUsage(session.id);
      const refreshed = validateActiveLicenseBearer(token);
      res.json({ ok: true, license: refreshed });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memverifikasi kuota lisensi.';
      const code = msg.includes('Kuota harian') ? 403 : 401;
      res.status(code).json({ error: msg });
    }
  });

  // --- Admin Auth & Management Panel (limopancer.com/reels/) ---

  app.get('/api/admin/auth-status', (_req: Request, res: Response) => {
    res.json(getAdminAuthStatus());
  });

  app.post('/api/admin/claim-setup', (req: Request, res: Response) => {
    try {
      const passcode = String(req.body?.passcode || '');
      const token = claimAdminPasscode(passcode);
      res.json({ token });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal menyimpan password admin.',
      });
    }
  });

  app.post('/api/admin/login', (req: Request, res: Response) => {
    try {
      const passcode = String(req.body?.passcode || '');
      const token = loginAdmin(passcode);
      res.json({ token });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Login admin gagal.',
      });
    }
  });

  app.get('/api/admin/overview', requireAdminAuth, (_req: Request, res: Response) => {
    const licenses = listAllLicenses();
    const activeCount = licenses.filter((l) => l.status === 'active').length;
    const boundCount = licenses.filter((l) => Boolean(l.boundDeviceId)).length;
    const jobsToday = licenses.reduce((acc, l) => acc + (l.usageCountToday || 0), 0);

    res.json({
      stats: {
        totalLicenses: licenses.length,
        activeLicenses: activeCount,
        boundDevices: boundCount,
        jobsToday,
      },
      licenses,
      integration: getIntegrationConfigView(),
      authStatus: getAdminAuthStatus(),
    });
  });

  app.post('/api/admin/licenses', requireAdminAuth, (req: Request, res: Response) => {
    try {
      const plan = (['trial', 'weekly', 'monthly', 'yearly', 'custom'].includes(
        String(req.body?.plan)
      )
        ? String(req.body.plan)
        : 'monthly') as LicensePlan;

      const defaultDays: Record<LicensePlan, number> = {
        trial: 1,
        weekly: 7,
        monthly: 30,
        yearly: 365,
        custom: 30,
      };

      const durationDays = Number(req.body?.durationDays || defaultDays[plan]);
      const dailyLimit = Number(req.body?.dailyLimit ?? 0);
      const customKey = typeof req.body?.customKey === 'string' ? req.body.customKey.trim() : '';
      const count = customKey
        ? 1
        : Math.min(20, Math.max(1, Math.round(Number(req.body?.count || 1))));

      const created = Array.from({ length: count }, (_, idx) =>
        createLicense({
          customerName:
            count > 1
              ? `${String(req.body?.customerName || 'Penyewa').trim()} #${idx + 1}`
              : String(req.body?.customerName || 'Penyewa ReelsCutter'),
          customerContact: req.body?.customerContact ? String(req.body.customerContact) : undefined,
          customKey: customKey || undefined,
          plan,
          durationDays,
          dailyLimit,
          notes: req.body?.notes ? String(req.body.notes) : undefined,
        })
      );

      res.status(201).json({ licenses: created });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal membuat kunci lisensi.',
      });
    }
  });

  app.patch('/api/admin/licenses/:id', requireAdminAuth, (req: Request, res: Response) => {
    try {
      const updated = updateLicenseByAdmin(req.params.id, {
        type: req.body?.type,
        extraDays: req.body?.extraDays ? Number(req.body.extraDays) : undefined,
        customerName: req.body?.customerName,
        customerContact: req.body?.customerContact,
        dailyLimit:
          req.body?.dailyLimit !== undefined ? Number(req.body.dailyLimit) : undefined,
        resetQuota: Boolean(req.body?.resetQuota),
        notes: req.body?.notes,
      });
      res.json({ license: updated });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal memperbarui lisensi.',
      });
    }
  });

  app.delete('/api/admin/licenses/:id', requireAdminAuth, (req: Request, res: Response) => {
    const ok = deleteLicenseByAdmin(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Lisensi tidak ditemukan.' });
      return;
    }
    res.json({ deleted: true });
  });

  app.post('/api/admin/integration', requireAdminAuth, async (req: Request, res: Response) => {
    try {
      const result = await updateIntegrationSettings({
        mode: req.body?.mode === 'remote' ? 'remote' : req.body?.mode === 'local' ? 'local' : undefined,
        remoteVerifyUrl: req.body?.remoteVerifyUrl,
        remoteApiKey: req.body?.remoteApiKey,
        webhookCallbackUrl: req.body?.webhookCallbackUrl,
        portalUrl: req.body?.portalUrl,
        contactWhatsapp: req.body?.contactWhatsapp,
        contactTiktok: req.body?.contactTiktok,
        announcement: req.body?.announcement,
        regenerateKey: Boolean(req.body?.regenerateKey),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal memperbarui pengaturan integrasi.',
      });
    }
  });

  app.post('/api/admin/export-ticket', requireAdminAuth, (_req: Request, res: Response) => {
    const ticket = signToken({ role: 'export-zip' }, 300);
    res.json({ ticket });
  });

  app.get('/api/admin/export-package', async (req: Request, res: Response) => {
    try {
      const bearer = extractBearerToken(req);
      const adminPayload = bearer ? verifyToken<AdminTokenPayload>(bearer) : null;
      const rawTicket = typeof req.query.dlTicket === 'string' ? req.query.dlTicket.trim() : '';
      const ticketPayload = rawTicket
        ? verifyToken<{ role: string; exp: number }>(rawTicket)
        : null;
      if (adminPayload?.role !== 'admin' && ticketPayload?.role !== 'export-zip') {
        res.status(401).json({ error: 'Akses admin diperlukan. Silakan masuk ke Panel Admin.' });
        return;
      }

      const rawTarget = String(req.query.target || 'hosting');
      const target: ExportPackageTarget =
        rawTarget === 'github-apk' || rawTarget === 'portal' ? rawTarget : 'hosting';
      let cleanLicenseUrl = '';
      if (typeof req.query.licenseUrl === 'string' && req.query.licenseUrl.trim()) {
        try {
          const parsedLic = new URL(req.query.licenseUrl.trim());
          if (parsedLic.protocol === 'https:' || parsedLic.protocol === 'http:') {
            cleanLicenseUrl = parsedLic.toString();
          }
        } catch {
          // ignore malformed licenseUrl
        }
      }
      let cleanServerUrl = '';
      if (typeof req.query.serverUrl === 'string' && req.query.serverUrl.trim()) {
        try {
          const parsed = new URL(req.query.serverUrl.trim());
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            cleanServerUrl = parsed.origin;
          }
        } catch {
          // ignore malformed serverUrl
        }
      }
      await streamExportZipPackage(target, res, {
        licensePanelUrl: cleanLicenseUrl || undefined,
        videoServerUrl: cleanServerUrl || undefined,
      });
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Gagal mengekspor paket ZIP.',
        });
      }
    }
  });

  // --- Two-Way External Integration API (for limopancer.com/reels/ & remote clients) ---

  app.post('/api/integration/licenses/issue', (req: Request, res: Response) => {
    const apiKey = req.header('x-integration-key');
    if (!verifyIntegrationApiKey(apiKey)) {
      res.status(401).json({ error: 'X-Integration-Key tidak valid.' });
      return;
    }
    try {
      const plan = (['trial', 'weekly', 'monthly', 'yearly', 'custom'].includes(
        String(req.body?.plan)
      )
        ? String(req.body.plan)
        : 'monthly') as LicensePlan;
      const durationDays = Number(req.body?.durationDays || 30);
      const dailyLimit = Number(req.body?.dailyLimit ?? 0);

      const license = createLicense({
        customerName: String(req.body?.customerName || 'Order limopancer.com'),
        customerContact: req.body?.customerContact ? String(req.body.customerContact) : undefined,
        plan,
        durationDays,
        dailyLimit,
        notes: req.body?.orderId ? `Order #${String(req.body.orderId).slice(0, 40)}` : req.body?.notes,
      });

      res.status(201).json({
        ok: true,
        license,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal menerbitkan lisensi.',
      });
    }
  });

  app.post('/api/integration/licenses/verify', (req: Request, res: Response) => {
    const apiKey = req.header('x-integration-key');
    if (!verifyIntegrationApiKey(apiKey)) {
      res.status(401).json({ valid: false, error: 'X-Integration-Key tidak valid.' });
      return;
    }
    try {
      const { session } = activateLicenseLocally({
        licenseKey: String(req.body?.licenseKey || ''),
        deviceId: String(req.body?.deviceId || ''),
        deviceLabel: String(req.body?.deviceLabel || 'Remote ReelsCutter'),
      });
      res.json({ valid: true, session });
    } catch (err) {
      res.status(403).json({
        valid: false,
        error: err instanceof Error ? err.message : 'Lisensi tidak valid.',
      });
    }
  });

  app.post('/api/integration/licenses/action', (req: Request, res: Response) => {
    const apiKey = req.header('x-integration-key');
    if (!verifyIntegrationApiKey(apiKey)) {
      res.status(401).json({ error: 'X-Integration-Key tidak valid.' });
      return;
    }
    try {
      const key = String(req.body?.licenseKey || '').trim().toUpperCase();
      const target = listAllLicenses().find((l) => l.key.toUpperCase() === key);
      if (!target) {
        res.status(404).json({ error: 'Kode lisensi tidak ditemukan.' });
        return;
      }
      const updated = updateLicenseByAdmin(target.id, {
        type: req.body?.action,
        extraDays: req.body?.extraDays ? Number(req.body.extraDays) : undefined,
      });
      res.json({ ok: true, license: updated });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal menjalankan aksi lisensi.',
      });
    }
  });

  // --- Protected Video Processing Studio APIs ---

  app.post('/api/probe-facebook', async (req: Request, res: Response) => {
    try {
      authenticateStudioActor(req);
      const fbUrl = String(req.body?.url || '').trim();
      if (!fbUrl) {
        res.status(400).json({ error: 'Masukkan tautan Facebook Reels atau Video terlebih dahulu.' });
        return;
      }
      await validateSafeFacebookOrCdnUrl(fbUrl);
      const info = await extractFacebookVideoInfo(fbUrl);
      res.json({
        title: info.title,
        thumbnailUrl: info.thumbnailUrl,
        ready: true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memeriksa tautan Facebook.';
      const code = msg.includes('Lisensi') || msg.includes('Sesi') ? 401 : 400;
      res.status(code).json({ error: msg });
    }
  });

  app.get('/api/jobs', (req: Request, res: Response) => {
    try {
      const actor = authenticateStudioActor(req);
      const list = Array.from(jobsStore.values())
        .filter((job) => {
          if (actor.kind === 'admin') return true;
          return job.licenseId === actor.licenseId;
        })
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .map((job) => serializeJobWithSignedUrls(job, actor.licenseId));

      res.json({ jobs: list });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Sesi lisensi diperlukan.',
      });
    }
  });

  app.get('/api/jobs/:id', (req: Request, res: Response) => {
    try {
      const actor = authenticateStudioActor(req);
      const job = jobsStore.get(req.params.id);
      if (!job) {
        res.status(404).json({ error: 'Pekerjaan tidak ditemukan.' });
        return;
      }
      if (actor.kind !== 'admin' && job.licenseId !== actor.licenseId) {
        res.status(403).json({ error: 'Anda tidak memiliki akses ke pekerjaan ini.' });
        return;
      }
      res.json({ job: serializeJobWithSignedUrls(job, actor.licenseId) });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Sesi lisensi diperlukan.',
      });
    }
  });

  app.post(
    '/api/jobs',
    upload.fields([
      { name: 'videoFile', maxCount: 1 },
      { name: 'watermarkLogo', maxCount: 1 },
    ]),
    async (req: Request, res: Response) => {
      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const uploadedVideo = files?.videoFile?.[0];
      const uploadedLogo = files?.watermarkLogo?.[0];

      try {
        const actor = authenticateStudioActor(req);

        const config = sanitizeConfigFromBody(req.body as Record<string, unknown>);
        config.hasCustomLogo = Boolean(uploadedLogo);

        if (config.sourceType === 'facebook') {
          if (!config.facebookUrl) {
            safeUnlink(uploadedVideo?.path);
            safeUnlink(uploadedLogo?.path);
            res.status(400).json({ error: 'Tautan Facebook Reels/Video wajib diisi.' });
            return;
          }
          await validateSafeFacebookOrCdnUrl(config.facebookUrl);
        } else if (config.sourceType === 'upload' && !uploadedVideo) {
          safeUnlink(uploadedLogo?.path);
          res.status(400).json({ error: 'Pilih file video lokal (MP4/MOV/WebM) terlebih dahulu.' });
          return;
        }

        if (actor.kind === 'license') {
          recordLicenseJobUsage(actor.licenseId);
        }

        const jobId = createJobId();
        const jobDir = resolveSafeJobPath(jobId);
        fs.mkdirSync(jobDir, { recursive: true });

        let logoDestPath: string | undefined;
        if (uploadedLogo) {
          const logoExt = path.extname(uploadedLogo.originalname).toLowerCase() || '.png';
          logoDestPath = resolveSafeJobPath(jobId, `watermark_logo${logoExt}`);
          fs.renameSync(uploadedLogo.path, logoDestPath);
        }

        let uploadedVideoDestPath: string | undefined;
        if (uploadedVideo) {
          const vidExt = path.extname(uploadedVideo.originalname).toLowerCase() || '.mp4';
          uploadedVideoDestPath = resolveSafeJobPath(jobId, `input_source${vidExt}`);
          fs.renameSync(uploadedVideo.path, uploadedVideoDestPath);
        }

        const job: VideoJob = {
          id: jobId,
          licenseId: actor.licenseId,
          createdAt: new Date().toISOString(),
          status: 'queued',
          progress: 2,
          stepLabel: 'Menyiapkan antrean pemrosesan video...',
          config,
          segments: [],
        };

        jobsStore.set(jobId, job);
        persistJobsIndex();
        res.status(201).json({ job: serializeJobWithSignedUrls(job, actor.licenseId) });

        // Run pipeline asynchronously in background
        void (async () => {
          const rawInputPath = resolveSafeJobPath(jobId, 'source_video.mp4');
          try {
            let inputPathToProcess = rawInputPath;

            if (config.sourceType === 'facebook' && config.facebookUrl) {
              updateJob(jobId, {
                status: 'downloading',
                progress: 5,
                stepLabel: 'Mengambil stream video HD dari Facebook Reels...',
              });
              const info = await extractFacebookVideoInfo(config.facebookUrl);
              updateJob(jobId, {
                metadata: {
                  title: info.title,
                  duration: 0,
                  width: 720,
                  height: 1280,
                  hasAudio: true,
                  audioChannels: 2,
                  estimatedSegments: 1,
                  thumbnailUrl: info.thumbnailUrl,
                },
                progress: 8,
                stepLabel: 'Mengunduh file video dari CDN Facebook...',
              });

              await downloadMediaStream(info.videoUrl, rawInputPath, (dlPct, downloadedMb) => {
                updateJob(jobId, {
                  progress: dlPct >= 0 ? 8 + Math.round(dlPct * 0.08) : 12,
                  stepLabel:
                    dlPct >= 0
                      ? `Mengunduh video Facebook (${dlPct}% · ${downloadedMb.toFixed(1)} MB)...`
                      : `Mengunduh video Facebook (${downloadedMb.toFixed(1)} MB)...`,
                });
              });
            } else if (config.sourceType === 'upload' && uploadedVideoDestPath) {
              inputPathToProcess = uploadedVideoDestPath;
              const cleanName = path.basename(
                uploadedVideo?.originalname || 'Video Lokal',
                path.extname(uploadedVideo?.originalname || '')
              );
              updateJob(jobId, {
                metadata: {
                  title: cleanName.slice(0, 120),
                  duration: 0,
                  width: 720,
                  height: 1280,
                  hasAudio: true,
                  audioChannels: 2,
                  estimatedSegments: 1,
                },
              });
            } else if (config.sourceType === 'demo') {
              const demoDuration = config.cutIntervalSeconds <= 20 ? 36 : 42;
              updateJob(jobId, {
                status: 'downloading',
                progress: 8,
                stepLabel: 'Membuat video simulasi Reels (percakapan + backsound)...',
                metadata: {
                  title: 'Demo Reels: Simulasi Percakapan & Backsound',
                  duration: demoDuration,
                  width: 720,
                  height: 1280,
                  hasAudio: true,
                  audioChannels: 2,
                  estimatedSegments: config.autoCut
                    ? Math.max(1, Math.ceil(demoDuration / config.cutIntervalSeconds))
                    : 1,
                },
              });
              await generateDemoVideo(rawInputPath, demoDuration);
            }

            const currentJob = jobsStore.get(jobId);
            if (!currentJob) return;

            await processVideoPipeline(currentJob, inputPathToProcess, logoDestPath, (patch) => {
              updateJob(jobId, patch);
            });
          } catch (err) {
            updateJob(jobId, {
              status: 'error',
              progress: 0,
              stepLabel: 'Pemrosesan terhenti.',
              errorMessage:
                err instanceof Error ? err.message : 'Terjadi kesalahan saat memproses video.',
            });
          } finally {
            safeUnlink(rawInputPath);
            if (uploadedVideoDestPath && uploadedVideoDestPath !== rawInputPath) {
              safeUnlink(uploadedVideoDestPath);
            }
            if (logoDestPath) {
              safeUnlink(logoDestPath);
            }
          }
        })();
      } catch (err) {
        safeUnlink(uploadedVideo?.path);
        safeUnlink(uploadedLogo?.path);
        const msg = err instanceof Error ? err.message : 'Permintaan pemrosesan tidak valid.';
        const status = msg.includes('Lisensi') || msg.includes('Sesi') ? 401 : 400;
        res.status(status).json({ error: msg });
      }
    }
  );

  app.get('/api/jobs/:id/segments/:index/stream', (req: Request, res: Response) => {
    try {
      const job = jobsStore.get(req.params.id);
      const segIndex = Number(req.params.index);
      if (!job || !Number.isInteger(segIndex) || segIndex < 1) {
        res.status(404).json({ error: 'Segmen video tidak ditemukan.' });
        return;
      }
      if (!verifyMediaRequest(req, job)) {
        res.status(403).json({ error: 'Akses streaming ditolak. Periksa status lisensi Anda.' });
        return;
      }
      const segment = job.segments.find((s) => s.index === segIndex);
      if (!segment) {
        res.status(404).json({ error: 'Segmen video tidak ditemukan.' });
        return;
      }

      const filePath = resolveSafeJobPath(job.id, segment.filename);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'File segmen tidak tersedia di server.' });
        return;
      }

      const stat = fs.statSync(filePath);
      const fileSize = stat.size;
      const range = req.headers.range;
      const MAX_STREAM_CHUNK = 2 * 1024 * 1024; // 2 MB max per 206 chunk to stay well below 32MB proxy caps

      if (range) {
        const parts = range.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10);
        const requestedEnd = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
        if (
          Number.isNaN(start) ||
          start < 0 ||
          start >= fileSize ||
          Number.isNaN(requestedEnd) ||
          requestedEnd < start
        ) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
          return;
        }
        const end = Math.min(fileSize - 1, requestedEnd, start + MAX_STREAM_CHUNK - 1);
        const chunksize = end - start + 1;
        const file = fs.createReadStream(filePath, { start, end });
        res.on('close', () => {
          file.destroy();
        });
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunksize,
          'Content-Type': 'video/mp4',
          'Cache-Control': 'no-store',
        });
        file.pipe(res);
      } else {
        const file = fs.createReadStream(filePath);
        res.on('close', () => {
          file.destroy();
        });
        res.writeHead(200, {
          'Content-Length': fileSize,
          'Content-Type': 'video/mp4',
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
        });
        file.pipe(res);
      }
    } catch {
      res.status(400).json({ error: 'Gagal memutar segmen video.' });
    }
  });

  app.get('/api/jobs/:id/segments/:index/download', (req: Request, res: Response) => {
    try {
      const job = jobsStore.get(req.params.id);
      const segIndex = Number(req.params.index);
      if (!job || !Number.isInteger(segIndex) || segIndex < 1) {
        res.status(404).json({ error: 'Segmen video tidak ditemukan.' });
        return;
      }
      if (!verifyMediaRequest(req, job)) {
        res.status(403).json({ error: 'Akses unduhan ditolak. Periksa status lisensi Anda.' });
        return;
      }
      const segment = job.segments.find((s) => s.index === segIndex);
      if (!segment) {
        res.status(404).json({ error: 'Segmen video tidak ditemukan.' });
        return;
      }

      const filePath = resolveSafeJobPath(job.id, segment.filename);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'File segmen tidak ditemukan.' });
        return;
      }

      const rawCustomName = typeof req.query.filename === 'string' ? req.query.filename : '';
      const cleanCustomBase = rawCustomName
        .replace(/\.mp4$/i, '')
        .replace(/[^a-zA-Z0-9_-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 72);
      const downloadFilename = cleanCustomBase ? `${cleanCustomBase}.mp4` : segment.filename;

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Accept-Ranges', 'bytes');
      res.download(filePath, downloadFilename);
    } catch {
      res.status(400).json({ error: 'Gagal mengunduh segmen video.' });
    }
  });

  app.get('/api/jobs/:id/download-all', (req: Request, res: Response) => {
    try {
      const job = jobsStore.get(req.params.id);
      if (!job || job.status !== 'completed' || job.segments.length === 0) {
        res.status(404).json({ error: 'Paket segmen belum siap diunduh.' });
        return;
      }
      if (!verifyMediaRequest(req, job)) {
        res.status(403).json({ error: 'Akses unduhan ZIP ditolak. Periksa status lisensi Anda.' });
        return;
      }

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="ReelsCutter_${job.id.slice(0, 8)}_parts.zip"`
      );

      const archive = new ZipArchive({ zlib: { level: 1 } });
      archive.on('error', () => {
        if (!res.headersSent) {
          res.status(500).json({ error: 'Gagal membuat arsip ZIP.' });
        }
      });

      archive.pipe(res);
      for (const seg of job.segments) {
        const segPath = resolveSafeJobPath(job.id, seg.filename);
        if (fs.existsSync(segPath)) {
          archive.file(segPath, { name: seg.filename });
        }
      }
      void archive.finalize();
    } catch {
      res.status(400).json({ error: 'Gagal mengunduh paket ZIP.' });
    }
  });

  app.delete('/api/jobs/:id', (req: Request, res: Response) => {
    try {
      const actor = authenticateStudioActor(req);
      const jobId = req.params.id;
      const job = jobsStore.get(jobId);
      if (job && actor.kind !== 'admin' && job.licenseId !== actor.licenseId) {
        res.status(403).json({ error: 'Tidak memiliki izin menghapus pekerjaan ini.' });
        return;
      }
      const jobDir = resolveSafeJobPath(jobId);
      jobsStore.delete(jobId);
      persistJobsIndex();
      if (fs.existsSync(jobDir)) {
        fs.rmSync(jobDir, { recursive: true, force: true });
      }
      res.json({ deleted: true });
    } catch {
      res.status(400).json({ error: 'Gagal menghapus riwayat video.' });
    }
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(400).json({ error: err.message || 'Terjadi kesalahan pada server.' });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: hmrDisabled ? false : { server: httpServer },
      },
      plugins: hmrDisabled
        ? [
            {
              name: 'disable-hmr-client-websocket',
              enforce: 'post',
              transform(code, id) {
                const cleanId = id.split('?')[0].replace(/\\/g, '/');
                if (cleanId.endsWith('/vite/dist/client/client.mjs')) {
                  return code
                    .replace(
                      /const transport\s*=\s*normalizeModuleRunnerTransport\([\s\S]*?\n\}\)\(\)\);/,
                      'const transport = { async connect() {}, async disconnect() {}, async send() {} };'
                    )
                    .replace(
                      /transport\.connect\(createHMRHandler\(handleMessage\)\);?/,
                      '/* HMR WebSocket disabled via DISABLE_HMR=true */'
                    );
                }
                return null;
              },
            },
          ]
        : [],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ReelsCutter server listening on http://localhost:${PORT}`);
  });
}

void startServer();
