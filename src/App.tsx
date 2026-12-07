import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BatteryCharging,
  Check,
  CheckCheck,
  CheckCircle2,
  Clipboard,
  Clock,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FileAudio,
  Film,
  FolderArchive,
  HardDrive,
  History,
  Link2,
  Loader2,
  Megaphone,
  Play,
  Power,
  RotateCcw,
  Scissors,
  Search,
  ShieldCheck,
  Tag,
  Trash2,
  Type,
  Upload,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ActiveLicenseSession,
  PipelineConfig,
  PublicLicenseInfo,
  SourceType,
  VideoJob,
  VideoSegment,
  VocalMode,
  WatermarkPosition,
} from './types';
import {
  buildSegmentSeoTitle,
  DEFAULT_SEO_HASHTAGS,
  extractCleanBaseTitle,
  GeneratedSeoOutput,
  SeoStyle,
} from './utils/seoTitle';
import LicenseGate from './components/LicenseGate';
import AdminPanel from './components/AdminPanel';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import {
  apiUrl,
  hasVideoBackendServer,
  isCapacitorNative,
  licenseUrl,
  parseJsonSafe,
} from './utils/apiBase';
import {
  deleteNativeSegmentFile,
  fetchFacebookVideoFile,
  fetchFacebookVideoNative,
  getNativeBackgroundStatus,
  listNativeBackgroundJobs,
  mapNativeCutSegments,
  NativeBackgroundStatus,
  NativePickedVideoFile,
  pickNativeVideoFile,
  pollNativeCutJobUntilDone,
  pollNativeFbDownloadUntilDone,
  requestNativeIgnoreBatteryOptimizations,
  requestNativeNotificationPermission,
  resilientJsonFetch,
  runBrowserLocalVideoJob,
  setNativePersistentBackgroundMode,
  startNativeBackgroundKeepAlive,
} from './utils/browserVideoProcessor';
import { getDeviceIdentity } from './utils/deviceFingerprint';

const LICENSE_STORAGE_KEY = 'rc_license_auth_v1';
const STUDIO_DRAFT_STORAGE_KEY = 'rc_studio_draft_v1';
const LOCAL_JOBS_STORAGE_KEY = 'rc_local_jobs_v1';
const ACTIVE_JOB_ID_STORAGE_KEY = 'rc_active_job_id_v1';
const PENDING_FB_JOB_STORAGE_KEY = 'rc_pending_fb_job_v1';
const UPLOADED_SEGMENTS_STORAGE_KEY = 'rc_uploaded_segments_v1';
const TERMUX_BG_MODE_STORAGE_KEY = 'rc_termux_bg_mode_v1';
const SEO_PREFS_STORAGE_KEY = 'rc_seo_prefs_v1';

interface StoredSeoPrefs {
  style?: SeoStyle;
  hashtags?: string;
  baseTitles?: Record<string, string>;
}

function readStoredSeoPrefs(): StoredSeoPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(SEO_PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredSeoPrefs;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function readStoredUploadedSegments(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(UPLOADED_SEGMENTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStoredUploadedSegments(map: Record<string, string>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(UPLOADED_SEGMENTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function readStoredTermuxBgPref(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = localStorage.getItem(TERMUX_BG_MODE_STORAGE_KEY);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

interface PendingFbPipelineJob {
  jobId: string;
  createdAt: string;
  fbTitle: string;
  config: PipelineConfig;
}

function readStoredPendingFbJob(): PendingFbPipelineJob | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PENDING_FB_JOB_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingFbPipelineJob;
    return parsed?.jobId ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredPendingFbJob(item: PendingFbPipelineJob | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!item) {
      localStorage.removeItem(PENDING_FB_JOB_STORAGE_KEY);
    } else {
      localStorage.setItem(PENDING_FB_JOB_STORAGE_KEY, JSON.stringify(item));
    }
  } catch {
    // ignore
  }
}

function readStoredLocalJobs(): VideoJob[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_JOBS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as VideoJob[];
    if (!Array.isArray(parsed)) return [];
    const nativeRuntime = isCapacitorNative();
    return parsed
      .map((job) => {
        const rehydratedSegments = (job.segments || [])
          .filter((s) => Boolean(s.nativeUri) || (s.streamUrl && !s.streamUrl.startsWith('blob:')))
          .map((s) =>
            s.nativeUri && nativeRuntime
              ? {
                  ...s,
                  streamUrl: Capacitor.convertFileSrc(s.nativeUri),
                  downloadUrl: s.nativeUri,
                }
              : s
          );
        if (job.status === 'completed' && rehydratedSegments.length === 0) {
          return null;
        }
        const wasRunning =
          job.status === 'queued' ||
          job.status === 'downloading' ||
          job.status === 'analyzing' ||
          job.status === 'processing';
        if (wasRunning && !nativeRuntime) {
          return {
            ...job,
            status: 'error' as const,
            progress: 0,
            stepLabel: 'Proses terhenti sebelumnya',
            errorMessage:
              'Halaman browser ditutup atau dimuat ulang sebelum pemrosesan selesai. Klik Proses Ulang untuk mengulangi.',
            segments: rehydratedSegments,
          };
        }
        return {
          ...job,
          segments: rehydratedSegments,
        };
      })
      .filter((j): j is VideoJob => Boolean(j));
  } catch {
    return [];
  }
}

function writeStoredLocalJobs(allJobs: VideoJob[]): void {
  if (typeof window === 'undefined') return;
  try {
    const localOnly = allJobs
      .filter((j) => j.id.startsWith('local-'))
      .slice(0, 30)
      .map((j) => ({
        ...j,
        segments: (j.segments || [])
          .filter((s) => Boolean(s.nativeUri) || (s.streamUrl && !s.streamUrl.startsWith('blob:')))
          .map((s) => ({
            ...s,
            streamUrl: s.nativeUri ? s.nativeUri : s.streamUrl,
            downloadUrl: s.nativeUri ? s.nativeUri : s.downloadUrl,
          })),
      }));
    localStorage.setItem(LOCAL_JOBS_STORAGE_KEY, JSON.stringify(localOnly));
  } catch {
    // ignore storage quota errors
  }
}

function readStoredActiveJobId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(ACTIVE_JOB_ID_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function writeStoredActiveJobId(jobId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!jobId) {
      localStorage.removeItem(ACTIVE_JOB_ID_STORAGE_KEY);
    } else {
      localStorage.setItem(ACTIVE_JOB_ID_STORAGE_KEY, jobId);
    }
  } catch {
    // ignore
  }
}

interface CapacitorMediaSavePlugin {
  saveVideoToGallery: (opts: {
    uri: string;
    filename: string;
    mimeType?: string;
  }) => Promise<{ uri?: string; location?: string }>;
  shareToFacebookReels: (opts: {
    uri: string;
    mimeType?: string;
    caption?: string;
  }) => Promise<{ launched?: string; activity?: string }>;
  normalizeMp4?: (opts: {
    uri: string;
    filename?: string;
    jobId?: string;
  }) => Promise<{
    uri: string;
    sizeBytes?: number;
    durationSec?: number;
    normalized?: boolean;
  }>;
  cleanupCutJob?: (opts: { jobId: string }) => Promise<{ cleaned?: boolean }>;
}

const MediaSave = registerPlugin<CapacitorMediaSavePlugin>('MediaSave');

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Gagal membaca file video di perangkat.'));
    reader.readAsDataURL(blob);
  });
}

interface StoredLicenseAuth {
  token: string;
  session: ActiveLicenseSession;
}

interface StoredStudioDraft {
  sourceType?: SourceType;
  facebookUrl?: string;
  fbPreview?: { title: string; thumbnailUrl?: string } | null;
  autoCut?: boolean;
  cutIntervalSeconds?: number;
  muteBacksound?: boolean;
  vocalMode?: VocalMode;
  watermarkEnabled?: boolean;
  watermarkText?: string;
  partTitleOverlayEnabled?: boolean;
  partTitleOverlayText?: string;
}

function readStoredStudioDraft(): StoredStudioDraft {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STUDIO_DRAFT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredStudioDraft;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function readStoredLicenseAuth(): StoredLicenseAuth | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LICENSE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLicenseAuth>;
    if (parsed && typeof parsed.token === 'string' && parsed.token && parsed.session?.key) {
      return { token: parsed.token, session: parsed.session };
    }
  } catch {
    // ignore corrupt storage
  }
  return null;
}

function writeStoredLicenseAuth(auth: StoredLicenseAuth | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!auth) {
      localStorage.removeItem(LICENSE_STORAGE_KEY);
    } else {
      localStorage.setItem(LICENSE_STORAGE_KEY, JSON.stringify(auth));
    }
  } catch {
    // ignore storage restriction
  }
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const CUT_PRESETS = [
  { label: '15 Menit', seconds: 900 },
  { label: '5 Menit', seconds: 300 },
  { label: '1 Menit', seconds: 60 },
  { label: '15 Detik', seconds: 15 },
];

const WATERMARK_POSITIONS: Array<{ id: WatermarkPosition; label: string }> = [
  { id: 'top-left', label: 'Kiri Atas' },
  { id: 'top-right', label: 'Kanan Atas' },
  { id: 'center', label: 'Tengah' },
  { id: 'bottom-left', label: 'Kiri Bawah' },
  { id: 'bottom-right', label: 'Kanan Bawah' },
];

export default function App() {
  const initialDraft = useMemo(() => readStoredStudioDraft(), []);

  // Source configuration
  const [sourceType, setSourceType] = useState<SourceType>(initialDraft.sourceType || 'facebook');
  const [facebookUrl, setFacebookUrl] = useState(initialDraft.facebookUrl || '');
  const [probingFb, setProbingFb] = useState(false);
  const [fbPreview, setFbPreview] = useState<{ title: string; thumbnailUrl?: string } | null>(
    initialDraft.fbPreview || null
  );
  const [probeError, setProbeError] = useState<string | null>(null);

  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [nativePickedVideo, setNativePickedVideo] = useState<NativePickedVideoFile | null>(null);
  const [pickingNativeVideo, setPickingNativeVideo] = useState(false);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  // Pipeline options
  const [autoCut, setAutoCut] = useState(initialDraft.autoCut ?? true);
  const [cutIntervalSeconds, setCutIntervalSeconds] = useState(
    initialDraft.cutIntervalSeconds || 900
  ); // Default 15 menit
  const [muteBacksound, setMuteBacksound] = useState(initialDraft.muteBacksound ?? true);
  const [vocalMode, setVocalMode] = useState<VocalMode>(initialDraft.vocalMode || 'standard');

  const [watermarkEnabled, setWatermarkEnabled] = useState(initialDraft.watermarkEnabled ?? true);
  const [watermarkText, setWatermarkText] = useState(
    initialDraft.watermarkText ?? 'limopancer.com · Hak Cipta'
  );
  const [watermarkPosition, setWatermarkPosition] = useState<WatermarkPosition>('bottom-right');
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.75);
  const [watermarkLogoFile, setWatermarkLogoFile] = useState<File | null>(null);
  const [watermarkLogoPreviewUrl, setWatermarkLogoPreviewUrl] = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const [partTitleOverlayEnabled, setPartTitleOverlayEnabled] = useState(
    initialDraft.partTitleOverlayEnabled ?? true
  );
  const [partTitleOverlayText, setPartTitleOverlayText] = useState(
    initialDraft.partTitleOverlayText || ''
  );

  useEffect(() => {
    try {
      const payload: StoredStudioDraft = {
        sourceType,
        facebookUrl,
        fbPreview,
        autoCut,
        cutIntervalSeconds,
        muteBacksound,
        vocalMode,
        watermarkEnabled,
        watermarkText,
        partTitleOverlayEnabled,
        partTitleOverlayText,
      };
      localStorage.setItem(STUDIO_DRAFT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [
    sourceType,
    facebookUrl,
    fbPreview,
    autoCut,
    cutIntervalSeconds,
    muteBacksound,
    vocalMode,
    watermarkEnabled,
    watermarkText,
    partTitleOverlayEnabled,
    partTitleOverlayText,
  ]);

  // Auth & SPA view state (tokens kept strictly in React memory)
  const detectAdminRoute = useCallback((): boolean => {
    if (typeof window === 'undefined') return false;
    const { pathname, hash, search } = window.location;
    if (/^\/(admin|reels)(\/|$)/i.test(pathname)) return true;
    if (/^#\/?(admin|reels|export)(\/|$)/i.test(hash)) return true;
    const params = new URLSearchParams(search);
    return params.get('admin') === '1' || params.get('panel') === 'admin';
  }, []);

  const [viewMode, setViewMode] = useState<'studio' | 'admin'>(() =>
    typeof window !== 'undefined' &&
    (/^\/(admin|reels)(\/|$)/i.test(window.location.pathname) ||
      /^#\/?(admin|reels|export)(\/|$)/i.test(window.location.hash) ||
      new URLSearchParams(window.location.search).get('admin') === '1' ||
      new URLSearchParams(window.location.search).get('panel') === 'admin')
      ? 'admin'
      : 'studio'
  );
  const [adminInitialTab, setAdminInitialTab] = useState<'licenses' | 'integration' | 'export'>(() => {
    if (typeof window === 'undefined') return 'licenses';
    const params = new URLSearchParams(window.location.search);
    if (params.get('tab') === 'export' || /^#\/?export/i.test(window.location.hash)) {
      return 'export';
    }
    return 'licenses';
  });

  useEffect(() => {
    const syncFromLocation = () => {
      if (detectAdminRoute()) {
        setViewMode('admin');
        if (/^#\/?export/i.test(window.location.hash) || new URLSearchParams(window.location.search).get('tab') === 'export') {
          setAdminInitialTab('export');
        }
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.altKey || e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setViewMode((prev) => (prev === 'admin' ? 'studio' : 'admin'));
      }
    };
    window.addEventListener('hashchange', syncFromLocation);
    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('hashchange', syncFromLocation);
      window.removeEventListener('popstate', syncFromLocation);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [detectAdminRoute]);

  const brandTapRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });
  const handleBrandSecretTap = () => {
    const now = Date.now();
    if (now - brandTapRef.current.lastAt > 1500) {
      brandTapRef.current.count = 0;
    }
    brandTapRef.current.lastAt = now;
    brandTapRef.current.count += 1;
    if (brandTapRef.current.count >= 5) {
      brandTapRef.current.count = 0;
      setViewMode((prev) => (prev === 'admin' ? 'studio' : 'admin'));
    }
  };

  const [licenseToken, setLicenseToken] = useState<string | null>(
    () => readStoredLicenseAuth()?.token || null
  );
  const [licenseSession, setLicenseSession] = useState<ActiveLicenseSession | null>(
    () => readStoredLicenseAuth()?.session || null
  );
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [publicInfo, setPublicInfo] = useState<PublicLicenseInfo>({
    brand: 'ReelsCutter',
    poweredBy: 'limopancer.com',
    mode: 'local',
    portalUrl: 'https://limopancer.com',
    contactWhatsapp:
      'https://wa.me/6281234567890?text=Halo%20Admin%2C%20saya%20ingin%20sewa%20lisensi%20ReelsCutter',
    contactTiktok: 'https://www.tiktok.com/@limopancer',
    announcement: '',
  });

  useEffect(() => {
    void (async () => {
      try {
        const resp = await resilientJsonFetch(licenseUrl('/api/license/public-info'));
        if (resp.ok) {
          const data = await parseJsonSafe<Partial<PublicLicenseInfo>>(resp);
          setPublicInfo((prev) => ({ ...prev, ...data }));
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  const activeStudioBearer = licenseToken || adminToken;

  // Active job & history state (persisted so minimizing/reopening never loses active or native results)
  const [jobs, setJobs] = useState<VideoJob[]>(() => readStoredLocalJobs());
  const [activeJobId, setActiveJobId] = useState<string | null>(() => readStoredActiveJobId());
  const [selectedSegmentIndex, setSelectedSegmentIndex] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const reattachingJobIdsRef = useRef<Set<string>>(new Set());

  // Uploaded segment tracking (jobId:segIndex -> ISO timestamp) + filter
  const [uploadedSegmentsMap, setUploadedSegmentsMap] = useState<Record<string, string>>(() =>
    readStoredUploadedSegments()
  );
  const [segmentUploadFilter, setSegmentUploadFilter] = useState<'all' | 'pending' | 'uploaded'>('all');

  // Unified History & Upload Manager state
  const [historyTab, setHistoryTab] = useState<'jobs' | 'parts'>('jobs');
  const [historyJobFilter, setHistoryJobFilter] = useState<'all' | 'pending' | 'uploaded' | 'error'>('all');
  const [historyPartFilter, setHistoryPartFilter] = useState<'all' | 'pending' | 'uploaded'>('all');
  const [historySearch, setHistorySearch] = useState('');
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  // Termux-like native background daemon mode state
  const [termuxBgPref, setTermuxBgPref] = useState<boolean>(() => readStoredTermuxBgPref());
  const [bgStatus, setBgStatus] = useState<NativeBackgroundStatus | null>(null);
  const [togglingBgMode, setTogglingBgMode] = useState(false);
  const [requestingBattery, setRequestingBattery] = useState(false);
  const bgInitialSyncedRef = useRef(false);

  useEffect(() => {
    writeStoredUploadedSegments(uploadedSegmentsMap);
  }, [uploadedSegmentsMap]);

  useEffect(() => {
    try {
      localStorage.setItem(TERMUX_BG_MODE_STORAGE_KEY, String(termuxBgPref));
    } catch {
      // ignore
    }
  }, [termuxBgPref]);

  useEffect(() => {
    setSegmentUploadFilter('all');
  }, [activeJobId]);

  const toggleSegmentUploaded = useCallback(
    (jobId: string, segIndex: number, nextUploaded: boolean) => {
      const key = `${jobId}:${segIndex}`;
      setUploadedSegmentsMap((prev) => {
        const next = { ...prev };
        if (nextUploaded) {
          next[key] = new Date().toISOString();
        } else {
          delete next[key];
        }
        return next;
      });
    },
    []
  );

  const refreshNativeBgStatus = useCallback(async (allowAutoStart = false) => {
    if (!isCapacitorNative()) return;
    let st = await getNativeBackgroundStatus();
    if (!st) return;
    if (allowAutoStart && !bgInitialSyncedRef.current) {
      bgInitialSyncedRef.current = true;
      if (termuxBgPref && !st.daemonEnabled) {
        await setNativePersistentBackgroundMode(true);
        const refreshed = await getNativeBackgroundStatus();
        if (refreshed) st = refreshed;
      }
    } else {
      bgInitialSyncedRef.current = true;
      if (st.daemonEnabled !== termuxBgPref) {
        setTermuxBgPref(st.daemonEnabled);
      }
    }
    setBgStatus(st);
  }, [termuxBgPref]);

  useEffect(() => {
    if (!isCapacitorNative()) return;
    void refreshNativeBgStatus(true);
    const onResumeBg = () => {
      if (document.visibilityState === 'visible') {
        void refreshNativeBgStatus(false);
      }
    };
    document.addEventListener('visibilitychange', onResumeBg);
    window.addEventListener('pageshow', onResumeBg);
    return () => {
      document.removeEventListener('visibilitychange', onResumeBg);
      window.removeEventListener('pageshow', onResumeBg);
    };
  }, [refreshNativeBgStatus]);

  const handleToggleTermuxBgMode = useCallback(async () => {
    if (!isCapacitorNative() || togglingBgMode) return;
    const nextVal = !termuxBgPref;
    setTogglingBgMode(true);
    try {
      setTermuxBgPref(nextVal);
      if (nextVal && bgStatus && !bgStatus.notificationsGranted) {
        await requestNativeNotificationPermission();
      }
      await setNativePersistentBackgroundMode(nextVal);
      const st = await getNativeBackgroundStatus();
      if (st) setBgStatus(st);
    } finally {
      setTogglingBgMode(false);
    }
  }, [bgStatus, termuxBgPref, togglingBgMode]);

  const handleRequestBatteryWhitelist = useCallback(async () => {
    if (!isCapacitorNative() || requestingBattery) return;
    setRequestingBattery(true);
    try {
      await requestNativeIgnoreBatteryOptimizations();
      window.setTimeout(() => {
        void refreshNativeBgStatus(false);
      }, 900);
    } finally {
      setRequestingBattery(false);
    }
  }, [refreshNativeBgStatus, requestingBattery]);

  const handleRequestBgNotifPermission = useCallback(async () => {
    if (!isCapacitorNative()) return;
    await requestNativeNotificationPermission();
    window.setTimeout(() => {
      void refreshNativeBgStatus(false);
    }, 800);
  }, [refreshNativeBgStatus]);

  useEffect(() => {
    writeStoredLocalJobs(jobs);
  }, [jobs]);

  useEffect(() => {
    writeStoredActiveJobId(activeJobId);
  }, [activeJobId]);

  // Auto-SEO & FB Reels upload helper state (persisted so user never retypes titles/hashtags)
  const initialSeoPrefs = useMemo(() => readStoredSeoPrefs(), []);
  const [seoBaseTitles, setSeoBaseTitles] = useState<Record<string, string>>(
    () => initialSeoPrefs.baseTitles || {}
  );
  const [seoStyle, setSeoStyle] = useState<SeoStyle>(initialSeoPrefs.style || 'story');
  const [seoHashtags, setSeoHashtags] = useState<string>(
    initialSeoPrefs.hashtags || DEFAULT_SEO_HASHTAGS
  );

  useEffect(() => {
    try {
      const trimmedTitles: Record<string, string> = {};
      for (const [k, v] of Object.entries(seoBaseTitles).slice(-30)) {
        trimmedTitles[k] = v;
      }
      localStorage.setItem(
        SEO_PREFS_STORAGE_KEY,
        JSON.stringify({
          style: seoStyle,
          hashtags: seoHashtags,
          baseTitles: trimmedTitles,
        })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [seoBaseTitles, seoStyle, seoHashtags]);

  const [copiedSegmentKey, setCopiedSegmentKey] = useState<string | null>(null);
  const [videoPlaybackError, setVideoPlaybackError] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<{
    key: string;
    label: string;
    pct: number;
  } | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);
  const [uploadGuide, setUploadGuide] = useState<{
    jobId: string;
    partIndex: number;
    seoTitle: string;
    fullText: string;
    filename: string;
    seg: VideoSegment;
  } | null>(null);

  const activeJob = useMemo(
    () => jobs.find((j) => j.id === activeJobId) || null,
    [jobs, activeJobId]
  );

  const activeBaseSeoTitle = useMemo(() => {
    if (!activeJob) return 'Video Reels Pilihan';
    const custom = seoBaseTitles[activeJob.id];
    if (custom !== undefined) return custom;
    return extractCleanBaseTitle(activeJob.metadata?.title);
  }, [activeJob, seoBaseTitles]);

  const activeSegment: VideoSegment | null = useMemo(() => {
    if (!activeJob || !activeJob.segments.length) return null;
    if (selectedSegmentIndex !== null) {
      return activeJob.segments.find((s) => s.index === selectedSegmentIndex) || activeJob.segments[0];
    }
    return activeJob.segments[0];
  }, [activeJob, selectedSegmentIndex]);

  const activeSegmentSeo: GeneratedSeoOutput | null = useMemo(() => {
    if (!activeJob || !activeSegment) return null;
    return buildSegmentSeoTitle({
      baseTitle: activeBaseSeoTitle,
      partIndex: activeSegment.index,
      totalParts: activeJob.segments.length,
      style: seoStyle,
      hashtags: seoHashtags,
    });
  }, [activeJob, activeSegment, activeBaseSeoTitle, seoStyle, seoHashtags]);

  const copyTextToClipboard = useCallback(async (text: string, segmentKey?: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    if (segmentKey) {
      setCopiedSegmentKey(segmentKey);
      window.setTimeout(() => {
        setCopiedSegmentKey((curr) => (curr === segmentKey ? null : curr));
      }, 2200);
    }
  }, []);

  const writeBlobInChunksToNative = useCallback(
    async (
      rawBlob: Blob,
      path: string,
      directory: Directory,
      onChunkPct?: (pct: number) => void
    ): Promise<string> => {
      const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB per IPC write for low-RAM safety
      let offset = 0;
      let uri = '';
      if (rawBlob.size === 0) {
        const res = await Filesystem.writeFile({
          path,
          data: '',
          directory,
          recursive: true,
        });
        return res.uri;
      }
      while (offset < rawBlob.size) {
        const end = Math.min(rawBlob.size, offset + CHUNK_SIZE);
        const base64Chunk = await blobToBase64(rawBlob.slice(offset, end));
        if (offset === 0) {
          const res = await Filesystem.writeFile({
            path,
            data: base64Chunk,
            directory,
            recursive: true,
          });
          uri = res.uri;
        } else {
          await Filesystem.appendFile({
            path,
            data: base64Chunk,
            directory,
          });
        }
        offset = end;
        if (onChunkPct) {
          onChunkPct(Math.round((offset / rawBlob.size) * 100));
        }
      }
      if (!uri) {
        const uriRes = await Filesystem.getUri({ path, directory });
        uri = uriRes.uri;
      }
      return uri;
    },
    []
  );

  const saveBlobToUserDevice = useCallback(
    async (rawBlob: Blob, filename: string, keyMarker: string): Promise<string> => {
      let outName = filename.includes('.') ? filename : `${filename}.mp4`;
      if (rawBlob.type.includes('webm') && outName.toLowerCase().endsWith('.mp4')) {
        outName = outName.replace(/\.mp4$/i, '.webm');
      }

      if (isCapacitorNative()) {
        setDownloadProgress({
          key: keyMarker,
          label: `Menyimpan ${outName} ke Galeri HP...`,
          pct: 35,
        });

        try {
          await Filesystem.requestPermissions();
        } catch {
          // ignore on Android 10+ scoped storage
        }

        const mimeType =
          rawBlob.type || (outName.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4');
        const tempPath = `ReelsCutter_tmp_${Date.now()}_${outName}`;
        let cacheUri = '';
        let lastNativeError: unknown = null;

        // 1. Write to app CACHE in 3 MB chunks (no permission required & safe for large MP4s)
        try {
          cacheUri = await writeBlobInChunksToNative(rawBlob, tempPath, Directory.Cache, (p) => {
            setDownloadProgress({
              key: keyMarker,
              label: `Menyiapkan file ${outName} (${Math.round(35 + p * 0.45)}%)...`,
              pct: Math.min(82, Math.round(35 + p * 0.45)),
            });
          });
        } catch (cacheErr) {
          lastNativeError = cacheErr;
        }

        // 2. Primary Android path: commit from CACHE into Galeri HP (Movies/ReelsCutter) via MediaSave plugin
        if (cacheUri) {
          try {
            setDownloadProgress({
              key: keyMarker,
              label: `Menyimpan ${outName} ke Galeri HP (Movies/ReelsCutter)...`,
              pct: 92,
            });
            const savedRes = await MediaSave.saveVideoToGallery({
              uri: cacheUri,
              filename: outName,
              mimeType,
            });
            await Filesystem.deleteFile({ path: tempPath, directory: Directory.Cache }).catch(
              () => undefined
            );
            return savedRes?.location || `Galeri HP · Movies/ReelsCutter/${outName}`;
          } catch (mediaErr) {
            lastNativeError = mediaErr;
          }
        }

        // 3. Fallback to public Android shared folders (Documents / Download)
        const publicTargets: Array<{ dir: Directory; path: string; label: string }> = [
          {
            dir: Directory.Documents,
            path: `ReelsCutter/${outName}`,
            label: `Documents/ReelsCutter/${outName}`,
          },
          {
            dir: Directory.ExternalStorage,
            path: `Download/ReelsCutter/${outName}`,
            label: `Download/ReelsCutter/${outName}`,
          },
        ];

        for (const target of publicTargets) {
          try {
            setDownloadProgress({
              key: keyMarker,
              label: `Menulis ${outName} ke ${target.label}...`,
              pct: 90,
            });
            await writeBlobInChunksToNative(rawBlob, target.path, target.dir);
            if (cacheUri) {
              await Filesystem.deleteFile({ path: tempPath, directory: Directory.Cache }).catch(
                () => undefined
              );
            }
            return target.label;
          } catch (dirErr) {
            lastNativeError = dirErr;
          }
        }

        // 4. Fallback via native Android Share Sheet from CACHE so user can Save to Files/Galeri
        if (cacheUri && Capacitor.isPluginAvailable('Share')) {
          try {
            await Share.share({
              title: outName,
              files: [cacheUri],
              dialogTitle: 'Simpan atau Bagikan Video',
            });
            return `Dibagikan/disimpan melalui menu sistem (${outName})`;
          } catch (shareErr) {
            lastNativeError = shareErr;
          }
        }

        const errDetail =
          lastNativeError instanceof Error ? lastNativeError.message : String(lastNativeError || '');
        if (/not implemented|unimplemented/i.test(errDetail) || !Capacitor.isPluginAvailable('Filesystem')) {
          throw new Error(
            'Plugin penyimpanan native belum terpasang di APK ini. Silakan pasang APK versi terbaru dari Admin.'
          );
        }
        throw new Error(
          errDetail
            ? `Gagal menyimpan video ke HP: ${errDetail}`
            : 'Gagal menyimpan video ke penyimpanan HP. Periksa izin penyimpanan aplikasi di Pengaturan HP.'
        );
      }

      const blobUrl = URL.createObjectURL(rawBlob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = outName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      return `Folder Download (${outName})`;
    },
    [writeBlobInChunksToNative]
  );

  const fetchSegmentBlob = useCallback(
    async (
      seg: VideoSegment,
      filename: string,
      keyMarker: string
    ): Promise<{ blob: Blob; outName: string }> => {
      let outName = filename.includes('.') ? filename : `${filename}.mp4`;
      if (seg.streamUrl.startsWith('blob:') || seg.streamUrl.startsWith('data:')) {
        setDownloadProgress({
          key: keyMarker,
          label: `Menyiapkan ${outName}...`,
          pct: 25,
        });
        const blob = await fetch(seg.downloadUrl || seg.streamUrl).then((r) => r.blob());
        if (blob.type.includes('webm') && outName.toLowerCase().endsWith('.mp4')) {
          outName = outName.replace(/\.mp4$/i, '.webm');
        }
        return { blob, outName };
      }

      setDownloadProgress({
        key: keyMarker,
        label: `Menyiapkan ${outName}...`,
        pct: 1,
      });

      const CHUNK_SIZE = 1536 * 1024;
      const chunks: BlobPart[] = [];
      let offset = 0;
      let totalSize = seg.sizeBytes || 0;
      let retries = 0;
      const MAX_RETRIES = 30;

      while (true) {
        const endByte =
          totalSize > 0
            ? Math.min(totalSize - 1, offset + CHUNK_SIZE - 1)
            : offset + CHUNK_SIZE - 1;

        try {
          const resp = await fetch(apiUrl(seg.streamUrl), {
            headers: {
              Range: `bytes=${offset}-${endByte}`,
              ...(activeStudioBearer ? { Authorization: `Bearer ${activeStudioBearer}` } : {}),
            },
            cache: 'no-store',
          });

          if (resp.status !== 206 && resp.status !== 200) {
            if (resp.status === 416 && totalSize > 0 && offset >= totalSize) {
              break;
            }
            let errMsg = `Gagal mengunduh segmen (HTTP ${resp.status}).`;
            try {
              const errJson = await parseJsonSafe<{ error?: string }>(resp);
              if (errJson?.error) errMsg = errJson.error;
            } catch {
              // ignore non-json
            }
            throw new Error(errMsg);
          }

          const contentType = (resp.headers.get('content-type') || '').toLowerCase();
          if (!contentType.includes('video/')) {
            throw new Error('Respons server bukan file video MP4 yang valid.');
          }

          if (resp.status === 206) {
            const contentRange = resp.headers.get('content-range') || '';
            const match = contentRange.match(/bytes\s+(\d+)-(\d+)\/(\d+)/i);
            if (match) {
              totalSize = Number(match[3]);
            }
            const buf = await resp.arrayBuffer();
            if (buf.byteLength === 0) break;
            chunks.push(buf);
            offset += buf.byteLength;
            retries = 0;

            const pct =
              totalSize > 0 ? Math.min(95, Math.round((offset / totalSize) * 95)) : 50;
            setDownloadProgress({
              key: keyMarker,
              label: `Mengunduh Part ${String(seg.index).padStart(2, '0')} (${pct}% · ${(
                offset /
                (1024 * 1024)
              ).toFixed(1)} MB)...`,
              pct,
            });

            if (totalSize > 0 && offset >= totalSize) {
              break;
            }
            continue;
          }

          // Full 200 OK fallback (server ignored Range): replace any partial buffer cleanly
          const len = Number(resp.headers.get('content-length') || 0);
          if (len > 0) totalSize = len;
          const buf = await resp.arrayBuffer();
          chunks.length = 0;
          if (buf.byteLength > 0) {
            chunks.push(buf);
          }
          offset = buf.byteLength;
          break;
        } catch (err) {
          retries += 1;
          const isNetworkAbort =
            err instanceof TypeError ||
            (err instanceof Error && err.name === 'AbortError');
          if (retries <= MAX_RETRIES && (offset > 0 || isNetworkAbort)) {
            if (retries >= 3) {
              setDownloadProgress({
                key: keyMarker,
                label: `Melanjutkan unduhan (${(offset / (1024 * 1024)).toFixed(1)} MB tersimpan)...`,
                pct: totalSize > 0 ? Math.min(95, Math.round((offset / totalSize) * 95)) : 10,
              });
            }
            await new Promise<void>((r) => window.setTimeout(r, 900));
            continue;
          }
          throw err;
        }
      }

      const totalReceived = chunks.reduce(
        (acc, item) => acc + (item instanceof ArrayBuffer ? item.byteLength : 0),
        0
      );
      if (totalReceived === 0 || (totalSize > 0 && totalReceived < totalSize)) {
        throw new Error('File unduhan tidak lengkap. Silakan coba ulangi.');
      }

      return { blob: new Blob(chunks, { type: 'video/mp4' }), outName };
    },
    [activeStudioBearer]
  );

  const handleDownloadSegment = useCallback(
    async (seg: VideoSegment, filename: string, keyMarker: string) => {
      setDownloadError(null);
      setDownloadNotice(null);
      try {
        if (seg.nativeUri && isCapacitorNative()) {
          const outName = filename.includes('.')
            ? filename
            : `${filename}${seg.filename.toLowerCase().endsWith('.webm') ? '.webm' : '.mp4'}`;
          const mime = outName.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4';
          setDownloadProgress({
            key: keyMarker,
            label: `Menyimpan ${outName} ke Galeri HP (Movies/ReelsCutter)...`,
            pct: 75,
          });
          const savedRes = await MediaSave.saveVideoToGallery({
            uri: seg.nativeUri,
            filename: outName,
            mimeType: mime,
          });
          setDownloadNotice(
            `Tersimpan: ${savedRes?.location || `Galeri HP · Movies/ReelsCutter/${outName}`}`
          );
          return;
        }
        const { blob, outName } = await fetchSegmentBlob(seg, filename, keyMarker);
        const savedAt = await saveBlobToUserDevice(blob, outName, keyMarker);
        setDownloadNotice(`Tersimpan: ${savedAt}`);
      } catch (err) {
        setDownloadError(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal menyimpan file video ke penyimpanan perangkat.'
        );
      } finally {
        setDownloadProgress((curr) => (curr?.key === keyMarker ? null : curr));
      }
    },
    [fetchSegmentBlob, saveBlobToUserDevice]
  );

  const handleDownloadAllSequentially = useCallback(
    async (job: VideoJob) => {
      for (const seg of job.segments) {
        const seo = buildSegmentSeoTitle({
          baseTitle: seoBaseTitles[job.id] ?? extractCleanBaseTitle(job.metadata?.title),
          partIndex: seg.index,
          totalParts: job.segments.length,
          style: seoStyle,
          hashtags: seoHashtags,
        });
        await handleDownloadSegment(seg, seo.filename, `${job.id}:all`);
      }
    },
    [handleDownloadSegment, seoBaseTitles, seoStyle, seoHashtags]
  );

  const handleUploadToFbReels = useCallback(
    async (seg: VideoSegment, seo: GeneratedSeoOutput, targetJobOverride?: VideoJob) => {
      const targetJob = targetJobOverride || activeJob;
      if (!targetJob) return;
      const key = `${targetJob.id}:${seg.index}`;
      const uploadMarker = `upload:${key}`;
      setDownloadError(null);
      setDownloadNotice(null);
      void copyTextToClipboard(seo.fullText, key);

      try {
        if (seg.nativeUri && isCapacitorNative()) {
          const outName = seo.filename.includes('.')
            ? seo.filename
            : `${seo.filename}${seg.filename.toLowerCase().endsWith('.webm') ? '.webm' : '.mp4'}`;
          const mime = outName.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4';
          setDownloadProgress({
            key: uploadMarker,
            label: `Membuka Upload Facebook Reels (${outName})...`,
            pct: 80,
          });
          const res = await MediaSave.shareToFacebookReels({
            uri: seg.nativeUri,
            mimeType: mime,
            caption: seo.fullText,
          });
          toggleSegmentUploaded(targetJob.id, seg.index, true);
          setDownloadNotice(
            res?.launched === 'facebook-reels'
              ? `Video ${outName} langsung dibuka di Facebook Upload Reels & ditandai Sudah Upload! Judul SEO sudah disalin.`
              : `Video ${outName} dibuka ke Facebook & ditandai Sudah Upload! Pilih "Reels" lalu tempel judul SEO.`
          );
          return;
        }
        const { blob, outName } = await fetchSegmentBlob(seg, seo.filename, uploadMarker);
        const rawMime =
          blob.type || (outName.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4');
        const mime =
          rawMime.split(';')[0].trim().toLowerCase() ||
          (outName.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4');
        if (isCapacitorNative() && Capacitor.isPluginAvailable('Filesystem')) {
          setDownloadProgress({
            key: uploadMarker,
            label: `Menyiapkan ${outName} untuk Upload Facebook Reels...`,
            pct: 60,
          });
          const sharePath = `ReelsCutter/${outName}`;
          const fileUri = await writeBlobInChunksToNative(
            blob,
            sharePath,
            Directory.Cache,
            (p) => {
              setDownloadProgress({
                key: uploadMarker,
                label: `Menyiapkan ${outName} untuk Upload Facebook Reels (${Math.round(60 + p * 0.3)}%)...`,
                pct: Math.min(92, Math.round(60 + p * 0.3)),
              });
            }
          );
          if (fileUri) {
            let finalShareUri = fileUri;
            if (mime === 'video/mp4' && MediaSave.normalizeMp4) {
              try {
                const norm = await MediaSave.normalizeMp4({
                  uri: fileUri,
                  filename: outName,
                  jobId: targetJob.id,
                });
                if (norm?.normalized && norm.uri) {
                  finalShareUri = norm.uri;
                }
              } catch {
                // fallback to original cached fileUri
              }
            }
            try {
              const res = await MediaSave.shareToFacebookReels({
                uri: finalShareUri,
                mimeType: mime,
                caption: seo.fullText,
              });
              toggleSegmentUploaded(targetJob.id, seg.index, true);
              setDownloadNotice(
                res?.launched === 'facebook-reels'
                  ? `Video ${outName} langsung dibuka di Facebook Upload Reels & ditandai Sudah Upload! Judul SEO sudah disalin.`
                  : `Video ${outName} dibuka ke aplikasi Facebook & ditandai Sudah Upload! Pilih "Reels" lalu tempel judul SEO.`
              );
              return;
            } catch {
              if (Capacitor.isPluginAvailable('Share')) {
                await Share.share({
                  title: seo.title,
                  text: seo.fullText,
                  files: [finalShareUri],
                  dialogTitle: 'Pilih Facebook → Reels untuk Upload Video',
                });
                toggleSegmentUploaded(targetJob.id, seg.index, true);
                setDownloadNotice(
                  `Video ${outName} dikirim & ditandai Sudah Upload! Pilih ikon Facebook → Reels untuk upload.`
                );
                return;
              }
            }
          }
        }

        // Mobile browser Web Share API Level 2 (attaches MP4 directly into Facebook / Reels app)
        const videoFile = new File([blob], outName, { type: mime });
        const navWithShare = navigator as unknown as {
          canShare?: (data: { files?: File[] }) => boolean;
          share?: (data: { files?: File[]; title?: string; text?: string }) => Promise<void>;
        };
        if (
          typeof navWithShare.share === 'function' &&
          typeof navWithShare.canShare === 'function' &&
          navWithShare.canShare({ files: [videoFile] })
        ) {
          await navWithShare.share({
            files: [videoFile],
            title: seo.title,
            text: seo.fullText,
          });
          toggleSegmentUploaded(targetJob.id, seg.index, true);
          setDownloadNotice(
            `Video ${outName} dibagikan & ditandai Sudah Upload! Tempel judul SEO jika belum terisi otomatis.`
          );
          return;
        }

        // Desktop browser fallback: auto-save MP4 first + show quick upload guide & FB Reels create button
        const savedAt = await saveBlobToUserDevice(blob, outName, uploadMarker);
        toggleSegmentUploaded(targetJob.id, seg.index, true);
        setDownloadNotice(
          `Video tersimpan (${savedAt}), judul SEO disalin & ditandai Sudah Upload! Klik "Buka FB Reels Web" untuk mengunggah.`
        );
        setUploadGuide({
          jobId: targetJob.id,
          partIndex: seg.index,
          seoTitle: seo.title,
          fullText: seo.fullText,
          filename: outName,
          seg,
        });
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        setDownloadError(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal membagikan video ke Facebook Reels. Silakan simpan video terlebih dahulu.'
        );
      } finally {
        setDownloadProgress((curr) => (curr?.key === uploadMarker ? null : curr));
      }
    },
    [
      activeJob,
      copyTextToClipboard,
      fetchSegmentBlob,
      saveBlobToUserDevice,
      toggleSegmentUploaded,
      writeBlobInChunksToNative,
    ]
  );

  // Clean up object URL for logo preview
  useEffect(() => {
    if (!watermarkLogoFile) {
      setWatermarkLogoPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(watermarkLogoFile);
    setWatermarkLogoPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [watermarkLogoFile]);

  const clearLicenseAuth = useCallback(() => {
    setLicenseToken(null);
    setLicenseSession(null);
    writeStoredLicenseAuth(null);
  }, []);

  const persistLicenseAuth = useCallback((token: string, session: ActiveLicenseSession) => {
    setLicenseToken(token);
    setLicenseSession(session);
    writeStoredLicenseAuth({ token, session });
  }, []);

  const silentlyRenewLicenseToken = useCallback(async (): Promise<string | null> => {
    const savedKey = licenseSession?.key || readStoredLicenseAuth()?.session?.key;
    if (!savedKey) return null;
    try {
      const identity = await getDeviceIdentity();
      const reAuth = await resilientJsonFetch(
        licenseUrl('/api/license/activate'),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            licenseKey: savedKey,
            deviceId: identity.deviceId,
            deviceLabel: identity.deviceLabel,
          }),
        },
        2
      );
      const ct = (reAuth.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('application/json')) {
        const reData = await parseJsonSafe<{
          token?: string;
          license?: ActiveLicenseSession;
        }>(reAuth);
        if (reAuth.ok && reData.token && reData.license) {
          persistLicenseAuth(reData.token, reData.license);
          return reData.token;
        }
        if (reAuth.status === 401 || reAuth.status === 403 || reAuth.status === 404) {
          clearLicenseAuth();
        }
      }
      return null;
    } catch {
      // Transient network error while waking from minimize: preserve current cached auth
      return null;
    }
  }, [licenseSession?.key, clearLicenseAuth, persistLicenseAuth]);

  const refreshLicenseSession = useCallback(async () => {
    if (!licenseToken) return;
    try {
      const resp = await resilientJsonFetch(
        licenseUrl('/api/license/me'),
        {
          headers: {
            Authorization: `Bearer ${licenseToken}`,
            'X-License-Token': licenseToken,
          },
        },
        2
      );
      if (resp.status === 401) {
        await silentlyRenewLicenseToken();
        return;
      }
      if (resp.status === 403) {
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('application/json')) {
          clearLicenseAuth();
        }
        return;
      }
      if (resp.ok) {
        const data = await parseJsonSafe<{ license?: ActiveLicenseSession }>(resp);
        if (data.license) {
          persistLicenseAuth(licenseToken, data.license);
        }
      }
    } catch {
      // ignore transient network check so minimizing/offline never logs user out
    }
  }, [licenseToken, silentlyRenewLicenseToken, clearLicenseAuth, persistLicenseAuth]);

  useEffect(() => {
    if (!licenseToken) return;
    void refreshLicenseSession();
    const timer = window.setInterval(() => {
      void refreshLicenseSession();
    }, 60000);
    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        void refreshLicenseSession();
      }
    };
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('pageshow', handleResume);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('pageshow', handleResume);
    };
  }, [licenseToken, refreshLicenseSession]);

  const fetchJobs = useCallback(async () => {
    if (!activeStudioBearer) {
      setJobs([]);
      return;
    }
    if (!hasVideoBackendServer()) {
      return;
    }
    try {
      const resp = await resilientJsonFetch(
        apiUrl('/api/jobs'),
        {
          headers: { Authorization: `Bearer ${activeStudioBearer}` },
        },
        3
      );
      if (resp.status === 401) {
        if (licenseToken) {
          void refreshLicenseSession();
        }
        return;
      }
      if (!resp.ok) return;
      const data = await parseJsonSafe<{ jobs: VideoJob[] }>(resp);
      setJobs(Array.isArray(data.jobs) ? data.jobs : []);
      if (data.jobs.length > 0) {
        setActiveJobId((curr) => curr ?? data.jobs[0].id);
        setSelectedSegmentIndex((curr) => curr ?? data.jobs[0].segments[0]?.index ?? null);
      }
    } catch {
      // silent retry on next poll
    }
  }, [activeStudioBearer, licenseToken, refreshLicenseSession]);

  useEffect(() => {
    if (activeStudioBearer && hasVideoBackendServer()) {
      void fetchJobs();
    }
  }, [activeStudioBearer, fetchJobs]);

  const upsertLocalJobState = useCallback(
    (job: VideoJob, opts?: { preserveExistingConfig?: boolean }) => {
      setActiveJobId((curr) => curr || job.id);
      setJobs((prev) => {
        const existing = prev.find((j) => j.id === job.id);
        if (!existing) return [job, ...prev];
        const mergedMetadata =
          existing.metadata?.title &&
          existing.metadata.title !== 'Video ReelsCutter' &&
          (!job.metadata?.title || job.metadata.title === 'Video ReelsCutter')
            ? job.metadata
              ? {
                  ...job.metadata,
                  title: existing.metadata.title,
                  thumbnailUrl: existing.metadata.thumbnailUrl ?? job.metadata.thumbnailUrl,
                }
              : existing.metadata
            : job.metadata;
        const merged: VideoJob = opts?.preserveExistingConfig
          ? {
              ...job,
              config: existing.config || job.config,
              metadata: mergedMetadata,
            }
          : job;
        return prev.map((j) => (j.id === job.id ? merged : j));
      });
    },
    []
  );

  const fallbackConfigRef = useRef<PipelineConfig>({
    sourceType,
    autoCut,
    cutIntervalMinutes: cutIntervalSeconds / 60,
    cutIntervalSeconds,
    muteBacksound,
    vocalMode,
    watermarkEnabled,
    watermarkText,
    watermarkPosition,
    watermarkOpacity,
    hasCustomLogo: false,
    partTitleOverlayEnabled,
    partTitleOverlayText: partTitleOverlayText.trim() || undefined,
  });

  useEffect(() => {
    fallbackConfigRef.current = {
      sourceType,
      autoCut,
      cutIntervalMinutes: cutIntervalSeconds / 60,
      cutIntervalSeconds,
      muteBacksound,
      vocalMode,
      watermarkEnabled,
      watermarkText,
      watermarkPosition,
      watermarkOpacity,
      hasCustomLogo: false,
      partTitleOverlayEnabled,
      partTitleOverlayText: partTitleOverlayText.trim() || undefined,
    };
  }, [
    sourceType,
    autoCut,
    cutIntervalSeconds,
    muteBacksound,
    vocalMode,
    watermarkEnabled,
    watermarkText,
    watermarkPosition,
    watermarkOpacity,
    partTitleOverlayEnabled,
    partTitleOverlayText,
  ]);

  // Re-attach cleanly to Android ForegroundService background jobs after minimize/exit/reopen
  const syncNativeBackgroundJobs = useCallback(async () => {
    if (!isCapacitorNative() || !activeStudioBearer) return;
    try {
      const nativeState = await listNativeBackgroundJobs();
      const pendingFb = readStoredPendingFbJob();
      const fallbackConfig = fallbackConfigRef.current;

      const activeCutIds = new Set<string>();
      const liveNativeIds = new Set<string>();
      for (const cut of nativeState.cuts || []) {
        const jId = cut.jobId || '';
        if (!jId) continue;
        activeCutIds.add(jId);
        liveNativeIds.add(jId);
        const segs = mapNativeCutSegments(cut.segments);
        const cfg = pendingFb?.jobId === jId ? pendingFb.config : fallbackConfig;
        const jobTitle = cut.title || pendingFb?.fbTitle || 'Video ReelsCutter';
        const jobCreatedAt = cut.createdAt || pendingFb?.createdAt || new Date().toISOString();

        if (cut.status === 'completed' && segs.length > 0) {
          if (pendingFb?.jobId === jId) writeStoredPendingFbJob(null);
          upsertLocalJobState(
            {
              id: jId,
              createdAt: jobCreatedAt,
              status: 'completed',
              progress: 100,
              stepLabel: cut.stepLabel || `Selesai memotong ${segs.length} bagian!`,
              config: cfg,
              metadata: {
                title: jobTitle,
                duration: cut.durationSec || 0,
                width: cut.width || 720,
                height: cut.height || 1280,
                hasAudio: true,
                audioChannels: 2,
                estimatedSegments: segs.length,
              },
              segments: segs,
            },
            { preserveExistingConfig: true }
          );
          setSelectedSegmentIndex((curr) => curr ?? segs[0]?.index ?? null);
        } else if (cut.status === 'error') {
          if (pendingFb?.jobId === jId) writeStoredPendingFbJob(null);
          upsertLocalJobState(
            {
              id: jId,
              createdAt: jobCreatedAt,
              status: 'error',
              progress: 0,
              stepLabel: 'Pemrosesan video gagal',
              errorMessage: cut.error || 'Pemrosesan video di perangkat gagal.',
              config: cfg,
              segments: [],
            },
            { preserveExistingConfig: true }
          );
        } else if (cut.status === 'processing' && !reattachingJobIdsRef.current.has(`cut:${jId}`)) {
          reattachingJobIdsRef.current.add(`cut:${jId}`);
          setActiveJobId(jId);
          upsertLocalJobState(
            {
              id: jId,
              createdAt: jobCreatedAt,
              status: 'processing',
              progress: Math.min(97, Math.max(36, 36 + Math.round((cut.progress || 0) * 0.6))),
              stepLabel: cut.stepLabel || 'Melanjutkan pemotongan latar belakang...',
              config: cfg,
              metadata: {
                title: jobTitle,
                duration: cut.durationSec || 0,
                width: cut.width || 720,
                height: cut.height || 1280,
                hasAudio: true,
                audioChannels: 2,
                estimatedSegments: cut.estimatedSegments || 1,
              },
              segments: segs,
            },
            { preserveExistingConfig: true }
          );

          void pollNativeCutJobUntilDone({
            jobId: jId,
            createdAt: jobCreatedAt,
            sourceTitle: jobTitle,
            config: cfg,
            knownDuration: cut.durationSec,
            knownWidth: cut.width,
            knownHeight: cut.height,
            knownParts: cut.estimatedSegments,
            onJobUpdate: upsertLocalJobState,
          })
            .then((finished) => {
              if (pendingFb?.jobId === jId) writeStoredPendingFbJob(null);
              if (finished.segments.length > 0) {
                setSelectedSegmentIndex((curr) => curr ?? finished.segments[0].index);
              }
            })
            .catch((err) => {
              if (pendingFb?.jobId === jId) writeStoredPendingFbJob(null);
              upsertLocalJobState({
                id: jId,
                createdAt: jobCreatedAt,
                status: 'error',
                progress: 0,
                stepLabel: 'Pemrosesan video gagal',
                errorMessage: err instanceof Error ? err.message : 'Gagal memproses video.',
                config: cfg,
                segments: [],
              });
            })
            .finally(() => {
              reattachingJobIdsRef.current.delete(`cut:${jId}`);
            });
        }
      }

      for (const dl of nativeState.downloads || []) {
        const jId = dl.jobId || '';
        if (jId) liveNativeIds.add(jId);
        if (
          !jId ||
          dl.cutAlreadyStarted ||
          activeCutIds.has(jId) ||
          reattachingJobIdsRef.current.has(`dl:${jId}`) ||
          reattachingJobIdsRef.current.has(`cut:${jId}`)
        ) {
          continue;
        }
        const cfg = pendingFb?.jobId === jId ? pendingFb.config : { ...fallbackConfig, sourceType: 'facebook' as SourceType };
        const dlTitle = dl.title || pendingFb?.fbTitle || 'Video Facebook Reels';
        const dlCreated = dl.createdAt || pendingFb?.createdAt || new Date().toISOString();

        if (dl.status === 'error') {
          if (pendingFb?.jobId === jId) writeStoredPendingFbJob(null);
          upsertLocalJobState({
            id: jId,
            createdAt: dlCreated,
            status: 'error',
            progress: 0,
            stepLabel: 'Gagal mengunduh video Facebook',
            errorMessage: dl.error || 'Gagal mengunduh video dari Facebook.',
            config: cfg,
            segments: [],
          });
          continue;
        }

        reattachingJobIdsRef.current.add(`dl:${jId}`);
        reattachingJobIdsRef.current.add(`cut:${jId}`);
        setActiveJobId(jId);
        void (async () => {
          try {
            let fileUri = dl.fileUri || '';
            let totalBytes = dl.totalBytes || dl.loadedBytes || 0;
            let cutAlreadyStarted = Boolean(dl.cutAlreadyStarted);
            if ((dl.status === 'downloading' || !fileUri) && !cutAlreadyStarted) {
              const doneDl = await pollNativeFbDownloadUntilDone({
                jobId: jId,
                onProgress: (loadedMb, pct, statusNote) => {
                  const mappedProgress =
                    pct >= 0
                      ? Math.min(28, 8 + Math.round((pct / 100) * 20))
                      : Math.min(28, 8 + Math.round(20 * (1 - Math.exp(-loadedMb / 10))));
                  upsertLocalJobState({
                    id: jId,
                    createdAt: dlCreated,
                    status: 'downloading',
                    progress: mappedProgress,
                    stepLabel:
                      statusNote ||
                      (pct >= 0
                        ? `Mengunduh video Facebook (${pct}% · ${loadedMb.toFixed(1)} MB)...`
                        : `Mengunduh video Facebook (${loadedMb.toFixed(1)} MB)...`),
                    config: cfg,
                    metadata: {
                      title: dlTitle,
                      duration: 0,
                      width: 720,
                      height: 1280,
                      hasAudio: true,
                      audioChannels: 2,
                      estimatedSegments: 1,
                    },
                    segments: [],
                  });
                },
              });
              fileUri = doneDl.fileUri;
              totalBytes = doneDl.totalBytes;
              cutAlreadyStarted = Boolean(doneDl.cutAlreadyStarted);
            }
            const finished = await runBrowserLocalVideoJob({
              sourceType: 'facebook',
              videoFile: null,
              nativeSourceUri: fileUri,
              nativeSourceSizeBytes: totalBytes,
              nativeCutAlreadyStarted: cutAlreadyStarted,
              watermarkLogoFile: null,
              config: cfg,
              existingJobId: jId,
              sourceTitle: dlTitle,
              onJobUpdate: upsertLocalJobState,
            });
            writeStoredPendingFbJob(null);
            if (finished.segments.length > 0) {
              setSelectedSegmentIndex((curr) => curr ?? finished.segments[0].index);
            }
          } catch (err) {
            writeStoredPendingFbJob(null);
            upsertLocalJobState({
              id: jId,
              createdAt: dlCreated,
              status: 'error',
              progress: 0,
              stepLabel: 'Proses latar belakang gagal',
              errorMessage: err instanceof Error ? err.message : 'Gagal melanjutkan proses video.',
              config: cfg,
              segments: [],
            });
          } finally {
            reattachingJobIdsRef.current.delete(`dl:${jId}`);
            reattachingJobIdsRef.current.delete(`cut:${jId}`);
          }
        })();
      }

      // Recover any orphaned running local jobs if OS restarted process before completing
      setJobs((prev) => {
        let changed = false;
        const next = prev.map((j) => {
          const isRunningStatus =
            j.status === 'queued' ||
            j.status === 'downloading' ||
            j.status === 'analyzing' ||
            j.status === 'processing';
          if (
            j.id.startsWith('local-') &&
            isRunningStatus &&
            !liveNativeIds.has(j.id) &&
            !reattachingJobIdsRef.current.has(`dl:${j.id}`) &&
            !reattachingJobIdsRef.current.has(`cut:${j.id}`)
          ) {
            changed = true;
            return {
              ...j,
              status: 'error' as const,
              progress: 0,
              stepLabel: 'Proses latar belakang terhenti sebelumnya',
              errorMessage:
                'Sistem HP sempat menghentikan aplikasi sebelum proses selesai. Klik Proses Ulang untuk memulai kembali.',
            };
          }
          return j;
        });
        return changed ? next : prev;
      });
    } catch {
      // ignore on older APK without native background query
    }
  }, [activeStudioBearer, upsertLocalJobState]);

  useEffect(() => {
    if (!activeStudioBearer || !isCapacitorNative()) return;
    void syncNativeBackgroundJobs();
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        void syncNativeBackgroundJobs();
      }
    };
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('pageshow', onResume);
    return () => {
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('pageshow', onResume);
    };
  }, [activeStudioBearer, syncNativeBackgroundJobs]);

  // Poll active job while processing on Node.js backend, plus resume-check on visibility regain
  useEffect(() => {
    if (!activeJob || !activeStudioBearer || !hasVideoBackendServer()) return;
    if (activeJob.id.startsWith('local-')) return;
    const isRunning =
      activeJob.status === 'queued' ||
      activeJob.status === 'downloading' ||
      activeJob.status === 'analyzing' ||
      activeJob.status === 'processing';
    if (!isRunning) return;

    const pollOnce = async () => {
      try {
        const resp = await resilientJsonFetch(
          apiUrl(`/api/jobs/${activeJob.id}`),
          {
            headers: { Authorization: `Bearer ${activeStudioBearer}` },
          },
          3
        );
        if (!resp.ok) return;
        const data = await parseJsonSafe<{ job: VideoJob }>(resp);
        if (!data?.job) return;
        setJobs((prev) => {
          const exists = prev.some((item) => item.id === data.job.id);
          if (!exists) return [data.job, ...prev];
          return prev.map((item) => (item.id === data.job.id ? data.job : item));
        });
        if (data.job.status === 'completed' && data.job.segments.length > 0) {
          setSelectedSegmentIndex((curr) => curr ?? data.job.segments[0].index);
        }
      } catch {
        // ignore transient poll error
      }
    };

    const timer = window.setInterval(() => void pollOnce(), 900);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void pollOnce();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [activeJob, activeStudioBearer]);

  const handleProbeFacebook = async () => {
    if (!activeStudioBearer) return;
    setProbeError(null);
    setFbPreview(null);
    if (!facebookUrl.trim()) {
      setProbeError('Tempelkan tautan Facebook Reels atau Video terlebih dahulu.');
      return;
    }
    setProbingFb(true);
    try {
      const probeEndpoint = hasVideoBackendServer()
        ? apiUrl('/api/probe-facebook')
        : licenseUrl('/api/probe-facebook');
      let usedToken = activeStudioBearer;
      let resp = await resilientJsonFetch(
        probeEndpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${usedToken}`,
            ...(licenseToken ? { 'X-License-Token': licenseToken } : {}),
            ...(adminToken && !licenseToken ? { 'X-Admin-Token': adminToken } : {}),
          },
          body: JSON.stringify({ url: facebookUrl.trim() }),
        },
        3
      );
      if (resp.status === 401 && licenseToken) {
        const renewed = await silentlyRenewLicenseToken();
        if (renewed) {
          usedToken = renewed;
          resp = await resilientJsonFetch(
            probeEndpoint,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${renewed}`,
                'X-License-Token': renewed,
              },
              body: JSON.stringify({ url: facebookUrl.trim() }),
            },
            3
          );
        }
      }
      if (resp.status === 401 && licenseToken) {
        const errData = await parseJsonSafe<{ error?: string }>(resp).catch(() => ({
          error: undefined,
        }));
        clearLicenseAuth();
        setProbeError(errData.error || 'Sesi lisensi berakhir. Silakan aktifkan ulang key.');
        return;
      }
      const data = await parseJsonSafe<{
        title?: string;
        thumbnailUrl?: string;
        videoUrl?: string;
        error?: string;
      }>(resp);
      if (!resp.ok) {
        setProbeError(data.error || 'Tautan Facebook tidak dapat dibaca.');
        return;
      }
      setFbPreview({
        title: data.title || 'Video Facebook Reels',
        thumbnailUrl: data.thumbnailUrl,
      });
    } catch (err) {
      setProbeError(
        err instanceof Error && err.message
          ? err.message
          : 'Gagal menghubungi server untuk memeriksa tautan.'
      );
    } finally {
      setProbingFb(false);
    }
  };

  const handlePickLocalVideo = useCallback(async () => {
    setSubmitError(null);
    if (isCapacitorNative()) {
      setPickingNativeVideo(true);
      try {
        const picked = await pickNativeVideoFile();
        if (picked.supported) {
          if (!picked.cancelled) {
            setNativePickedVideo(picked.file);
            setVideoFile(null);
          }
          return;
        }
      } catch (err) {
        setSubmitError(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal memilih file video dari perangkat.'
        );
        return;
      } finally {
        setPickingNativeVideo(false);
      }
    }
    videoInputRef.current?.click();
  }, []);

  const handleStartJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStudioBearer) return;
    setSubmitError(null);

    if (sourceType === 'facebook' && !facebookUrl.trim()) {
      setSubmitError('Masukkan tautan video Reels Facebook terlebih dahulu.');
      return;
    }
    if (sourceType === 'upload' && !videoFile && !nativePickedVideo) {
      setSubmitError('Pilih file video MP4/MOV/WebM dari perangkat Anda.');
      return;
    }

    // Synchronously unlock AudioContext inside user submit gesture before async network awaits
    let preUnlockedAudioCtx: AudioContext | null = null;
    if (!hasVideoBackendServer()) {
      try {
        const AudioCtxCtor =
          typeof AudioContext !== 'undefined'
            ? AudioContext
            : (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtxCtor) {
          preUnlockedAudioCtx = new AudioCtxCtor();
          void preUnlockedAudioCtx.resume().catch(() => undefined);
        }
      } catch {
        preUnlockedAudioCtx = null;
      }
    }

    setSubmitting(true);
    try {
      if (!hasVideoBackendServer()) {
        const localJobId = `local-${Date.now()}`;
        reattachingJobIdsRef.current.add(`dl:${localJobId}`);
        reattachingJobIdsRef.current.add(`cut:${localJobId}`);
        const stopInitialKeepAlive = isCapacitorNative()
          ? await startNativeBackgroundKeepAlive(
              'Memulai Proses ReelsCutter',
              'Menjaga koneksi & layanan latar belakang tetap aktif...',
              4
            )
          : async () => undefined;

        try {
          const fetchWithBgRetry = async (url: string, init: RequestInit): Promise<Response> =>
            resilientJsonFetch(url, init, 6);

          let currentLicenseToken = licenseToken;
          if (currentLicenseToken) {
            let consumeResp = await fetchWithBgRetry(licenseUrl('/api/license/consume'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${currentLicenseToken}`,
                'X-License-Token': currentLicenseToken,
              },
            });
            if (consumeResp.status === 401) {
              const renewed = await silentlyRenewLicenseToken();
              if (renewed) {
                currentLicenseToken = renewed;
                consumeResp = await fetchWithBgRetry(licenseUrl('/api/license/consume'), {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${renewed}`,
                    'X-License-Token': renewed,
                  },
                });
              }
            }
            const consumeData = await parseJsonSafe<{
              license?: ActiveLicenseSession;
              error?: string;
            }>(consumeResp);
            if (consumeResp.status === 401) {
              clearLicenseAuth();
              setSubmitError(consumeData.error || 'Sesi lisensi berakhir.');
              return;
            }
            if (!consumeResp.ok) {
              setSubmitError(consumeData.error || 'Gagal memverifikasi kuota lisensi.');
              return;
            }
            if (consumeData.license && currentLicenseToken) {
              persistLicenseAuth(currentLicenseToken, consumeData.license);
            }
          }

          const localConfig = {
            sourceType,
            ...(sourceType === 'facebook' ? { facebookUrl: facebookUrl.trim() } : {}),
            autoCut,
            cutIntervalMinutes: cutIntervalSeconds / 60,
            cutIntervalSeconds,
            muteBacksound,
            vocalMode,
            watermarkEnabled,
            watermarkText,
            watermarkPosition,
            watermarkOpacity,
            hasCustomLogo: Boolean(watermarkLogoFile),
            partTitleOverlayEnabled,
            partTitleOverlayText: partTitleOverlayText.trim() || undefined,
          };

          let localVideoFile: File | null = videoFile;
          let nativeSourceUri: string | undefined =
            sourceType === 'upload' && nativePickedVideo ? nativePickedVideo.uri : undefined;
          let nativeSourceSizeBytes: number | undefined =
            sourceType === 'upload' && nativePickedVideo ? nativePickedVideo.sizeBytes : undefined;
          let nativeCutAlreadyStarted = false;
          let fbTitle: string | undefined =
            sourceType === 'upload' && nativePickedVideo
              ? nativePickedVideo.name.replace(/\.[^.]+$/, '') || 'Video_Lokal'
              : undefined;
          const localCreatedAt = new Date().toISOString();

          const emitLocalJob = (jobId: string, patch: Partial<VideoJob>) => {
            const nextJob: VideoJob = {
              id: jobId,
              createdAt: localCreatedAt,
              status: 'downloading',
              progress: 4,
              stepLabel: 'Menyiapkan video...',
              config: localConfig,
              segments: [],
              ...patch,
            };
            setActiveJobId(jobId);
            setJobs((prev) => {
              const exists = prev.some((j) => j.id === jobId);
              return exists ? prev.map((j) => (j.id === jobId ? nextJob : j)) : [nextJob, ...prev];
            });
          };

          if (sourceType === 'facebook') {
            emitLocalJob(localJobId, {
              status: 'downloading',
              progress: 4,
              stepLabel: 'Mengambil link video HD dari Facebook...',
            });

            try {
              const effectiveBearer = currentLicenseToken || activeStudioBearer;
              const probeEndpoint = licenseUrl('/api/probe-facebook');
              const proxyBase = licenseUrl('/api/fb-proxy');
              let probeData: {
                title?: string;
                thumbnailUrl?: string;
                videoUrl?: string;
                error?: string;
              } = {};
              let nativeAlreadyProbing = false;

              try {
                let probeResp = await fetchWithBgRetry(probeEndpoint, {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${effectiveBearer}`,
                    ...(currentLicenseToken ? { 'X-License-Token': currentLicenseToken } : {}),
                    ...(adminToken && !currentLicenseToken ? { 'X-Admin-Token': adminToken } : {}),
                  },
                  body: JSON.stringify({ url: facebookUrl.trim() }),
                });
                if (probeResp.status === 401 && currentLicenseToken) {
                  const renewed = await silentlyRenewLicenseToken();
                  if (renewed) {
                    currentLicenseToken = renewed;
                    probeResp = await fetchWithBgRetry(probeEndpoint, {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${renewed}`,
                        'X-License-Token': renewed,
                      },
                      body: JSON.stringify({ url: facebookUrl.trim() }),
                    });
                  }
                }
                if (probeResp.status === 401 && currentLicenseToken) {
                  const errData = await parseJsonSafe<{ error?: string }>(probeResp).catch(() => ({
                    error: undefined,
                  }));
                  clearLicenseAuth();
                  setSubmitError(errData.error || 'Sesi lisensi berakhir.');
                  return;
                }
                probeData = await parseJsonSafe<{
                  title?: string;
                  thumbnailUrl?: string;
                  videoUrl?: string;
                  error?: string;
                }>(probeResp);
                if (!probeResp.ok || !probeData.videoUrl) {
                  const msg =
                    probeData.error || 'Stream video Facebook tidak ditemukan atau bersifat privat.';
                  emitLocalJob(localJobId, {
                    status: 'error',
                    progress: 0,
                    stepLabel: 'Gagal mengambil tautan video Facebook',
                    errorMessage: msg,
                  });
                  setSubmitError(msg);
                  return;
                }
              } catch (probeNetErr) {
                if (isCapacitorNative()) {
                  nativeAlreadyProbing = true;
                } else {
                  throw probeNetErr;
                }
              }

              fbTitle = probeData.title || fbPreview?.title || 'Video Facebook Reels';
              if (probeData.title || probeData.thumbnailUrl) {
                setFbPreview({
                  title: fbTitle,
                  thumbnailUrl: probeData.thumbnailUrl,
                });
              }
              writeStoredPendingFbJob({
                jobId: localJobId,
                createdAt: localCreatedAt,
                fbTitle,
                config: localConfig,
              });
              emitLocalJob(localJobId, {
                status: 'downloading',
                progress: 8,
                stepLabel: nativeAlreadyProbing
                  ? 'Mengambil tautan & mengunduh di latar belakang...'
                  : 'Mengunduh video Facebook di latar belakang...',
                metadata: {
                  title: fbTitle,
                  duration: 0,
                  width: 720,
                  height: 1280,
                  hasAudio: true,
                  audioChannels: 2,
                  estimatedSegments: 1,
                },
              });

              const latestBearer = currentLicenseToken || activeStudioBearer;
              const sep = proxyBase.includes('?') ? '&' : '?';
              const proxyUrl = probeData.videoUrl
                ? `${proxyBase}${sep}url=${encodeURIComponent(probeData.videoUrl)}&token=${encodeURIComponent(latestBearer)}`
                : '';

              const handleDlProgress = (loadedMb: number, pct: number, statusNote?: string) => {
                const mappedProgress =
                  pct >= 0
                    ? Math.min(28, 8 + Math.round((pct / 100) * 20))
                    : Math.min(28, 8 + Math.round(20 * (1 - Math.exp(-loadedMb / 10))));
                emitLocalJob(localJobId, {
                  status: 'downloading',
                  progress: mappedProgress,
                  stepLabel:
                    statusNote ||
                    (pct >= 0
                      ? `Mengunduh video Facebook (${pct}% · ${loadedMb.toFixed(1)} MB)...`
                      : `Mengunduh video Facebook (${loadedMb.toFixed(1)} MB)...`),
                  metadata: {
                    title: fbTitle!,
                    duration: 0,
                    width: 720,
                    height: 1280,
                    hasAudio: true,
                    audioChannels: 2,
                    estimatedSegments: 1,
                  },
                });
              };

              const safeBaseFilename =
                fbTitle.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) ||
                'ReelsCutter_Video';
              const nativeDl = await fetchFacebookVideoNative({
                jobId: localJobId,
                createdAt: localCreatedAt,
                proxyUrl,
                directUrl: probeData.videoUrl || '',
                proxyBaseUrl: proxyBase,
                probeEndpoint,
                facebookUrl: facebookUrl.trim(),
                title: fbTitle,
                token: latestBearer,
                autoStartCut: true,
                autoCut,
                intervalSeconds: autoCut ? Math.max(5, cutIntervalSeconds || 900) : 9999999,
                baseFilename: safeBaseFilename,
                onProgress: handleDlProgress,
              });

              if (nativeDl) {
                nativeSourceUri = nativeDl.fileUri;
                nativeSourceSizeBytes = nativeDl.totalBytes;
                nativeCutAlreadyStarted = Boolean(nativeDl.cutAlreadyStarted);
                localVideoFile = null;
              } else {
                localVideoFile = await fetchFacebookVideoFile({
                  proxyUrl,
                  directUrl: probeData.videoUrl,
                  title: fbTitle,
                  token: latestBearer,
                  onProgress: handleDlProgress,
                });
              }
            } catch (fbErr) {
              writeStoredPendingFbJob(null);
              const msg =
                fbErr instanceof Error && fbErr.message
                  ? fbErr.message
                  : 'Gagal mengunduh video dari Facebook.';
              emitLocalJob(localJobId, {
                status: 'error',
                progress: 0,
                stepLabel: 'Gagal mengunduh video Facebook',
                errorMessage: msg,
              });
              setSubmitError(msg);
              return;
            }
          }

          const audioCtxForJob = preUnlockedAudioCtx;
          preUnlockedAudioCtx = null;
          try {
            const finishedJob = await runBrowserLocalVideoJob({
              sourceType,
              videoFile: localVideoFile,
              nativeSourceUri,
              nativeSourceSizeBytes,
              nativeCutAlreadyStarted,
              watermarkLogoFile,
              config: localConfig,
              existingJobId: localJobId,
              sourceTitle: fbTitle,
              audioContext: audioCtxForJob,
              onJobUpdate: (updatedJob) => {
                setActiveJobId(updatedJob.id);
                setJobs((prev) => {
                  const exists = prev.some((j) => j.id === updatedJob.id);
                  return exists
                    ? prev.map((j) => (j.id === updatedJob.id ? updatedJob : j))
                    : [updatedJob, ...prev];
                });
              },
            });
            writeStoredPendingFbJob(null);
            if (finishedJob.segments.length > 0) {
              setSelectedSegmentIndex(finishedJob.segments[0].index);
            }
          } catch (runErr) {
            writeStoredPendingFbJob(null);
            const msg =
              runErr instanceof Error && runErr.message
                ? runErr.message
                : 'Pemrosesan video di perangkat gagal.';
            emitLocalJob(localJobId, {
              status: 'error',
              progress: 0,
              stepLabel: 'Pemrosesan video gagal',
              errorMessage: msg,
            });
            setSubmitError(msg);
          }
          return;
        } finally {
          await stopInitialKeepAlive();
          reattachingJobIdsRef.current.delete(`dl:${localJobId}`);
          reattachingJobIdsRef.current.delete(`cut:${localJobId}`);
        }
      }

      const formData = new FormData();
      formData.append('sourceType', sourceType);
      if (sourceType === 'facebook') {
        formData.append('facebookUrl', facebookUrl.trim());
      }
      if (sourceType === 'upload' && videoFile) {
        formData.append('videoFile', videoFile);
      }

      formData.append('autoCut', String(autoCut));
      formData.append('cutIntervalSeconds', String(cutIntervalSeconds));
      formData.append('cutIntervalMinutes', String(cutIntervalSeconds / 60));
      formData.append('muteBacksound', String(muteBacksound));
      formData.append('vocalMode', vocalMode);
      formData.append('watermarkEnabled', String(watermarkEnabled));
      formData.append('watermarkText', watermarkText);
      formData.append('watermarkPosition', watermarkPosition);
      formData.append('watermarkOpacity', String(watermarkOpacity));
      formData.append('partTitleOverlayEnabled', String(partTitleOverlayEnabled));
      if (partTitleOverlayText.trim()) {
        formData.append('partTitleOverlayText', partTitleOverlayText.trim());
      }
      if (watermarkEnabled && watermarkLogoFile) {
        formData.append('watermarkLogo', watermarkLogoFile);
      }

      const resp = await resilientJsonFetch(
        apiUrl('/api/jobs'),
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${activeStudioBearer}` },
          body: formData,
        },
        2
      );
      const data = await parseJsonSafe<{ job?: VideoJob; error?: string }>(resp);
      if (!resp.ok || !data.job) {
        setSubmitError(data.error || 'Gagal memulai pemrosesan video.');
        return;
      }

      setJobs((prev) => [data.job!, ...prev]);
      setActiveJobId(data.job.id);
      setSelectedSegmentIndex(null);
      void refreshLicenseSession();
    } catch (err) {
      setSubmitError(
        err instanceof Error && err.message
          ? err.message
          : 'Koneksi ke server terputus saat mengirim pekerjaan.'
      );
    } finally {
      if (preUnlockedAudioCtx) {
        await preUnlockedAudioCtx.close().catch(() => undefined);
      }
      setSubmitting(false);
    }
  };

  const handleDeleteJob = useCallback(
    async (jobId: string) => {
      if (!activeStudioBearer) return;
      const clearUploadedMarksForJob = () => {
        setUploadedSegmentsMap((prev) => {
          const prefix = `${jobId}:`;
          if (!Object.keys(prev).some((k) => k.startsWith(prefix))) return prev;
          const next: Record<string, string> = {};
          for (const [k, v] of Object.entries(prev)) {
            if (!k.startsWith(prefix)) next[k] = v;
          }
          return next;
        });
      };
      if (!hasVideoBackendServer() || jobId.startsWith('local-')) {
        if (isCapacitorNative() && MediaSave.cleanupCutJob) {
          void MediaSave.cleanupCutJob({ jobId }).catch(() => undefined);
        }
        setJobs((prev) => prev.filter((j) => j.id !== jobId));
        clearUploadedMarksForJob();
        if (activeJobId === jobId) {
          setActiveJobId(null);
          setSelectedSegmentIndex(null);
        }
        setDownloadNotice('Riwayat video & file potongan terkait berhasil dihapus.');
        return;
      }
      try {
        const resp = await resilientJsonFetch(
          apiUrl(`/api/jobs/${jobId}`),
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${activeStudioBearer}` },
          },
          3
        );
        if (!resp.ok) {
          const errData = await parseJsonSafe<{ error?: string }>(resp).catch(() => ({
            error: undefined,
          }));
          setDownloadError(errData.error || 'Gagal menghapus riwayat video dari server.');
          return;
        }
        setJobs((prev) => prev.filter((j) => j.id !== jobId));
        clearUploadedMarksForJob();
        if (activeJobId === jobId) {
          setActiveJobId(null);
          setSelectedSegmentIndex(null);
        }
        setDownloadNotice('Riwayat video berhasil dihapus.');
      } catch (err) {
        setDownloadError(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal menghapus riwayat video. Periksa koneksi jaringan Anda.'
        );
      }
    },
    [activeJobId, activeStudioBearer]
  );

  const handleDeleteSegment = useCallback(
    async (jobId: string, seg: VideoSegment) => {
      if (seg.nativeUri && isCapacitorNative()) {
        await deleteNativeSegmentFile({
          jobId,
          uri: seg.nativeUri,
          filename: seg.filename,
        });
      }
      if (seg.streamUrl.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(seg.streamUrl);
        } catch {
          // ignore
        }
      }

      const targetJob = jobs.find((j) => j.id === jobId);
      const remainingSegs = targetJob ? targetJob.segments.filter((s) => s.index !== seg.index) : [];
      const removedWholeJob = Boolean(targetJob && remainingSegs.length === 0);
      const nextPlayIndex: number | null = remainingSegs[0]?.index ?? null;

      if (removedWholeJob && isCapacitorNative() && MediaSave.cleanupCutJob && jobId.startsWith('local-')) {
        void MediaSave.cleanupCutJob({ jobId }).catch(() => undefined);
      }

      setJobs((prev) => {
        const nextJobs: VideoJob[] = [];
        for (const j of prev) {
          if (j.id !== jobId) {
            nextJobs.push(j);
            continue;
          }
          const remaining = j.segments.filter((s) => s.index !== seg.index);
          if (remaining.length === 0) {
            continue;
          }
          nextJobs.push({
            ...j,
            segments: remaining,
            metadata: j.metadata
              ? { ...j.metadata, estimatedSegments: remaining.length }
              : undefined,
          });
        }
        return nextJobs;
      });

      setUploadedSegmentsMap((prev) => {
        const key = `${jobId}:${seg.index}`;
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });

      if (activeJobId === jobId) {
        if (removedWholeJob) {
          setActiveJobId(null);
          setSelectedSegmentIndex(null);
        } else if (selectedSegmentIndex === seg.index) {
          setSelectedSegmentIndex(nextPlayIndex);
        }
      }
      setDownloadNotice(
        `Part ${String(seg.index).padStart(2, '0')} dihapus (${formatBytes(seg.sizeBytes)} dibebaskan).`
      );
    },
    [activeJobId, jobs, selectedSegmentIndex]
  );

  const handleDeleteUploadedSegmentsForJob = useCallback(
    async (jobId: string) => {
      const target = jobs.find((j) => j.id === jobId);
      if (!target) return;
      const uploadedSegs = target.segments.filter((s) =>
        Boolean(uploadedSegmentsMap[`${jobId}:${s.index}`])
      );
      if (uploadedSegs.length === 0) return;

      for (const seg of uploadedSegs) {
        if (seg.nativeUri && isCapacitorNative()) {
          await deleteNativeSegmentFile({
            jobId,
            uri: seg.nativeUri,
            filename: seg.filename,
          });
        }
        if (seg.streamUrl.startsWith('blob:')) {
          try {
            URL.revokeObjectURL(seg.streamUrl);
          } catch {
            // ignore
          }
        }
      }

      const uploadedIdxSet = new Set(uploadedSegs.map((s) => s.index));
      const freedBytes = uploadedSegs.reduce((sum, s) => sum + (s.sizeBytes || 0), 0);
      const remainingSegs = target.segments.filter((s) => !uploadedIdxSet.has(s.index));
      const removedWholeJob = remainingSegs.length === 0;
      const nextPlayIndex: number | null = remainingSegs[0]?.index ?? null;

      if (removedWholeJob && isCapacitorNative() && MediaSave.cleanupCutJob && jobId.startsWith('local-')) {
        void MediaSave.cleanupCutJob({ jobId }).catch(() => undefined);
      }

      setJobs((prev) => {
        const nextJobs: VideoJob[] = [];
        for (const j of prev) {
          if (j.id !== jobId) {
            nextJobs.push(j);
            continue;
          }
          const remaining = j.segments.filter((s) => !uploadedIdxSet.has(s.index));
          if (remaining.length === 0) {
            continue;
          }
          nextJobs.push({
            ...j,
            segments: remaining,
            metadata: j.metadata
              ? { ...j.metadata, estimatedSegments: remaining.length }
              : undefined,
          });
        }
        return nextJobs;
      });

      setUploadedSegmentsMap((prev) => {
        const next = { ...prev };
        for (const idx of uploadedIdxSet) {
          delete next[`${jobId}:${idx}`];
        }
        return next;
      });

      if (activeJobId === jobId) {
        if (removedWholeJob) {
          setActiveJobId(null);
          setSelectedSegmentIndex(null);
        } else if (selectedSegmentIndex !== null && uploadedIdxSet.has(selectedSegmentIndex)) {
          setSelectedSegmentIndex(nextPlayIndex);
        }
      }
      setDownloadNotice(
        `${uploadedSegs.length} part yang sudah upload dihapus (${formatBytes(freedBytes)} dibebaskan).`
      );
    },
    [activeJobId, jobs, selectedSegmentIndex, uploadedSegmentsMap]
  );

  const handleMarkAllSegmentsForJob = useCallback(
    (jobId: string, nextUploaded: boolean) => {
      const target = jobs.find((j) => j.id === jobId);
      if (!target || target.segments.length === 0) return;
      const nowIso = new Date().toISOString();
      setUploadedSegmentsMap((prev) => {
        const next = { ...prev };
        for (const seg of target.segments) {
          const key = `${jobId}:${seg.index}`;
          if (nextUploaded) {
            next[key] = prev[key] || nowIso;
          } else {
            delete next[key];
          }
        }
        return next;
      });
      setDownloadNotice(
        nextUploaded
          ? `Semua ${target.segments.length} part ditandai Sudah Upload.`
          : `Status upload pada ${target.segments.length} part direset ke Belum Upload.`
      );
    },
    [jobs]
  );

  const handleCleanupAllUploadedEverywhere = useCallback(async () => {
    let totalRemoved = 0;
    let totalFreed = 0;
    const keysToRemove: string[] = [];

    for (const j of jobs) {
      for (const s of j.segments) {
        const key = `${j.id}:${s.index}`;
        if (uploadedSegmentsMap[key]) {
          totalRemoved += 1;
          totalFreed += s.sizeBytes || 0;
          keysToRemove.push(key);
          if (s.nativeUri && isCapacitorNative()) {
            await deleteNativeSegmentFile({
              jobId: j.id,
              uri: s.nativeUri,
              filename: s.filename,
            });
          }
        }
      }
    }
    if (totalRemoved === 0) return;

    const keySet = new Set(keysToRemove);
    for (const j of jobs) {
      if (
        j.segments.length > 0 &&
        j.segments.every((s) => keySet.has(`${j.id}:${s.index}`)) &&
        isCapacitorNative() &&
        MediaSave.cleanupCutJob &&
        j.id.startsWith('local-')
      ) {
        void MediaSave.cleanupCutJob({ jobId: j.id }).catch(() => undefined);
      }
    }

    setJobs((prev) => {
      const nextJobs: VideoJob[] = [];
      for (const j of prev) {
        const remaining = j.segments.filter((s) => !keySet.has(`${j.id}:${s.index}`));
        if (j.segments.length > 0 && remaining.length === 0) {
          continue;
        }
        nextJobs.push({
          ...j,
          segments: remaining,
          metadata: j.metadata
            ? { ...j.metadata, estimatedSegments: remaining.length }
            : undefined,
        });
      }
      return nextJobs;
    });

    setUploadedSegmentsMap((prev) => {
      const next = { ...prev };
      for (const k of keysToRemove) {
        delete next[k];
      }
      return next;
    });
    setDownloadNotice(
      `Bersih! ${totalRemoved} part yang sudah diupload dihapus (${formatBytes(totalFreed)} memori dibebaskan).`
    );
  }, [jobs, uploadedSegmentsMap]);

  const handleClearHistoryScope = useCallback(
    async (scope: 'failed' | 'all') => {
      const targetJobs =
        scope === 'failed'
          ? jobs.filter((j) => j.status === 'error')
          : jobs.filter(
              (j) =>
                j.status === 'completed' ||
                j.status === 'error' ||
                (!reattachingJobIdsRef.current.has(`dl:${j.id}`) &&
                  !reattachingJobIdsRef.current.has(`cut:${j.id}`))
            );
      if (targetJobs.length === 0) return;
      for (const j of targetJobs) {
        await handleDeleteJob(j.id);
      }
      setConfirmClearHistory(false);
    },
    [handleDeleteJob, jobs]
  );

  const handleRetryJob = useCallback((job: VideoJob) => {
    setSourceType(job.config.sourceType);
    if (job.config.sourceType === 'facebook' && job.config.facebookUrl) {
      setFacebookUrl(job.config.facebookUrl);
    }
    setAutoCut(job.config.autoCut);
    setCutIntervalSeconds(job.config.cutIntervalSeconds || 900);
    setMuteBacksound(job.config.muteBacksound);
    setVocalMode(job.config.vocalMode || 'standard');
    setWatermarkEnabled(job.config.watermarkEnabled);
    setWatermarkText(job.config.watermarkText || '');
    setPartTitleOverlayEnabled(Boolean(job.config.partTitleOverlayEnabled));
    setPartTitleOverlayText(job.config.partTitleOverlayText || '');
    setSubmitError(null);
    setProbeError(null);
    setActiveJobId(null);
    if (job.config.sourceType === 'upload' && !videoFile && !nativePickedVideo) {
      setDownloadNotice(
        'Pengaturan job dipulihkan. Pilih ulang file video lokal Anda lalu klik Proses & Potong Video.'
      );
    } else if (job.config.sourceType === 'facebook') {
      setDownloadNotice(
        'Pengaturan & tautan Facebook dipulihkan. Klik Proses & Potong Video untuk mengulang.'
      );
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [nativePickedVideo, videoFile]);

  const handlePasteFacebookUrl = useCallback(async () => {
    setProbeError(null);
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        const text = (await navigator.clipboard.readText()).trim();
        if (text) {
          setFacebookUrl(text);
          setDownloadNotice('Link berhasil ditempel dari papan klip.');
          return;
        }
      }
      setProbeError('Papan klip kosong. Salin tautan Facebook Reels terlebih dahulu.');
    } catch {
      setProbeError('Izin baca clipboard dibatasi browser. Silakan tempel manual di kolom link.');
    }
  }, []);

  const handleResetStudio = () => {
    setActiveJobId(null);
    setSelectedSegmentIndex(null);
    setSubmitError(null);
    setProbeError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const previewPositionClass = useMemo(() => {
    switch (watermarkPosition) {
      case 'top-left':
        return 'top-4 left-4 items-start text-left';
      case 'top-right':
        return 'top-4 right-4 items-end text-right';
      case 'bottom-left':
        return 'bottom-4 left-4 items-start text-left';
      case 'center':
        return 'inset-0 items-center justify-center text-center';
      case 'bottom-right':
      default:
        return 'bottom-4 right-4 items-end text-right';
    }
  }, [watermarkPosition]);

  const isJobRunning = Boolean(
    activeJob &&
      (activeJob.status === 'queued' ||
        activeJob.status === 'downloading' ||
        activeJob.status === 'analyzing' ||
        activeJob.status === 'processing')
  );

  // Register active Web MediaSession so mobile browsers keep background workers prioritized
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      if (isJobRunning && activeJob) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: activeJob.metadata?.title || 'ReelsCutter Memproses Video',
          artist: activeJob.stepLabel || 'Proses latar belakang aktif',
          album: 'ReelsCutter Studio',
        });
        navigator.mediaSession.playbackState = 'playing';
      } else {
        navigator.mediaSession.playbackState = 'none';
      }
    } catch {
      // ignore unsupported MediaSession
    }
  }, [isJobRunning, activeJob]);

  const currentPipelineStage = activeJob?.status === 'completed'
    ? 4
    : isJobRunning || submitting
      ? 3
      : (sourceType === 'facebook' && facebookUrl.trim()) ||
          (sourceType === 'upload' && (videoFile || nativePickedVideo)) ||
          sourceType === 'demo'
        ? 2
        : 1;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar Contract: clean 3-zone sticky navigation */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/90 shadow-2xs">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          <div
            onClick={handleBrandSecretTap}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none cursor-default"
          >
            <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shadow-2xs">
              <Film className="w-4 h-4 text-blue-400" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">
              ReelsCutter
            </span>
          </div>

          {viewMode === 'studio' && activeStudioBearer ? (
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
              <a
                href="#studio"
                className="min-h-[40px] flex items-center text-slate-900 font-semibold hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Studio Video
              </a>
              <a
                href="#segmen"
                className="min-h-[40px] flex items-center hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Daftar Segmen
              </a>
              <a
                href="#riwayat"
                className="min-h-[40px] flex items-center hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Riwayat Video
              </a>
            </nav>
          ) : (
            <span className="hidden md:inline text-xs font-medium text-slate-600">
              Powered by{' '}
              <a
                href="https://limopancer.com"
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-900 hover:underline font-semibold"
              >
                limopancer.com
              </a>
            </span>
          )}

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            {viewMode === 'admin' ? (
              <button
                type="button"
                onClick={() => setViewMode('studio')}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer rc-btn-press"
              >
                Kembali ke Studio
              </button>
            ) : activeStudioBearer ? (
              <button
                type="button"
                onClick={handleResetStudio}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer rc-btn-press"
              >
                Proses Video Baru
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {viewMode === 'admin' ? (
        <main className="flex-1">
          <AdminPanel
            adminToken={adminToken}
            initialTab={adminInitialTab}
            onAdminAuthenticated={(token) => setAdminToken(token)}
            onAdminLogout={() => {
              setAdminToken(null);
              if (!licenseToken) {
                setJobs([]);
                setActiveJobId(null);
              }
            }}
            onOpenStudioAsAdmin={() => setViewMode('studio')}
          />
        </main>
      ) : !activeStudioBearer ? (
        <main className="flex-1">
          <LicenseGate
            onActivated={(token, session) => {
              persistLicenseAuth(token, session);
              setViewMode('studio');
            }}
          />
        </main>
      ) : (
      <main id="studio" className="flex-1 max-w-[1320px] w-full mx-auto px-4 sm:px-6 pt-6 sm:pt-8 pb-24 md:pb-10 rc-animate-in">
        {/* Page Heading */}
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-blue-700 mb-1.5 tracking-tight">
              Studio Pemrosesan Video · MP4 H.264
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 max-w-2xl [text-wrap:balance]">
              Unduh &amp; Potong Video Reels Facebook
            </h1>
            <p className="mt-2 text-sm sm:text-base text-slate-600 max-w-2xl leading-relaxed">
              Potong video otomatis per 15 menit, bisukan backsound agar percakapan jernih, sematkan
              judul &amp; penanda part di video, serta watermark hak cipta.
            </p>
          </div>

          <div className="text-xs text-slate-600 bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-3 tabular-nums shadow-2xs">
            {licenseSession ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Lisensi:</span>
                  <strong className="font-mono text-slate-900">{licenseSession.key}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>Sisa {licenseSession.daysRemaining} hari</span>
                <span aria-hidden="true">·</span>
                <span>
                  Kuota {licenseSession.usageCountToday}/
                  {licenseSession.dailyLimit === 0 ? '∞' : licenseSession.dailyLimit}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    clearLicenseAuth();
                    setJobs([]);
                    setActiveJobId(null);
                    writeStoredLocalJobs([]);
                  }}
                  className="text-red-600 hover:underline font-semibold cursor-pointer"
                >
                  Keluar Lisensi
                </button>
              </>
            ) : (
              <>
                <span className="font-semibold text-blue-700 inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Mode Admin Aktif</span>
                </span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setViewMode('admin')}
                  className="text-slate-900 hover:underline font-medium cursor-pointer"
                >
                  Kelola Lisensi
                </button>
              </>
            )}
          </div>
        </div>

        {/* Interactive 4-Step Pipeline Overview Bar */}
        <div className="mb-7 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {[
            { step: 1, label: 'Sumber Video', icon: Link2 },
            { step: 2, label: 'Atur Potong & Audio', icon: Scissors },
            { step: 3, label: 'Proses Latar Belakang', icon: Cpu },
            { step: 4, label: 'Siap Upload Reels', icon: CheckCircle2 },
          ].map((item) => {
            const Icon = item.icon;
            const active = currentPipelineStage === item.step;
            const passed = currentPipelineStage > item.step;
            return (
              <div
                key={item.step}
                className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-center gap-2.5 transition-all ${
                  active
                    ? 'bg-blue-50/90 border-blue-600 text-blue-950 font-semibold shadow-2xs'
                    : passed
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900 font-medium'
                      : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                <div
                  className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-blue-600 text-white'
                      : passed
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </div>
                <span className="truncate">{item.step}. {item.label}</span>
              </div>
            );
          })}
        </div>

        {isCapacitorNative() &&
          bgStatus &&
          (!bgStatus.ignoringBatteryOptimizations || !bgStatus.notificationsGranted) && (
            <div className="mb-6 p-4 bg-amber-50 border border-amber-300 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 shadow-2xs rc-animate-in">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <BatteryCharging className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                  <strong className="font-semibold">Wajib untuk Mode Termux Anti-Putus:</strong>{' '}
                  Aktifkan Bebas Pembatasan Baterai agar sistem HP tidak memutus jaringan unduhan
                  saat Anda membuka aplikasi lain.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!bgStatus.ignoringBatteryOptimizations && (
                  <button
                    type="button"
                    disabled={requestingBattery}
                    onClick={() => void handleRequestBatteryWhitelist()}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg cursor-pointer transition-colors"
                  >
                    {requestingBattery ? 'Membuka...' : 'Aktifkan Bebas Baterai'}
                  </button>
                )}
                {!bgStatus.notificationsGranted && (
                  <button
                    type="button"
                    onClick={() => void handleRequestBgNotifPermission()}
                    className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100/70 rounded-lg cursor-pointer transition-colors"
                  >
                    Izinkan Notifikasi BG
                  </button>
                )}
              </div>
            </div>
          )}

        {publicInfo.announcement && (
          <div className="mb-6 p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3 text-xs text-amber-950 shadow-2xs rc-animate-in">
            <Megaphone className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="leading-relaxed whitespace-pre-line">{publicInfo.announcement}</div>
          </div>
        )}

        {/* 2-Column Workbench */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* LEFT COLUMN: Pipeline Input & Controls */}
          <form
            onSubmit={handleStartJob}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs rc-card-interactive"
          >
            {/* Source Tabs */}
            <div className="p-6">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Sumber Video
                </h2>
                <span className="text-xs text-slate-500">MP4 · H.264 Universal</span>
              </div>

              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg mb-4">
                <button
                  type="button"
                  onClick={() => {
                    setSourceType('facebook');
                    setSubmitError(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    sourceType === 'facebook'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Link FB</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSourceType('upload');
                    setSubmitError(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    sourceType === 'upload'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>Upload Lokal</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSourceType('demo');
                    setSubmitError(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    sourceType === 'demo'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Film className="w-3.5 h-3.5 shrink-0" />
                  <span>Simulasi Demo</span>
                </button>
              </div>

              {sourceType === 'facebook' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="fb-url-input" className="block text-xs font-medium text-slate-700">
                      Tautan Reels / Video Facebook Publik
                    </label>
                    <button
                      type="button"
                      onClick={() => void handlePasteFacebookUrl()}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-700 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Clipboard className="w-3.5 h-3.5" />
                      <span>Tempel Link</span>
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <div className="relative flex-1 min-w-0">
                      <input
                        id="fb-url-input"
                        type="url"
                        value={facebookUrl}
                        onChange={(e) => {
                          setFacebookUrl(e.target.value);
                          setProbeError(null);
                        }}
                        placeholder="https://www.facebook.com/reel/..."
                        className="w-full min-h-[44px] pl-3.5 pr-10 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                      />
                      {facebookUrl && (
                        <button
                          type="button"
                          aria-label="Bersihkan link"
                          onClick={() => {
                            setFacebookUrl('');
                            setFbPreview(null);
                            setProbeError(null);
                          }}
                          className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleProbeFacebook}
                      disabled={probingFb}
                      className="min-h-[44px] px-3.5 py-2.5 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200/70 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                    >
                      {probingFb ? 'Memeriksa...' : 'Cek Link'}
                    </button>
                  </div>
                  <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                    <span className="font-medium text-slate-700">Format didukung:</span>
                    <span className="font-mono px-1.5 py-0.5 bg-white border border-slate-200 rounded text-slate-800">
                      facebook.com/reel
                    </span>
                    <span className="font-mono px-1.5 py-0.5 bg-white border border-slate-200 rounded text-slate-800">
                      fb.watch
                    </span>
                    <span className="font-mono px-1.5 py-0.5 bg-white border border-slate-200 rounded text-slate-800">
                      facebook.com/watch
                    </span>
                  </div>

                  {probingFb && (
                    <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-800 flex items-center gap-2.5">
                      <Loader2 className="w-4 h-4 animate-spin text-blue-600 shrink-0" />
                      <span>Menghubungi Facebook &amp; membaca stream video...</span>
                    </div>
                  )}

                  {probeError && (
                    <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{probeError}</span>
                    </div>
                  )}

                  {fbPreview && (
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-3">
                      {fbPreview.thumbnailUrl ? (
                        <img
                          src={fbPreview.thumbnailUrl}
                          alt={fbPreview.title}
                          referrerPolicy="no-referrer"
                          className="w-12 h-16 object-cover rounded border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-16 bg-slate-200 rounded flex items-center justify-center shrink-0">
                          <Film className="w-5 h-5 text-slate-500" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {fbPreview.title}
                        </p>
                        <p className="text-xs text-emerald-700 mt-0.5">
                          Stream video publik terdeteksi dan siap diproses.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {sourceType === 'upload' && (
                <div className="space-y-3">
                  <input
                    ref={videoInputRef}
                    type="file"
                    accept="video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.webm,.mkv"
                    onChange={(e) => {
                      const file = e.target.files?.[0] || null;
                      setVideoFile(file);
                      setNativePickedVideo(null);
                      setSubmitError(null);
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={pickingNativeVideo}
                    onClick={() => void handlePickLocalVideo()}
                    className="w-full py-6 px-4 border border-dashed border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100/80 disabled:opacity-60 transition-colors flex flex-col items-center justify-center text-center cursor-pointer"
                  >
                    {pickingNativeVideo ? (
                      <Loader2 className="w-6 h-6 text-blue-600 animate-spin mb-2" />
                    ) : (
                      <Upload className="w-6 h-6 text-slate-500 mb-2" />
                    )}
                    <span className="text-sm font-medium text-slate-800 break-all px-2">
                      {nativePickedVideo
                        ? nativePickedVideo.name
                        : videoFile
                          ? videoFile.name
                          : isCapacitorNative()
                            ? 'Pilih video langsung dari galeri/file HP'
                            : 'Pilih file video dari komputer'}
                    </span>
                    <span className="text-xs text-slate-500 mt-1 tabular-nums">
                      {nativePickedVideo
                        ? `${nativePickedVideo.durationSec > 0 ? `${formatDuration(nativePickedVideo.durationSec)} · ` : ''}${nativePickedVideo.sizeBytes > 0 ? `${formatBytes(nativePickedVideo.sizeBytes)} · ` : ''}Siap potong cepat di latar belakang`
                        : videoFile
                          ? `${formatBytes(videoFile.size)} · Klik untuk mengganti file`
                          : 'MP4, MOV, WebM, MKV hingga 2 GB+ (cocok untuk video panjang 3+ jam)'}
                    </span>
                  </button>
                  {isCapacitorNative() && !nativePickedVideo && !videoFile && (
                    <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl text-xs text-emerald-950 flex items-start gap-2.5">
                      <Cpu className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold text-emerald-950">Mode Baca Langsung Anti-Force Close</p>
                        <p className="text-[11px] text-emerald-900 mt-0.5 leading-relaxed">
                          File video besar 2 GB+ dibaca langsung dari memori HP tanpa salin Base64 ke RAM.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {sourceType === 'demo' && (
                <div className="border border-slate-200 rounded-xl bg-slate-50 overflow-hidden">
                  <div className="grid grid-cols-3 divide-x divide-slate-200 border-b border-slate-200 bg-white text-center py-2 px-2">
                    <div>
                      <div className="text-[10px] font-medium text-slate-500">Resolusi</div>
                      <div className="text-xs font-mono font-semibold text-slate-900">720×1280</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-medium text-slate-500">Durasi Uji</div>
                      <div className="text-xs font-mono font-semibold text-slate-900">36 Detik</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-medium text-slate-500">Audio &amp; Teks</div>
                      <div className="text-xs font-semibold text-slate-900">Vokal + Musik</div>
                    </div>
                  </div>
                  <p className="p-3 text-xs text-slate-700 leading-relaxed">
                    Menghasilkan video simulasi vertikal dengan percakapan di kanal tengah dan musik
                    stereo untuk langsung menguji auto cut, mute backsound, serta watermark.
                  </p>
                </div>
              )}
            </div>

            {/* 01. Auto Cut per 15 Menit */}
            <div className="p-6 border-t border-slate-200">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <Scissors className="w-4 h-4 text-blue-600 shrink-0" />
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      01. Auto Cut per Durasi
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Pecah video panjang secara berurutan agar mudah diunggah ulang ke TikTok,
                    Shorts, atau IG Reels.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoCut}
                  aria-label="Aktifkan Auto Cut"
                  onClick={() => setAutoCut((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    autoCut ? 'bg-blue-600' : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                      autoCut ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {autoCut && (
                <div className="mt-4 space-y-2.5">
                  <div className="grid grid-cols-4 gap-1.5">
                    {CUT_PRESETS.map((preset) => (
                      <button
                        key={preset.seconds}
                        type="button"
                        onClick={() => setCutIntervalSeconds(preset.seconds)}
                        className={`px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                          cutIntervalSeconds === preset.seconds
                            ? 'bg-blue-50 border-blue-600 text-blue-700'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <span className="tabular-nums">
                      Interval aktif:{' '}
                      <strong className="text-slate-900">
                        {cutIntervalSeconds >= 60
                          ? `${(cutIntervalSeconds / 60).toFixed(cutIntervalSeconds % 60 === 0 ? 0 : 1)} Menit`
                          : `${cutIntervalSeconds} Detik`}
                      </strong>{' '}
                      per bagian
                    </span>
                    <label className="inline-flex items-center gap-1.5">
                      <span className="text-[11px] text-slate-500">Custom (menit):</span>
                      <input
                        type="number"
                        min={1}
                        max={180}
                        value={Math.max(1, Math.round(cutIntervalSeconds / 60))}
                        onChange={(e) => {
                          const mins = Number(e.target.value);
                          if (Number.isFinite(mins) && mins >= 1 && mins <= 180) {
                            setCutIntervalSeconds(Math.round(mins * 60));
                          }
                        }}
                        className="w-16 px-2 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* 02. Auto Mute Backsound */}
            <div className="p-6 border-t border-slate-200">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <VolumeX className="w-4 h-4 text-blue-600 shrink-0" />
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      02. Auto Mute Backsound (Fokus Percakapan)
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Meredam musik latar stereo serta frekuensi bass/treble pengganggu agar vokal
                    percakapan terdengar jelas.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={muteBacksound}
                  aria-label="Aktifkan Auto Mute Backsound"
                  onClick={() => setMuteBacksound((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    muteBacksound ? 'bg-blue-600' : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                      muteBacksound ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {muteBacksound && (
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setVocalMode('standard')}
                    className={`p-2.5 text-left rounded-lg border transition-colors cursor-pointer ${
                      vocalMode === 'standard'
                        ? 'bg-blue-50 border-blue-600 text-blue-900'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-semibold">Standar (Jernih)</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Redam musik samping + bandpass vokal 150Hz–4.2kHz
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVocalMode('strict')}
                    className={`p-2.5 text-left rounded-lg border transition-colors cursor-pointer ${
                      vocalMode === 'strict'
                        ? 'bg-blue-50 border-blue-600 text-blue-900'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-semibold">Ketat (Dialog Saja)</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Ekstrak kanal tengah mono + noise gate agresif
                    </div>
                  </button>
                </div>
              )}
            </div>

            {/* 03. Auto Watermark Hak Cipta */}
            <div className="p-6 border-t border-slate-200">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      03. Auto Watermark Hak Cipta
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Sematkan identitas teks dan/atau logo PNG secara permanen di setiap potongan
                    video.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={watermarkEnabled}
                  aria-label="Aktifkan Auto Watermark"
                  onClick={() => setWatermarkEnabled((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    watermarkEnabled ? 'bg-blue-600' : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                      watermarkEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {watermarkEnabled && (
                <div className="mt-4 space-y-4">
                  <div>
                    <label
                      htmlFor="wm-text"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      Teks Watermark
                    </label>
                    <input
                      id="wm-text"
                      type="text"
                      maxLength={80}
                      value={watermarkText}
                      onChange={(e) => setWatermarkText(e.target.value)}
                      placeholder="@NamaAkunAnda · Hak Cipta"
                      className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                    />
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-slate-700 mb-1.5">
                      Logo PNG Tambahan (Opsional)
                    </span>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => setWatermarkLogoFile(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => logoInputRef.current?.click()}
                        className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200/70 transition-colors cursor-pointer"
                      >
                        {watermarkLogoFile ? watermarkLogoFile.name : 'Pilih File Logo PNG'}
                      </button>
                      {watermarkLogoFile && (
                        <button
                          type="button"
                          onClick={() => setWatermarkLogoFile(null)}
                          className="px-2.5 py-2 text-xs text-red-600 hover:text-red-700 cursor-pointer"
                        >
                          Hapus
                        </button>
                      )}
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-slate-700 mb-1.5">
                      Posisi Watermark
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {WATERMARK_POSITIONS.map((pos) => (
                        <button
                          key={pos.id}
                          type="button"
                          onClick={() => setWatermarkPosition(pos.id)}
                          className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                            watermarkPosition === pos.id
                              ? 'bg-blue-50 border-blue-600 text-blue-700'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {pos.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <label htmlFor="wm-opacity" className="font-medium text-slate-700">
                        Opasitas Watermark
                      </label>
                      <span className="font-mono tabular-nums text-slate-600">
                        {Math.round(watermarkOpacity * 100)}%
                      </span>
                    </div>
                    <input
                      id="wm-opacity"
                      type="range"
                      min={0.3}
                      max={0.95}
                      step={0.05}
                      value={watermarkOpacity}
                      onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
                      className="w-full accent-blue-600 cursor-pointer"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* 04. Auto Judul & Penanda Part di Video */}
            <div className="p-6 border-t border-slate-200">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <Type className="w-4 h-4 text-blue-600 shrink-0" />
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      04. Auto Judul &amp; Penanda Part di Video
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Tampilkan label <span className="font-mono font-semibold">PART 01</span> dan
                    judul cerita di atas layar video agar penonton tidak lupa urutannya.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={partTitleOverlayEnabled}
                  aria-label="Aktifkan Auto Judul & Penanda Part di Video"
                  onClick={() => setPartTitleOverlayEnabled((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    partTitleOverlayEnabled ? 'bg-blue-600' : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                      partTitleOverlayEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {partTitleOverlayEnabled && (
                <div className="mt-4">
                  <label
                    htmlFor="part-overlay-title"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Teks Judul di Layar Video (Otomatis dari judul FB jika kosong)
                  </label>
                  <input
                    id="part-overlay-title"
                    type="text"
                    maxLength={60}
                    value={partTitleOverlayText}
                    onChange={(e) => setPartTitleOverlayText(e.target.value)}
                    placeholder={
                      fbPreview?.title
                        ? extractCleanBaseTitle(fbPreview.title)
                        : 'Contoh: Wanita Pembasmi Preman'
                    }
                    className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                  />
                </div>
              )}

              {isCapacitorNative() && !hasVideoBackendServer() && (
                <div className="mt-4 border border-slate-200 bg-slate-50 rounded-xl divide-y divide-slate-200 text-xs">
                  <div className="px-3.5 py-2.5 flex items-start gap-2.5">
                    <span className="mt-0.5 px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-semibold text-[10px] shrink-0">
                      Link FB / &gt;3m
                    </span>
                    <p className="text-slate-700 leading-relaxed">
                      Dipotong cepat tanpa render ulang di latar belakang agar durasi panjang tetap utuh dan bebas force close.
                    </p>
                  </div>
                  <div className="px-3.5 py-2.5 flex items-start gap-2.5">
                    <span className="mt-0.5 px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 font-semibold text-[10px] shrink-0">
                      Lokal &le;3m
                    </span>
                    <p className="text-slate-700 leading-relaxed">
                      Merender penuh watermark, overlay judul part, dan isolasi vokal langsung di perangkat.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {isCapacitorNative() && (
              <div className="p-6 border-t border-slate-200 bg-slate-50/40">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <Power className="w-4 h-4 text-emerald-600 shrink-0" />
                      <h3 className="font-display text-sm font-semibold text-slate-900">
                        Mode Latar Belakang (Anti-Kill seperti Termux)
                      </h3>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      Pertahankan layanan latar belakang tetap aktif meski aplikasi diminimize,
                      berpindah ke Facebook, atau layar HP dikunci.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={termuxBgPref}
                    aria-label="Aktifkan Mode Latar Belakang seperti Termux"
                    disabled={togglingBgMode}
                    onClick={() => void handleToggleTermuxBgMode()}
                    className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 ${
                      termuxBgPref ? 'bg-emerald-600' : 'bg-slate-200'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                        termuxBgPref ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="mt-3 pt-3 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                  <span
                    className={`inline-flex items-center gap-1.5 font-medium ${
                      bgStatus?.serviceRunning || termuxBgPref
                        ? 'text-emerald-700'
                        : 'text-slate-600'
                    }`}
                  >
                    {bgStatus?.serviceRunning || termuxBgPref ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    )}
                    <span>
                      {bgStatus?.serviceRunning
                        ? 'Layanan Termux BG: Aktif di Notifikasi'
                        : termuxBgPref
                          ? 'Layanan Termux BG: Siap Berjalan'
                          : 'Layanan Termux BG: Nonaktif'}
                    </span>
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    {bgStatus?.ignoringBatteryOptimizations ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                        <BatteryCharging className="w-3.5 h-3.5 shrink-0" />
                        <span>Bebas Hemat Baterai: Aktif</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={requestingBattery}
                        onClick={() => void handleRequestBatteryWhitelist()}
                        className="px-2.5 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100/80 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <BatteryCharging className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {requestingBattery ? 'Membuka...' : 'Aktifkan Bebas Baterai'}
                        </span>
                      </button>
                    )}

                    {bgStatus && !bgStatus.notificationsGranted && (
                      <button
                        type="button"
                        onClick={() => void handleRequestBgNotifPermission()}
                        className="px-2.5 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100/80 cursor-pointer transition-colors"
                      >
                        Izinkan Notifikasi BG
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Submit Bar */}
            <div className="p-6 border-t border-slate-200 bg-slate-50/70">
              {submitError && (
                <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
              )}

              {(submitting || isJobRunning) && (
                <div className="mb-4 p-4 bg-blue-50 border border-blue-200 rounded-xl space-y-2.5 rc-animate-in">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-blue-950 truncate flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-blue-600 shrink-0" />
                      <span className="truncate">
                        {activeJob?.stepLabel || 'Memverifikasi lisensi & memulai proses...'}
                      </span>
                    </span>
                    <span className="font-mono font-bold tabular-nums text-blue-700 shrink-0">
                      {activeJob ? `${activeJob.progress}%` : '...'}
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-blue-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-600 rc-progress-animated transition-[width] duration-300"
                      style={{ width: `${Math.max(6, activeJob?.progress || 6)}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-blue-800 flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>Proses tetap berjalan di latar belakang meski aplikasi diminimize atau layar dikunci.</span>
                  </p>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || Boolean(isJobRunning)}
                className="w-full py-3.5 px-5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-sm font-semibold rounded-xl shadow-xs flex items-center justify-center gap-2 cursor-pointer rc-btn-press focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                {submitting || isJobRunning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {activeJob
                        ? `Sedang Memproses Video (${activeJob.progress}%)...`
                        : 'Memulai Pemrosesan...'}
                    </span>
                  </>
                ) : (
                  <>
                    <Scissors className="w-4 h-4" />
                    <span>
                      {sourceType === 'facebook'
                        ? 'Unduh & Proses Video Reels'
                        : sourceType === 'demo'
                          ? 'Jalankan Simulasi Demo'
                          : 'Proses & Potong Video'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* RIGHT COLUMN: Studio Monitor & Segments Table */}
          <div className="lg:col-span-7 space-y-6">
            {/* Monitor Viewport */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden text-white shadow-sm rc-card-interactive">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="font-display text-sm font-semibold text-slate-100 truncate">
                    {activeJob?.metadata?.title || 'Monitor Pratinjau & Output Video'}
                  </h2>
                  <p className="text-xs text-slate-300 mt-0.5 truncate tabular-nums">
                    {activeJob
                      ? [
                          activeJob.metadata?.duration
                            ? `Durasi ${formatDuration(activeJob.metadata.duration)}`
                            : null,
                          activeJob.config.autoCut
                            ? `Potong per ${
                                activeJob.config.cutIntervalSeconds >= 60
                                  ? `${activeJob.config.cutIntervalSeconds / 60} menit`
                                  : `${activeJob.config.cutIntervalSeconds} detik`
                              }`
                            : 'Tanpa potong',
                          activeJob.config.muteBacksound ? 'Backsound dimute' : 'Audio asli',
                          activeJob.config.watermarkEnabled ? 'Watermark aktif' : 'Tanpa watermark',
                          activeJob.segments.length > 0
                            ? `${activeJob.segments.filter((s) => Boolean(uploadedSegmentsMap[`${activeJob.id}:${s.index}`])).length}/${activeJob.segments.length} diupload`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : [
                          autoCut
                            ? `Auto Cut ${cutIntervalSeconds >= 60 ? `${cutIntervalSeconds / 60} menit` : `${cutIntervalSeconds} detik`}`
                            : 'Tanpa potong',
                          muteBacksound ? 'Isolasi Percakapan' : 'Audio asli',
                          watermarkEnabled ? 'Watermark Hak Cipta' : 'Tanpa watermark',
                        ].join(' · ')}
                  </p>
                </div>

                {activeSegment && activeSegmentSeo && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={Boolean(downloadProgress)}
                      onClick={() =>
                        void handleDownloadSegment(
                          activeSegment,
                          activeSegmentSeo.filename,
                          `monitor:${activeSegment.index}`
                        )
                      }
                      className="px-3 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-100 border border-slate-700 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer rc-btn-press"
                    >
                      {downloadProgress ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {downloadProgress
                          ? `${downloadProgress.pct}%`
                          : `Unduh Part ${String(activeSegment.index).padStart(2, '0')}`}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(downloadProgress)}
                      onClick={() => void handleUploadToFbReels(activeSegment, activeSegmentSeo)}
                      className="px-3 py-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer rc-btn-press"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Upload FB Reels</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Incremental live progress bar while multi-part job is still processing */}
              {isJobRunning && activeJob && (
                <div className="px-5 py-3 bg-blue-950/75 border-b border-blue-900/70 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
                    <span className="text-xs font-medium text-blue-100 truncate">
                      {activeJob.stepLabel}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="w-32 h-2 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-500 rc-progress-animated transition-[width] duration-300"
                        style={{ width: `${Math.max(4, activeJob.progress)}%` }}
                      />
                    </div>
                    <span className="text-xs font-mono tabular-nums text-blue-200 font-semibold">
                      {activeJob.progress}%
                    </span>
                  </div>
                </div>
              )}

              {/* Monitor Body */}
              <div className="relative bg-slate-950 aspect-video flex items-center justify-center">
                {activeSegment ? (
                  videoPlaybackError ? (
                    <div className="w-full max-w-md px-6 py-8 text-center">
                      <AlertCircle className="w-8 h-8 text-amber-400 mx-auto mb-3" />
                      <p className="text-sm font-semibold text-white">
                        Pratinjau Video Gagal Dimuat
                      </p>
                      <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
                        {videoPlaybackError}
                      </p>
                      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setVideoPlaybackError(null);
                            void fetchJobs();
                          }}
                          className="px-3.5 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-lg cursor-pointer"
                        >
                          Muat Ulang Player
                        </button>
                        {activeSegmentSeo && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleDownloadSegment(
                                activeSegment,
                                activeSegmentSeo.filename,
                                `errdl:${activeSegment.index}`
                              )
                            }
                            className="px-3.5 py-2 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 rounded-lg cursor-pointer"
                          >
                            Unduh MP4 Langsung
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <video
                      key={`${activeJob?.id || 'job'}:${activeSegment.index}`}
                      src={apiUrl(activeSegment.streamUrl)}
                      controls
                      playsInline
                      preload="metadata"
                      onLoadedData={() => setVideoPlaybackError(null)}
                      onError={() =>
                        setVideoPlaybackError(
                          'Browser tidak dapat memutar stream sementara (sesi URL mungkin kedaluwarsa atau koneksi terputus). Klik "Muat Ulang Player" atau gunakan tombol Unduh MP4.'
                        )
                      }
                      className="w-full h-full max-h-[440px] object-contain bg-black"
                    />
                  )
                ) : isJobRunning && activeJob ? (
                  <div className="w-full max-w-md px-6 py-10 text-center rc-animate-in">
                    <Loader2 className="w-8 h-8 text-blue-400 animate-spin mx-auto mb-4" />
                    <p className="text-sm font-semibold text-white">{activeJob.stepLabel}</p>
                    <div className="mt-4 w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-500 rc-progress-animated transition-[width] duration-300"
                        style={{ width: `${Math.max(4, activeJob.progress)}%` }}
                      />
                    </div>
                    <p className="mt-2.5 text-xs font-mono tabular-nums text-slate-300">
                      Progres Pemrosesan: {activeJob.progress}% · Aman diminimize
                    </p>
                  </div>
                ) : activeJob?.status === 'error' ? (
                  <div className="w-full max-w-lg px-6 py-10 text-center">
                    <AlertCircle className="w-9 h-9 text-red-400 mx-auto mb-3" />
                    <h3 className="text-sm font-semibold text-white">
                      Pemrosesan Video Tidak Dapat Dilanjutkan
                    </h3>
                    <p className="mt-2 text-xs text-slate-300 leading-relaxed">
                      {activeJob.errorMessage}
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setSourceType('upload');
                          setActiveJobId(null);
                        }}
                        className="px-4 py-2 text-xs font-semibold bg-white text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer transition-colors"
                      >
                        Beralih ke Upload File Lokal
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSourceType('demo');
                          setActiveJobId(null);
                        }}
                        className="px-4 py-2 text-xs font-semibold bg-slate-800 text-slate-200 border border-slate-700 rounded-lg hover:bg-slate-700 cursor-pointer transition-colors"
                      >
                        Coba Simulasi Demo
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Live Watermark & Part Title Preview Frame */
                  <div className="relative w-full h-full flex items-center justify-center p-6 overflow-hidden">
                    {partTitleOverlayEnabled && (
                      <div className="absolute top-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 pointer-events-none max-w-[85%]">
                        <span className="px-2.5 py-0.5 rounded bg-blue-600 text-white text-[11px] font-bold tracking-wide">
                          PART 01
                        </span>
                        <span className="px-2.5 py-1 rounded bg-black/70 text-white text-xs font-semibold truncate max-w-full">
                          {partTitleOverlayText.trim() ||
                            (fbPreview?.title
                              ? extractCleanBaseTitle(fbPreview.title)
                              : 'Wanita Pembasmi Preman')}
                        </span>
                      </div>
                    )}

                    <div className="text-center max-w-sm mt-10">
                      <div className="w-12 h-12 rounded-xl bg-slate-800/90 border border-slate-700 flex items-center justify-center mx-auto mb-3">
                        <FileAudio className="w-5 h-5 text-blue-400" />
                      </div>
                      <p className="text-sm font-medium text-slate-100">
                        Pratinjau Penanda Part &amp; Watermark Video
                      </p>
                      <p className="text-xs text-slate-300 mt-1">
                        Penanda Part otomatis dan watermark hak cipta akan disematkan di setiap
                        potongan video hasil render.
                      </p>
                    </div>

                    {watermarkEnabled && (watermarkText.trim() || watermarkLogoPreviewUrl) && (
                      <div
                        className={`absolute flex flex-col gap-1.5 pointer-events-none ${previewPositionClass}`}
                        style={{ opacity: watermarkOpacity }}
                      >
                        {watermarkLogoPreviewUrl && (
                          <img
                            src={watermarkLogoPreviewUrl}
                            alt="Pratinjau logo watermark"
                            className="h-9 w-auto object-contain"
                          />
                        )}
                        {watermarkText.trim() && (
                          <span className="px-2.5 py-1 rounded bg-black/65 text-white text-xs font-semibold tracking-tight">
                            {watermarkText}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {activeSegment && (
                <div className="px-5 py-3 bg-slate-900 border-t border-slate-800 flex items-center justify-between text-xs text-slate-300 tabular-nums">
                  <span>
                    Memutar <strong className="text-white">Part {String(activeSegment.index).padStart(2, '0')}</strong>
                    {' · '}
                    {formatDuration(activeSegment.startTime)} – {formatDuration(activeSegment.endTime)}
                  </span>
                  <span>{formatBytes(activeSegment.sizeBytes)}</span>
                </div>
              )}
            </div>

            {/* Segments Table + Auto-SEO Title Engine */}
            <section
              id="segmen"
              className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs rc-card-interactive"
            >
              <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Daftar Segmen Video &amp; Auto Judul SEO
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {activeJob && activeJob.segments.length > 0
                      ? (() => {
                          const totalSegs = activeJob.segments.length;
                          const uploadedSegs = activeJob.segments.filter((s) =>
                            Boolean(uploadedSegmentsMap[`${activeJob.id}:${s.index}`])
                          ).length;
                          const totalSize = activeJob.segments.reduce(
                            (acc, s) => acc + (s.sizeBytes || 0),
                            0
                          );
                          return `${totalSegs} bagian · ${uploadedSegs} sudah upload · ${totalSegs - uploadedSegs} belum upload · ${formatBytes(totalSize)}`;
                        })()
                      : 'Potongan video otomatis per interval beserta judul SEO akan muncul di sini.'}
                  </p>
                </div>

                {activeJob && activeJob.segments.length > 0 && (() => {
                  const nextPendingSeg =
                    activeJob.segments.find(
                      (s) => !uploadedSegmentsMap[`${activeJob.id}:${s.index}`]
                    ) || null;
                  const nextPendingSeo = nextPendingSeg
                    ? buildSegmentSeoTitle({
                        baseTitle: activeBaseSeoTitle,
                        partIndex: nextPendingSeg.index,
                        totalParts: activeJob.segments.length,
                        style: seoStyle,
                        hashtags: seoHashtags,
                      })
                    : null;

                  return (
                    <div className="flex flex-wrap items-center gap-2">
                      {nextPendingSeg && nextPendingSeo && (
                        <button
                          type="button"
                          disabled={Boolean(downloadProgress)}
                          onClick={() =>
                            void handleUploadToFbReels(nextPendingSeg, nextPendingSeo, activeJob)
                          }
                          className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer rc-btn-press"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>
                            Upload Berikutnya: Part {String(nextPendingSeg.index).padStart(2, '0')}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {activeJob.status === 'completed' &&
                        (!activeJob.zipDownloadUrl ||
                        activeJob.segments.reduce((acc, s) => acc + s.sizeBytes, 0) > 24 * 1024 * 1024 ? (
                          <button
                            type="button"
                            disabled={Boolean(downloadProgress)}
                            onClick={() => void handleDownloadAllSequentially(activeJob)}
                            className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                          >
                            <FolderArchive className="w-3.5 h-3.5" />
                            <span>Simpan Semua ({activeJob.segments.length})</span>
                          </button>
                        ) : (
                          <a
                            href={apiUrl(activeJob.zipDownloadUrl)}
                            download
                            className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                          >
                            <FolderArchive className="w-3.5 h-3.5" />
                            <span>Unduh .ZIP</span>
                          </a>
                        ))}
                    </div>
                  );
                })()}
              </div>

              {activeJob && activeJob.segments.length > 0 && (() => {
                const uploadedCount = activeJob.segments.filter((s) =>
                  Boolean(uploadedSegmentsMap[`${activeJob.id}:${s.index}`])
                ).length;
                const pendingCount = activeJob.segments.length - uploadedCount;
                return (
                  <div className="px-6 py-2.5 border-b border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3">
                    <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                      {(
                        [
                          {
                            id: 'all',
                            label: `Semua (${activeJob.segments.length})`,
                          },
                          {
                            id: 'pending',
                            label: `Belum Upload (${pendingCount})`,
                          },
                          {
                            id: 'uploaded',
                            label: `Sudah Upload (${uploadedCount})`,
                          },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setSegmentUploadFilter(tab.id)}
                          className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums cursor-pointer ${
                            segmentUploadFilter === tab.id
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {pendingCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => handleMarkAllSegmentsForJob(activeJob.id, true)}
                          className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          <CheckCheck className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Tandai Semua Sudah</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleMarkAllSegmentsForJob(activeJob.id, false)}
                          className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                        >
                          Reset Status Upload
                        </button>
                      )}
                      {uploadedCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteUploadedSegmentsForJob(activeJob.id)}
                          className="px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Hapus Yg Sudah Upload ({uploadedCount})</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {(downloadProgress || downloadError || downloadNotice) && (
                <div
                  className={`px-6 py-3 border-b text-xs ${
                    downloadError
                      ? 'bg-red-50 border-red-200 text-red-800 flex flex-wrap items-center justify-between gap-3'
                      : downloadNotice
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900 flex flex-wrap items-center justify-between gap-3'
                        : 'bg-blue-50 border-blue-200 text-blue-950 space-y-2'
                  }`}
                >
                  {downloadError ? (
                    <>
                      <span className="font-medium">{downloadError}</span>
                      <button
                        type="button"
                        onClick={() => setDownloadError(null)}
                        className="underline cursor-pointer"
                      >
                        Tutup
                      </button>
                    </>
                  ) : downloadNotice ? (
                    <>
                      <span className="font-medium">{downloadNotice}</span>
                      <button
                        type="button"
                        onClick={() => setDownloadNotice(null)}
                        className="underline cursor-pointer"
                      >
                        Tutup
                      </button>
                    </>
                  ) : downloadProgress ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2 font-medium">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                          <span>{downloadProgress.label}</span>
                        </div>
                        <span className="font-mono font-semibold tabular-nums">
                          {downloadProgress.pct}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-blue-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-blue-600 transition-[width] duration-200"
                          style={{ width: `${Math.max(5, downloadProgress.pct)}%` }}
                        />
                      </div>
                    </>
                  ) : null}
                </div>
              )}

              {/* Auto-SEO Configuration Bar */}
              {activeJob && activeJob.segments.length > 0 && (
                <div className="px-6 py-4 bg-slate-50/70 border-b border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Tag className="w-4 h-4 text-blue-600 shrink-0" />
                      <span className="text-xs font-semibold text-slate-900">
                        Pengaturan Auto Judul SEO per Part
                      </span>
                    </div>

                    <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                      {(
                        [
                          { id: 'story', label: 'Alur Cerita' },
                          { id: 'viral', label: 'Hook Viral' },
                          { id: 'clean', label: 'Simpel' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setSeoStyle(opt.id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                            seoStyle === opt.id
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label
                          htmlFor="seo-base-title"
                          className="text-[11px] font-medium text-slate-600"
                        >
                          Judul Dasar SEO (otomatis membentuk Part 01, Part 02...)
                        </label>
                        {seoBaseTitles[activeJob.id] !== undefined && (
                          <button
                            type="button"
                            onClick={() =>
                              setSeoBaseTitles((prev) => {
                                const next = { ...prev };
                                delete next[activeJob.id];
                                return next;
                              })
                            }
                            className="text-[11px] text-blue-600 hover:underline cursor-pointer"
                          >
                            Reset otomatis
                          </button>
                        )}
                      </div>
                      <input
                        id="seo-base-title"
                        type="text"
                        value={activeBaseSeoTitle}
                        onChange={(e) =>
                          setSeoBaseTitles((prev) => ({
                            ...prev,
                            [activeJob.id]: e.target.value,
                          }))
                        }
                        placeholder="Contoh: Wanita Pembasmi Preman"
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="seo-hashtags"
                        className="block text-[11px] font-medium text-slate-600 mb-1"
                      >
                        Hashtag SEO Otomatis
                      </label>
                      <input
                        id="seo-hashtags"
                        type="text"
                        value={seoHashtags}
                        onChange={(e) => setSeoHashtags(e.target.value)}
                        placeholder="#reels #alurcerita #fyp #viral"
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Inline Upload Guide Banner when user clicks "Upload FB Reels" */}
              {uploadGuide && (
                <div className="px-6 py-4 bg-blue-50 border-b border-blue-200 flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-blue-950">
                      Judul SEO Part {String(uploadGuide.partIndex).padStart(2, '0')} disalin &amp; video siap diunggah ke FB Reels
                    </p>
                    <p className="text-xs text-blue-900 mt-1 break-words">
                      File <span className="font-mono font-semibold">{uploadGuide.filename}</span>{' '}
                      sudah disimpan otomatis. Klik{' '}
                      <strong>
                        {isCapacitorNative() ? 'Kirim ke Upload FB Reels' : 'Buka FB Reels Web'}
                      </strong>{' '}
                      lalu pilih video tersebut &amp; tempel judul:{' '}
                      <span className="font-medium">&ldquo;{uploadGuide.seoTitle}&rdquo;</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {isCapacitorNative() ? (
                      <button
                        type="button"
                        disabled={Boolean(downloadProgress)}
                        onClick={() =>
                          void handleUploadToFbReels(uploadGuide.seg, {
                            title: uploadGuide.seoTitle,
                            hashtags: '',
                            fullText: uploadGuide.fullText,
                            filename: uploadGuide.filename,
                          })
                        }
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Kirim ke Upload FB Reels</span>
                      </button>
                    ) : (
                      <a
                        href="https://www.facebook.com/reels/create/"
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() =>
                          toggleSegmentUploaded(uploadGuide.jobId, uploadGuide.partIndex, true)
                        }
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap inline-flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Buka FB Reels Web</span>
                      </a>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(downloadProgress)}
                      onClick={() =>
                        void handleDownloadSegment(
                          uploadGuide.seg,
                          uploadGuide.filename,
                          `guide:${uploadGuide.partIndex}`
                        )
                      }
                      className="px-3 py-1.5 text-xs font-semibold text-blue-900 bg-white border border-blue-300 rounded-lg hover:bg-blue-100/70 whitespace-nowrap cursor-pointer"
                    >
                      Simpan Ulang MP4
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyTextToClipboard(uploadGuide.fullText)}
                      className="px-3 py-1.5 text-xs font-semibold text-blue-900 bg-white border border-blue-300 rounded-lg hover:bg-blue-100/70 whitespace-nowrap cursor-pointer"
                    >
                      Salin Ulang Judul
                    </button>
                    <button
                      type="button"
                      onClick={() => setUploadGuide(null)}
                      className="px-2 py-1.5 text-xs text-blue-700 hover:text-blue-950 cursor-pointer"
                    >
                      Tutup
                    </button>
                  </div>
                </div>
              )}

              {activeJob && activeJob.segments.length > 0 ? (() => {
                const filteredSegments = activeJob.segments.filter((seg) => {
                  const isUp = Boolean(uploadedSegmentsMap[`${activeJob.id}:${seg.index}`]);
                  if (segmentUploadFilter === 'uploaded') return isUp;
                  if (segmentUploadFilter === 'pending') return !isUp;
                  return true;
                });

                if (filteredSegments.length === 0) {
                  return (
                    <div className="px-6 py-10 text-center">
                      <p className="text-sm font-medium text-slate-700">
                        {segmentUploadFilter === 'pending'
                          ? 'Semua bagian pada video ini sudah ditandai Sudah Upload.'
                          : 'Belum ada bagian yang ditandai Sudah Upload.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => setSegmentUploadFilter('all')}
                        className="mt-3 px-3.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
                      >
                        Tampilkan Semua Bagian ({activeJob.segments.length})
                      </button>
                    </div>
                  );
                }

                return (
                  <>
                    {/* Mobile Thumb-Friendly Segment Cards (< md) */}
                    <div className="md:hidden divide-y divide-slate-200">
                      {filteredSegments.map((seg) => {
                        const isPlaying = activeSegment?.index === seg.index;
                        const seo = buildSegmentSeoTitle({
                          baseTitle: activeBaseSeoTitle,
                          partIndex: seg.index,
                          totalParts: activeJob.segments.length,
                          style: seoStyle,
                          hashtags: seoHashtags,
                        });
                        const segKey = `${activeJob.id}:${seg.index}`;
                        const isCopied = copiedSegmentKey === segKey;
                        const uploadedAtIso = uploadedSegmentsMap[segKey];
                        const isUploaded = Boolean(uploadedAtIso);

                        return (
                          <div
                            key={seg.index}
                            className={`p-4 space-y-3 transition-colors ${
                              isPlaying
                                ? 'bg-blue-50/60'
                                : isUploaded
                                  ? 'bg-emerald-50/40'
                                  : 'bg-white'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-slate-900 leading-snug">
                                  {seo.title}
                                </p>
                                <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                                  <span className="font-mono">{formatDuration(seg.startTime)}–{formatDuration(seg.endTime)}</span>
                                  {' · '}
                                  <span>{formatBytes(seg.sizeBytes)}</span>
                                  {' · '}
                                  <span className={isUploaded ? 'text-emerald-700 font-semibold' : 'text-slate-600 font-medium'}>
                                    {isUploaded
                                      ? `Sudah Upload${uploadedAtIso ? ` (${new Date(uploadedAtIso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })})` : ''}`
                                      : 'Belum Upload'}
                                  </span>
                                </p>
                              </div>
                              <button
                                type="button"
                                aria-label={`Hapus Part ${seg.index}`}
                                onClick={() => void handleDeleteSegment(activeJob.id, seg)}
                                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-red-600 rounded-lg border border-slate-200 bg-white cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                disabled={Boolean(downloadProgress)}
                                onClick={() => void handleUploadToFbReels(seg, seo, activeJob)}
                                className={`min-h-[42px] px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                                  isUploaded
                                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                                    : 'bg-blue-600 text-white'
                                }`}
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>{isUploaded ? 'Upload Ulang' : 'Upload Reels'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(downloadProgress)}
                                onClick={() => void handleDownloadSegment(seg, seo.filename, segKey)}
                                className="min-h-[42px] px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>
                                  {downloadProgress?.key === segKey
                                    ? `${downloadProgress.pct}%`
                                    : 'Simpan Galeri'}
                                </span>
                              </button>
                            </div>

                            <div className="grid grid-cols-3 gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setVideoPlaybackError(null);
                                  setSelectedSegmentIndex(seg.index);
                                  window.scrollTo({ top: 0, behavior: 'smooth' });
                                }}
                                className={`min-h-[38px] px-2 py-1.5 text-xs font-medium rounded-lg border inline-flex items-center justify-center gap-1 cursor-pointer ${
                                  isPlaying
                                    ? 'bg-blue-600 border-blue-600 text-white'
                                    : 'bg-white border-slate-200 text-slate-700'
                                }`}
                              >
                                <Play className="w-3 h-3" />
                                <span>Putar</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void copyTextToClipboard(seo.fullText, segKey)}
                                className="min-h-[38px] px-2 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 inline-flex items-center justify-center gap-1 cursor-pointer"
                              >
                                {isCopied ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-600" />
                                    <span className="text-emerald-700">Tersalin</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>Judul</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleSegmentUploaded(activeJob.id, seg.index, !isUploaded)}
                                className="min-h-[38px] px-2 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 inline-flex items-center justify-center gap-1 cursor-pointer"
                              >
                                {isUploaded ? 'Batal Tandai' : 'Tandai Sudah'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop Table (>= md) */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                            <th className="py-2.5 px-6">Bagian &amp; Judul Auto-SEO</th>
                            <th className="py-2.5 px-4">Waktu</th>
                            <th className="py-2.5 px-4 text-right">Ukuran</th>
                            <th className="py-2.5 px-4">Status Upload</th>
                            <th className="py-2.5 px-6 text-right">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 text-sm">
                          {filteredSegments.map((seg) => {
                            const isPlaying = activeSegment?.index === seg.index;
                            const seo = buildSegmentSeoTitle({
                              baseTitle: activeBaseSeoTitle,
                              partIndex: seg.index,
                              totalParts: activeJob.segments.length,
                              style: seoStyle,
                              hashtags: seoHashtags,
                            });
                            const segKey = `${activeJob.id}:${seg.index}`;
                            const isCopied = copiedSegmentKey === segKey;
                            const uploadedAtIso = uploadedSegmentsMap[segKey];
                            const isUploaded = Boolean(uploadedAtIso);

                            return (
                              <tr
                                key={seg.index}
                                className={`transition-colors ${
                                  isPlaying
                                    ? 'bg-blue-50/60'
                                    : isUploaded
                                      ? 'bg-emerald-50/45 hover:bg-emerald-50/75'
                                      : 'hover:bg-slate-50'
                                }`}
                              >
                                <td className="py-3.5 px-6 max-w-sm">
                                  <div className="font-medium text-slate-900 leading-snug">
                                    {seo.title}
                                  </div>
                                  <div className="text-[11px] text-slate-500 mt-1 truncate">
                                    <span className="font-mono text-slate-600">{seo.filename}</span>
                                    {' · '}
                                    <span>{seo.hashtags}</span>
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                                  <div>
                                    {formatDuration(seg.startTime)} – {formatDuration(seg.endTime)}
                                  </div>
                                  <div className="text-[11px] text-slate-500 mt-0.5">
                                    {formatDuration(seg.duration)}
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                                  {formatBytes(seg.sizeBytes)}
                                </td>
                                <td className="py-3.5 px-4 whitespace-nowrap">
                                  <div className="flex flex-col items-start gap-1">
                                    <span
                                      className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                                        isUploaded ? 'text-emerald-700' : 'text-slate-600'
                                      }`}
                                    >
                                      {isUploaded ? (
                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                      ) : (
                                        <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                      )}
                                      <span>
                                        {isUploaded ? 'Sudah Upload' : 'Belum Upload'}
                                      </span>
                                    </span>
                                    <div className="flex items-center gap-2 text-[11px] tabular-nums">
                                      {isUploaded && uploadedAtIso && (
                                        <span className="text-slate-500">
                                          {new Date(uploadedAtIso).toLocaleTimeString('id-ID', {
                                            hour: '2-digit',
                                            minute: '2-digit',
                                          })}
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          toggleSegmentUploaded(activeJob.id, seg.index, !isUploaded)
                                        }
                                        className="text-blue-600 hover:underline font-medium cursor-pointer"
                                      >
                                        {isUploaded ? 'Batalkan' : 'Tandai Sudah'}
                                      </button>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3.5 px-6 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setVideoPlaybackError(null);
                                        setSelectedSegmentIndex(seg.index);
                                      }}
                                      title="Putar pratinjau segmen"
                                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors inline-flex items-center gap-1 cursor-pointer ${
                                        isPlaying
                                          ? 'bg-blue-600 border-blue-600 text-white'
                                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                                      }`}
                                    >
                                      <Play className="w-3 h-3" />
                                      <span>Putar</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void copyTextToClipboard(seo.fullText, segKey)}
                                      title="Salin judul SEO dan hashtag"
                                      className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 transition-colors inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      {isCopied ? (
                                        <>
                                          <Check className="w-3 h-3 text-emerald-600" />
                                          <span className="text-emerald-700">Tersalin</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="w-3 h-3" />
                                          <span>Judul</span>
                                        </>
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={Boolean(downloadProgress)}
                                      onClick={() =>
                                        void handleDownloadSegment(seg, seo.filename, segKey)
                                      }
                                      title="Unduh MP4 utuh (verifikasi byte-per-byte) ke Galeri/Download"
                                      className="px-2.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-60 transition-colors inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <Download className="w-3 h-3" />
                                      <span>
                                        {downloadProgress?.key === segKey
                                          ? `${downloadProgress.pct}%`
                                          : 'MP4'}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={Boolean(downloadProgress)}
                                      onClick={() => void handleUploadToFbReels(seg, seo, activeJob)}
                                      title="Kirim langsung video & judul SEO ke postingan Facebook Reels"
                                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-md disabled:opacity-60 transition-colors inline-flex items-center gap-1 cursor-pointer ${
                                        isUploaded
                                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100'
                                          : 'bg-blue-600 text-white hover:bg-blue-700'
                                      }`}
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                      <span>{isUploaded ? 'Upload Ulang' : 'Upload'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      title={`Hapus Part ${String(seg.index).padStart(2, '0')} & bebaskan penyimpanan`}
                                      aria-label={`Hapus Part ${seg.index}`}
                                      onClick={() => void handleDeleteSegment(activeJob.id, seg)}
                                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md cursor-pointer transition-colors"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                );
              })() : (
                <div className="px-6 py-10 text-center">
                  <p className="text-sm font-medium text-slate-700">
                    Belum ada segmen video yang diproses
                  </p>
                  <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                    Tempel link Reels Facebook, unggah video lokal, atau jalankan Simulasi Demo untuk
                    menghasilkan potongan video 15 menit beserta judul Auto-SEO.
                  </p>
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Unified History & Upload Manager Section */}
        <section
          id="riwayat"
          className="mt-10 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs"
        >
          {(() => {
            const totalPartsAll = jobs.reduce((acc, j) => acc + j.segments.length, 0);
            const totalUploadedAll = jobs.reduce(
              (acc, j) =>
                acc +
                j.segments.filter((s) => Boolean(uploadedSegmentsMap[`${j.id}:${s.index}`])).length,
              0
            );
            const totalPendingAll = totalPartsAll - totalUploadedAll;
            const totalStorageAll = jobs.reduce(
              (acc, j) =>
                acc + j.segments.reduce((sAcc, s) => sAcc + (s.sizeBytes || 0), 0),
              0
            );
            const failedJobsCount = jobs.filter((j) => j.status === 'error').length;
            const query = historySearch.trim().toLowerCase();

            const filteredHistoryJobs = jobs.filter((j) => {
              const titleStr = (
                j.metadata?.title ||
                j.config.facebookUrl ||
                'Video Pemrosesan'
              ).toLowerCase();
              if (query && !titleStr.includes(query)) return false;

              const upCount = j.segments.filter((s) =>
                Boolean(uploadedSegmentsMap[`${j.id}:${s.index}`])
              ).length;
              if (historyJobFilter === 'error') return j.status === 'error';
              if (historyJobFilter === 'uploaded') {
                return j.segments.length > 0 && upCount === j.segments.length;
              }
              if (historyJobFilter === 'pending') {
                return (
                  j.status !== 'error' &&
                  (j.segments.length === 0 || upCount < j.segments.length)
                );
              }
              return true;
            });

            const allPartEntries = jobs.flatMap((j) => {
              const baseTitle = seoBaseTitles[j.id] ?? extractCleanBaseTitle(j.metadata?.title);
              return j.segments.map((seg) => {
                const segKey = `${j.id}:${seg.index}`;
                const uploadedAtIso = uploadedSegmentsMap[segKey] || null;
                const seo = buildSegmentSeoTitle({
                  baseTitle,
                  partIndex: seg.index,
                  totalParts: j.segments.length,
                  style: seoStyle,
                  hashtags: seoHashtags,
                });
                return {
                  job: j,
                  seg,
                  segKey,
                  uploadedAtIso,
                  isUploaded: Boolean(uploadedAtIso),
                  seo,
                  videoTitle: j.metadata?.title || j.config.facebookUrl || 'Video Pemrosesan',
                };
              });
            });

            const filteredPartEntries = allPartEntries.filter((entry) => {
              if (historyPartFilter === 'uploaded' && !entry.isUploaded) return false;
              if (historyPartFilter === 'pending' && entry.isUploaded) return false;
              if (query) {
                const hay =
                  `${entry.videoTitle} ${entry.seo.title} ${entry.seo.filename}`.toLowerCase();
                if (!hay.includes(query)) return false;
              }
              return true;
            });

            return (
              <>
                <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <History className="w-4 h-4 text-blue-600 shrink-0" />
                      <h2 className="font-display text-base font-semibold text-slate-900">
                        Riwayat Video &amp; Manager Status Upload
                      </h2>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{jobs.length} video</span>
                      <span aria-hidden="true">·</span>
                      <span>{totalPendingAll} part belum upload</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-700 font-medium">
                        {totalUploadedAll} part sudah upload
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <HardDrive className="w-3 h-3 text-slate-500" />
                        <span>{formatBytes(totalStorageAll)} tersimpan</span>
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {totalUploadedAll > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleCleanupAllUploadedEverywhere()}
                        className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Hapus Yg Sudah Upload ({totalUploadedAll})</span>
                      </button>
                    )}
                    {failedJobsCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleClearHistoryScope('failed')}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/70 rounded-lg whitespace-nowrap cursor-pointer transition-colors"
                      >
                        Hapus Gagal ({failedJobsCount})
                      </button>
                    )}
                    {jobs.length > 0 &&
                      (confirmClearHistory ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleClearHistoryScope('all')}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg whitespace-nowrap cursor-pointer"
                          >
                            Ya, Hapus Semua
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClearHistory(false)}
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmClearHistory(true)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200/70 rounded-lg whitespace-nowrap cursor-pointer transition-colors"
                        >
                          Bersihkan Semua
                        </button>
                      ))}
                    <button
                      type="button"
                      onClick={() => void fetchJobs()}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/70 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Segarkan</span>
                    </button>
                  </div>
                </div>

                {/* History View Mode + Filter + Search Toolbar */}
                <div className="px-6 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setHistoryTab('jobs')}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums cursor-pointer ${
                          historyTab === 'jobs'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Per Video ({jobs.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setHistoryTab('parts')}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums cursor-pointer ${
                          historyTab === 'parts'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Semua Part ({totalPartsAll})
                      </button>
                    </div>

                    {historyTab === 'jobs' ? (
                      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/60 rounded-lg">
                        {(
                          [
                            { id: 'all', label: 'Semua' },
                            { id: 'pending', label: 'Belum Tuntas' },
                            { id: 'uploaded', label: 'Tuntas Upload' },
                            { id: 'error', label: 'Gagal' },
                          ] as const
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setHistoryJobFilter(f.id)}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                              historyJobFilter === f.id
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/60 rounded-lg">
                        {(
                          [
                            { id: 'all', label: `Semua (${totalPartsAll})` },
                            { id: 'pending', label: `Belum Upload (${totalPendingAll})` },
                            { id: 'uploaded', label: `Sudah Upload (${totalUploadedAll})` },
                          ] as const
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setHistoryPartFilter(f.id)}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums cursor-pointer ${
                              historyPartFilter === f.id
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={historySearch}
                      onChange={(e) => setHistorySearch(e.target.value)}
                      placeholder="Cari judul video atau part..."
                      className="w-full min-h-[40px] pl-8 pr-9 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-blue-600"
                    />
                    {historySearch && (
                      <button
                        type="button"
                        aria-label="Hapus pencarian"
                        onClick={() => setHistorySearch('')}
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {historyTab === 'jobs' ? (
                  filteredHistoryJobs.length > 0 ? (
                    <>
                      {/* Mobile Job Cards (< md) */}
                      <div className="md:hidden divide-y divide-slate-200">
                        {filteredHistoryJobs.map((job) => {
                          const upCount = job.segments.filter((s) =>
                            Boolean(uploadedSegmentsMap[`${job.id}:${s.index}`])
                          ).length;
                          const jobBytes = job.segments.reduce(
                            (sum, s) => sum + (s.sizeBytes || 0),
                            0
                          );
                          const nextPending =
                            job.segments.find((s) => !uploadedSegmentsMap[`${job.id}:${s.index}`]) ||
                            null;
                          const nextSeo = nextPending
                            ? buildSegmentSeoTitle({
                                baseTitle:
                                  seoBaseTitles[job.id] ?? extractCleanBaseTitle(job.metadata?.title),
                                partIndex: nextPending.index,
                                totalParts: job.segments.length,
                                style: seoStyle,
                                hashtags: seoHashtags,
                              })
                            : null;

                          return (
                            <div
                              key={job.id}
                              className={`p-4 space-y-3 ${
                                activeJobId === job.id ? 'bg-blue-50/50' : 'bg-white'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <p className="text-sm font-semibold text-slate-900 line-clamp-2">
                                    {job.metadata?.title ||
                                      (job.config.sourceType === 'facebook'
                                        ? job.config.facebookUrl
                                        : 'Video Pemrosesan')}
                                  </p>
                                  <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                                    {new Date(job.createdAt).toLocaleString('id-ID', {
                                      day: '2-digit',
                                      month: 'short',
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                    {' · '}
                                    {job.config.sourceType === 'facebook'
                                      ? 'Facebook'
                                      : job.config.sourceType === 'demo'
                                        ? 'Demo'
                                        : 'Upload Lokal'}
                                    {jobBytes > 0 ? ` · ${formatBytes(jobBytes)}` : ''}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  aria-label="Hapus riwayat video"
                                  onClick={() => void handleDeleteJob(job.id)}
                                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-red-600 rounded-lg border border-slate-200 bg-white cursor-pointer shrink-0"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>

                              {job.segments.length > 0 && (
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                                    <span
                                      className={
                                        upCount === job.segments.length
                                          ? 'text-emerald-700 font-semibold'
                                          : 'text-slate-600 font-medium'
                                      }
                                    >
                                      {upCount}/{job.segments.length} part sudah upload
                                    </span>
                                    <span className="text-slate-500">
                                      {job.segments.length - upCount} sisa
                                    </span>
                                  </div>
                                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                    <div
                                      className="h-full bg-emerald-600 transition-[width] duration-200"
                                      style={{
                                        width: `${Math.round((upCount / job.segments.length) * 100)}%`,
                                      }}
                                    />
                                  </div>
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-2">
                                {nextPending && nextSeo && (
                                  <button
                                    type="button"
                                    disabled={Boolean(downloadProgress)}
                                    onClick={() =>
                                      void handleUploadToFbReels(nextPending, nextSeo, job)
                                    }
                                    className="flex-1 min-h-[40px] px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                    <span>
                                      Upload Part {String(nextPending.index).padStart(2, '0')}
                                    </span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveJobId(job.id);
                                    setSelectedSegmentIndex(
                                      nextPending?.index ?? job.segments[0]?.index ?? null
                                    );
                                    window.scrollTo({ top: 0, behavior: 'smooth' });
                                  }}
                                  className="min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                                >
                                  Buka ({job.segments.length} Part)
                                </button>
                                {upCount > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteUploadedSegmentsForJob(job.id)}
                                    className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg whitespace-nowrap cursor-pointer"
                                  >
                                    Hapus Yg Sudah ({upCount})
                                  </button>
                                )}
                                {job.status === 'error' && (
                                  <button
                                    type="button"
                                    onClick={() => handleRetryJob(job)}
                                    className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-lg whitespace-nowrap cursor-pointer"
                                  >
                                    Coba Lagi
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Desktop Job Table (>= md) */}
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                              <th className="py-2.5 px-6">Judul / Sumber</th>
                              <th className="py-2.5 px-4">Konfigurasi</th>
                              <th className="py-2.5 px-4 text-right">Ukuran</th>
                              <th className="py-2.5 px-4">Progres Upload</th>
                              <th className="py-2.5 px-4">Status</th>
                              <th className="py-2.5 px-6 text-right">Aksi</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 text-sm">
                            {filteredHistoryJobs.map((job) => {
                              const upCount = job.segments.filter((s) =>
                                Boolean(uploadedSegmentsMap[`${job.id}:${s.index}`])
                              ).length;
                              const jobBytes = job.segments.reduce(
                                (sum, s) => sum + (s.sizeBytes || 0),
                                0
                              );
                              const nextPending =
                                job.segments.find(
                                  (s) => !uploadedSegmentsMap[`${job.id}:${s.index}`]
                                ) || null;
                              const nextSeo = nextPending
                                ? buildSegmentSeoTitle({
                                    baseTitle:
                                      seoBaseTitles[job.id] ??
                                      extractCleanBaseTitle(job.metadata?.title),
                                    partIndex: nextPending.index,
                                    totalParts: job.segments.length,
                                    style: seoStyle,
                                    hashtags: seoHashtags,
                                  })
                                : null;

                              return (
                                <tr
                                  key={job.id}
                                  className={`transition-colors ${
                                    activeJobId === job.id ? 'bg-blue-50/50' : 'hover:bg-slate-50'
                                  }`}
                                >
                                  <td className="py-3 px-6 max-w-xs">
                                    <div className="font-medium text-slate-900 truncate">
                                      {job.metadata?.title ||
                                        (job.config.sourceType === 'facebook'
                                          ? job.config.facebookUrl
                                          : 'Video Pemrosesan')}
                                    </div>
                                    <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                      {new Date(job.createdAt).toLocaleString('id-ID', {
                                        day: '2-digit',
                                        month: 'short',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })}{' '}
                                      ·{' '}
                                      {job.config.sourceType === 'facebook'
                                        ? 'Facebook URL'
                                        : job.config.sourceType === 'demo'
                                          ? 'Simulasi Demo'
                                          : 'Upload Lokal'}
                                    </div>
                                  </td>
                                  <td className="py-3 px-4 text-xs text-slate-600">
                                    {[
                                      job.config.autoCut
                                        ? `Cut ${
                                            job.config.cutIntervalSeconds >= 60
                                              ? `${job.config.cutIntervalSeconds / 60}m`
                                              : `${job.config.cutIntervalSeconds}d`
                                          }`
                                        : 'Utuh',
                                      job.config.muteBacksound ? 'Mute Backsound' : 'Audio Asli',
                                      job.config.watermarkEnabled ? 'Watermark' : 'Polos',
                                    ].join(' · ')}
                                  </td>
                                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                                    {jobBytes > 0 ? formatBytes(jobBytes) : '—'}
                                  </td>
                                  <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                                    {job.segments.length > 0 ? (
                                      <div className="w-32 space-y-1">
                                        <div className="flex items-center justify-between text-xs">
                                          <span
                                            className={
                                              upCount === job.segments.length
                                                ? 'text-emerald-700 font-semibold'
                                                : upCount > 0
                                                  ? 'text-blue-700 font-medium'
                                                  : 'text-slate-600'
                                            }
                                          >
                                            {upCount}/{job.segments.length} part
                                          </span>
                                          <span className="text-[11px] text-slate-500">
                                            {Math.round((upCount / job.segments.length) * 100)}%
                                          </span>
                                        </div>
                                        <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                          <div
                                            className="h-full bg-emerald-600 transition-[width] duration-200"
                                            style={{
                                              width: `${Math.round((upCount / job.segments.length) * 100)}%`,
                                            }}
                                          />
                                        </div>
                                      </div>
                                    ) : (
                                      <span className="text-xs text-slate-500">—</span>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 whitespace-nowrap text-xs font-medium">
                                    {job.status === 'completed' ? (
                                      <span className="text-emerald-700">Selesai</span>
                                    ) : job.status === 'error' ? (
                                      <span className="text-red-700">Gagal</span>
                                    ) : (
                                      <span className="text-amber-700 tabular-nums">
                                        Memproses ({job.progress}%)
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-3 px-6 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center gap-1.5">
                                      {nextPending && nextSeo && (
                                        <button
                                          type="button"
                                          disabled={Boolean(downloadProgress)}
                                          onClick={() =>
                                            void handleUploadToFbReels(nextPending, nextSeo, job)
                                          }
                                          className="px-2.5 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 inline-flex items-center gap-1 cursor-pointer"
                                        >
                                          <ExternalLink className="w-3 h-3" />
                                          <span>
                                            Upload Part {String(nextPending.index).padStart(2, '0')}
                                          </span>
                                        </button>
                                      )}
                                      {upCount > 0 && (
                                        <button
                                          type="button"
                                          title="Hapus part yang sudah diupload pada video ini"
                                          onClick={() =>
                                            void handleDeleteUploadedSegmentsForJob(job.id)
                                          }
                                          className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 cursor-pointer"
                                        >
                                          Hapus Sudah ({upCount})
                                        </button>
                                      )}
                                      {job.status === 'error' && (
                                        <button
                                          type="button"
                                          onClick={() => handleRetryJob(job)}
                                          className="px-2.5 py-1.5 text-xs font-semibold rounded-md border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 cursor-pointer"
                                        >
                                          Coba Lagi
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setActiveJobId(job.id);
                                          setSelectedSegmentIndex(
                                            nextPending?.index ?? job.segments[0]?.index ?? null
                                          );
                                          window.scrollTo({ top: 0, behavior: 'smooth' });
                                        }}
                                        className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                                      >
                                        Buka
                                      </button>
                                      <button
                                        type="button"
                                        aria-label="Hapus riwayat"
                                        onClick={() => void handleDeleteJob(job.id)}
                                        className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-md cursor-pointer transition-colors"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ) : (
                    <div className="px-6 py-10 text-center text-xs text-slate-500">
                      {jobs.length === 0
                        ? 'Riwayat pemrosesan video masih kosong.'
                        : 'Tidak ada video yang cocok dengan filter atau kata kunci pencarian.'}
                    </div>
                  )
                ) : filteredPartEntries.length > 0 ? (
                  <>
                    {/* Cross-Video All Parts List — Mobile Cards (< md) */}
                    <div className="md:hidden divide-y divide-slate-200">
                      {filteredPartEntries.map(({ job, seg, segKey, uploadedAtIso, isUploaded, seo, videoTitle }) => (
                        <div
                          key={segKey}
                          className={`p-4 space-y-2.5 ${
                            isUploaded ? 'bg-emerald-50/40' : 'bg-white'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-xs text-slate-500 truncate">{videoTitle}</p>
                              <p className="text-sm font-semibold text-slate-900 mt-0.5 leading-snug">
                                {seo.title}
                              </p>
                              <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                                <span className="font-mono">{formatDuration(seg.startTime)}–{formatDuration(seg.endTime)}</span>
                                {' · '}
                                <span>{formatBytes(seg.sizeBytes)}</span>
                                {' · '}
                                <span className={isUploaded ? 'text-emerald-700 font-semibold' : 'text-slate-600 font-medium'}>
                                  {isUploaded
                                    ? `Sudah Upload${uploadedAtIso ? ` (${new Date(uploadedAtIso).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })})` : ''}`
                                    : 'Belum Upload'}
                                </span>
                              </p>
                            </div>
                            <button
                              type="button"
                              aria-label={`Hapus Part ${seg.index}`}
                              onClick={() => void handleDeleteSegment(job.id, seg)}
                              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-red-600 rounded-lg border border-slate-200 bg-white cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              disabled={Boolean(downloadProgress)}
                              onClick={() => void handleUploadToFbReels(seg, seo, job)}
                              className={`min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                                isUploaded
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                                  : 'bg-blue-600 text-white'
                              }`}
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              <span>{isUploaded ? 'Upload Ulang' : 'Upload Reels'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleSegmentUploaded(job.id, seg.index, !isUploaded)}
                              className="min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer"
                            >
                              {isUploaded ? 'Tandai Belum' : 'Tandai Sudah'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Cross-Video All Parts Table (>= md) */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                            <th className="py-2.5 px-6">Part &amp; Judul Video</th>
                            <th className="py-2.5 px-4">Waktu / Ukuran</th>
                            <th className="py-2.5 px-4">Status Upload</th>
                            <th className="py-2.5 px-6 text-right">Aksi Cepat</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 text-sm">
                          {filteredPartEntries.map(({ job, seg, segKey, uploadedAtIso, isUploaded, seo, videoTitle }) => (
                            <tr
                              key={segKey}
                              className={`transition-colors ${
                                isUploaded ? 'bg-emerald-50/40 hover:bg-emerald-50/70' : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-3 px-6 max-w-md">
                                <div className="text-[11px] text-slate-500 truncate">{videoTitle}</div>
                                <div className="font-medium text-slate-900 leading-snug mt-0.5">
                                  {seo.title}
                                </div>
                                <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                                  {seo.filename}
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                                <div>
                                  {formatDuration(seg.startTime)} – {formatDuration(seg.endTime)}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {formatBytes(seg.sizeBytes)}
                                </div>
                              </td>
                              <td className="py-3 px-4 whitespace-nowrap text-xs">
                                <div className="flex flex-col items-start gap-0.5">
                                  <span
                                    className={`inline-flex items-center gap-1.5 font-semibold ${
                                      isUploaded ? 'text-emerald-700' : 'text-slate-600'
                                    }`}
                                  >
                                    {isUploaded ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    ) : (
                                      <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                    )}
                                    <span>{isUploaded ? 'Sudah Upload' : 'Belum Upload'}</span>
                                  </span>
                                  <div className="flex items-center gap-2 text-[11px] tabular-nums">
                                    {isUploaded && uploadedAtIso && (
                                      <span className="text-slate-500">
                                        {new Date(uploadedAtIso).toLocaleString('id-ID', {
                                          day: '2-digit',
                                          month: 'short',
                                          hour: '2-digit',
                                          minute: '2-digit',
                                        })}
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => toggleSegmentUploaded(job.id, seg.index, !isUploaded)}
                                      className="text-blue-600 hover:underline font-medium cursor-pointer"
                                    >
                                      {isUploaded ? 'Batalkan' : 'Tandai Sudah'}
                                    </button>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 px-6 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveJobId(job.id);
                                      setSelectedSegmentIndex(seg.index);
                                      setVideoPlaybackError(null);
                                      window.scrollTo({ top: 0, behavior: 'smooth' });
                                    }}
                                    className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Play className="w-3 h-3" />
                                    <span>Putar</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void copyTextToClipboard(seo.fullText, segKey)}
                                    className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    {copiedSegmentKey === segKey ? (
                                      <Check className="w-3 h-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                    <span>Judul</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={Boolean(downloadProgress)}
                                    onClick={() => void handleDownloadSegment(seg, seo.filename, segKey)}
                                    className="px-2.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Download className="w-3 h-3" />
                                    <span>MP4</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={Boolean(downloadProgress)}
                                    onClick={() => void handleUploadToFbReels(seg, seo, job)}
                                    className={`px-2.5 py-1.5 text-xs font-semibold rounded-md inline-flex items-center gap-1 cursor-pointer ${
                                      isUploaded
                                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100'
                                        : 'bg-blue-600 text-white hover:bg-blue-700'
                                    }`}
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    <span>{isUploaded ? 'Upload Ulang' : 'Upload'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Hapus Part ${seg.index}`}
                                    onClick={() => void handleDeleteSegment(job.id, seg)}
                                    className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-md cursor-pointer transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <div className="px-6 py-10 text-center text-xs text-slate-500">
                    {totalPartsAll === 0
                      ? 'Belum ada part potongan video di riwayat.'
                      : 'Tidak ada part video yang sesuai filter atau pencarian.'}
                  </div>
                )}
              </>
            );
          })()}
        </section>
      </main>
      )}

      {viewMode === 'studio' && activeStudioBearer && (
        <nav
          aria-label="Navigasi cepat mobile"
          className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 px-3 py-1.5 grid grid-cols-3 gap-1 shadow-sm"
        >
          <a
            href="#studio"
            className="min-h-[44px] rounded-lg flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
          >
            <Scissors className="w-4 h-4 text-blue-600" />
            <span>Studio</span>
          </a>
          <a
            href="#segmen"
            className="min-h-[44px] rounded-lg flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
          >
            <Film className="w-4 h-4 text-blue-600" />
            <span>
              Segmen{activeJob?.segments.length ? ` (${activeJob.segments.length})` : ''}
            </span>
          </a>
          <a
            href="#riwayat"
            className="min-h-[44px] rounded-lg flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
          >
            <History className="w-4 h-4 text-blue-600" />
            <span>Riwayat{jobs.length > 0 ? ` (${jobs.length})` : ''}</span>
          </a>
        </nav>
      )}

      <footer className="border-t border-slate-200 bg-white mt-12 pb-20 md:pb-0">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-600">
          <span>
            ReelsCutter · Powered by{' '}
            <a
              href="https://limopancer.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-800 font-semibold hover:underline"
            >
              limopancer.com
            </a>
          </span>
          <div className="flex flex-wrap items-center gap-4 font-medium">
            <span className="text-slate-600">Sewa Lisensi:</span>
            {publicInfo.contactWhatsapp && (
              <a
                href={publicInfo.contactWhatsapp}
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-700 hover:underline"
              >
                WhatsApp
              </a>
            )}
            {publicInfo.contactTiktok && (
              <a
                href={publicInfo.contactTiktok}
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-800 hover:underline"
              >
                TikTok
              </a>
            )}
            <a
              href={publicInfo.portalUrl || 'https://limopancer.com'}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-700 hover:underline"
            >
              limopancer.com
            </a>
          </div>
        </div>
      </footer>
      <OfflineIndicator />
    </div>
  );
}
