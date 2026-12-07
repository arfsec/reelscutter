import { Capacitor, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { PipelineConfig, SourceType, VideoJob, VideoSegment } from '../types';
import { isCapacitorNative } from './apiBase';

interface NativeCutSegmentInfo {
  index: number;
  filename: string;
  startTime: number;
  endTime: number;
  duration: number;
  sizeBytes: number;
  fileUri: string;
}

export interface NativeCutProgressResponse {
  jobId?: string;
  title?: string;
  createdAt?: string;
  status: 'processing' | 'completed' | 'error';
  progress: number;
  stepLabel: string;
  durationSec?: number;
  width?: number;
  height?: number;
  estimatedSegments?: number;
  segments?: NativeCutSegmentInfo[];
  error?: string;
}

export interface NativeDownloadProgressResponse {
  jobId?: string;
  title?: string;
  createdAt?: string;
  status: 'downloading' | 'completed' | 'error';
  progress: number;
  loadedBytes: number;
  totalBytes: number;
  stepLabel: string;
  fileUri?: string;
  cutAlreadyStarted?: boolean;
  error?: string;
}

export interface NativeBackgroundStatus {
  daemonEnabled: boolean;
  serviceRunning: boolean;
  ignoringBatteryOptimizations: boolean;
  notificationsGranted: boolean;
}

export interface NativePickedVideoFile {
  uri: string;
  name: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
}

interface CapacitorMediaSaveCutPlugin {
  pickVideoFile?: () => Promise<{
    cancelled?: boolean;
    uri?: string;
    name?: string;
    sizeBytes?: number;
    durationSec?: number;
    width?: number;
    height?: number;
  }>;
  probeVideo: (opts: { uri: string }) => Promise<{
    durationSec: number;
    width: number;
    height: number;
    rotation?: number;
  }>;
  startCutJob: (opts: {
    jobId: string;
    uri: string;
    intervalSeconds: number;
    autoCut: boolean;
    baseFilename: string;
    title?: string;
    createdAt?: string;
  }) => Promise<{ started: boolean; jobId: string }>;
  getCutProgress: (opts: { jobId: string }) => Promise<NativeCutProgressResponse>;
  cleanupCutJob: (opts: { jobId: string }) => Promise<{ cleaned: boolean }>;
  deleteSegmentFile?: (opts: {
    jobId?: string;
    uri?: string;
    filename?: string;
  }) => Promise<{ deleted: boolean }>;
  startFbDownloadJob: (opts: {
    jobId: string;
    proxyUrl: string;
    directUrl?: string;
    proxyBaseUrl?: string;
    probeEndpoint?: string;
    facebookUrl?: string;
    token?: string;
    title?: string;
    createdAt?: string;
    autoStartCut?: boolean;
    autoCut?: boolean;
    intervalSeconds?: number;
    baseFilename?: string;
  }) => Promise<{ started: boolean; jobId: string }>;
  getFbDownloadProgress: (opts: { jobId: string }) => Promise<NativeDownloadProgressResponse>;
  cleanupDownloadJob: (opts: { jobId: string }) => Promise<{ cleaned: boolean }>;
  getActiveBackgroundJobs: () => Promise<{
    downloads: NativeDownloadProgressResponse[];
    cuts: NativeCutProgressResponse[];
  }>;
  getBackgroundStatus?: () => Promise<NativeBackgroundStatus>;
  setPersistentBackgroundMode?: (opts: {
    enabled: boolean;
  }) => Promise<{ daemonEnabled: boolean; serviceRunning: boolean }>;
  requestIgnoreBatteryOptimizations?: () => Promise<{
    alreadyIgnored: boolean;
    requested: boolean;
  }>;
  requestNotificationPermission?: () => Promise<{ requested: boolean }>;
  startBackgroundKeepAlive: (opts: {
    title?: string;
    text?: string;
    progress?: number;
  }) => Promise<{ active: boolean }>;
  updateBackgroundKeepAlive: (opts: {
    title?: string;
    text?: string;
    progress?: number;
  }) => Promise<{ updated: boolean }>;
  stopBackgroundKeepAlive: () => Promise<{ stopped: boolean }>;
  normalizeMp4: (opts: {
    uri: string;
    filename?: string;
    jobId?: string;
  }) => Promise<{
    uri: string;
    sizeBytes?: number;
    durationSec?: number;
    normalized?: boolean;
  }>;
  httpJsonRequest?: (opts: {
    url: string;
    method?: string;
    body?: string;
    bearer?: string;
    licenseToken?: string;
    adminToken?: string;
  }) => Promise<{
    status: number;
    contentType?: string;
    body?: string;
  }>;
}

const MediaSaveCut = registerPlugin<CapacitorMediaSaveCutPlugin>('MediaSave');

function blobSliceToDataView(blob: Blob, start: number, end: number): Promise<DataView> {
  return blob.slice(start, end).arrayBuffer().then((buf) => new DataView(buf));
}

function readFourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

/**
 * Reads exact duration from an MP4/MOV/M4V file's `moov -> mvhd` atom using small range slices.
 * Works in <5ms even for multi-gigabyte >3-hour videos without loading the file into memory.
 */
export async function parseMp4DurationSeconds(file: Blob): Promise<number | null> {
  try {
    const fileSize = file.size;
    if (fileSize < 16) return null;

    let offset = 0;
    let steps = 0;
    while (offset + 8 <= fileSize && steps < 256) {
      steps += 1;
      const hdrEnd = Math.min(fileSize, offset + 16);
      const hdr = await blobSliceToDataView(file, offset, hdrEnd);
      if (hdr.byteLength < 8) break;

      const size32 = hdr.getUint32(0, false);
      const boxType = readFourCC(hdr, 4);
      let headerSize = 8;
      let boxSize = size32;

      if (size32 === 1) {
        if (hdr.byteLength < 16) break;
        const hi = hdr.getUint32(8, false);
        const lo = hdr.getUint32(12, false);
        boxSize = hi * 4294967296 + lo;
        headerSize = 16;
      } else if (size32 === 0) {
        boxSize = fileSize - offset;
      }

      if (!Number.isFinite(boxSize) || boxSize < headerSize) break;

      if (boxType === 'moov') {
        const moovEnd = Math.min(fileSize, offset + boxSize);
        let childOffset = offset + headerSize;
        let childSteps = 0;
        while (childOffset + 8 <= moovEnd && childSteps < 256) {
          childSteps += 1;
          const chHdr = await blobSliceToDataView(
            file,
            childOffset,
            Math.min(moovEnd, childOffset + 16)
          );
          if (chHdr.byteLength < 8) break;

          const chSize32 = chHdr.getUint32(0, false);
          const chType = readFourCC(chHdr, 4);
          let chHeaderSize = 8;
          let chSize = chSize32;

          if (chSize32 === 1) {
            if (chHdr.byteLength < 16) break;
            const hi = chHdr.getUint32(8, false);
            const lo = chHdr.getUint32(12, false);
            chSize = hi * 4294967296 + lo;
            chHeaderSize = 16;
          } else if (chSize32 === 0) {
            chSize = moovEnd - childOffset;
          }

          if (!Number.isFinite(chSize) || chSize < chHeaderSize) break;

          if (chType === 'mvhd') {
            const payloadOffset = childOffset + chHeaderSize;
            const mvhdView = await blobSliceToDataView(
              file,
              payloadOffset,
              Math.min(moovEnd, payloadOffset + 40)
            );
            if (mvhdView.byteLength < 20) return null;
            const version = mvhdView.getUint8(0);
            if (version === 0) {
              const timescale = mvhdView.getUint32(12, false);
              const duration = mvhdView.getUint32(16, false);
              if (timescale > 0 && duration > 0) {
                return duration / timescale;
              }
            } else if (version === 1 && mvhdView.byteLength >= 32) {
              const timescale = mvhdView.getUint32(20, false);
              const hi = mvhdView.getUint32(24, false);
              const lo = mvhdView.getUint32(28, false);
              const duration = hi * 4294967296 + lo;
              if (timescale > 0 && duration > 0) {
                return duration / timescale;
              }
            }
            return null;
          }

          childOffset += chSize;
        }
        return null;
      }

      offset += boxSize;
    }
  } catch {
    return null;
  }
  return null;
}

function blobChunkToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Gagal membaca potongan file video di perangkat.'));
    reader.readAsDataURL(blob);
  });
}

async function stageInputBlobToNativeCache(
  blob: Blob,
  cachePath: string,
  onProgress: (pct: number, writtenMb: number, totalMb: number) => void
): Promise<string> {
  const CHUNK_SIZE = 2 * 1024 * 1024;
  const totalBytes = Math.max(1, blob.size);
  const totalMb = totalBytes / (1024 * 1024);
  let offset = 0;
  let uri = '';

  while (offset < totalBytes) {
    const end = Math.min(totalBytes, offset + CHUNK_SIZE);
    const slice = blob.slice(offset, end);
    const base64Chunk = await blobChunkToBase64(slice);

    if (offset === 0) {
      const res = await Filesystem.writeFile({
        path: cachePath,
        data: base64Chunk,
        directory: Directory.Cache,
        recursive: true,
      });
      uri = res.uri;
    } else {
      await Filesystem.appendFile({
        path: cachePath,
        data: base64Chunk,
        directory: Directory.Cache,
      });
    }
    offset = end;
    onProgress(Math.round((offset / totalBytes) * 100), offset / (1024 * 1024), totalMb);
  }

  if (!uri) {
    const res = await Filesystem.getUri({ path: cachePath, directory: Directory.Cache });
    uri = res.uri;
  }
  return uri;
}

function pickSupportedVideoMime(): { mimeType: string; ext: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: 'video/webm', ext: 'webm' };
  }
  const candidates: Array<{ mimeType: string; ext: 'mp4' | 'webm' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  for (const item of candidates) {
    if (MediaRecorder.isTypeSupported(item.mimeType)) {
      return item;
    }
  }
  return { mimeType: 'video/webm', ext: 'webm' };
}

function createMediaRecorderSafe(
  stream: MediaStream,
  preferredMime: string
): { recorder: MediaRecorder; mimeType: string; ext: 'mp4' | 'webm' } {
  const candidates = [
    preferredMime,
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  for (const mime of candidates) {
    if (!mime) continue;
    try {
      const rec = new MediaRecorder(stream, { mimeType: mime });
      const actualMime = rec.mimeType || mime;
      return {
        recorder: rec,
        mimeType: actualMime,
        ext: actualMime.includes('mp4') ? 'mp4' : 'webm',
      };
    } catch {
      // try next supported container/codec
    }
  }
  const fallbackRec = new MediaRecorder(stream);
  const actualMime = fallbackRec.mimeType || 'video/webm';
  return {
    recorder: fallbackRec,
    mimeType: actualMime,
    ext: actualMime.includes('mp4') ? 'mp4' : 'webm',
  };
}

function loadImage(file: File): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  partIndex: number,
  totalParts: number,
  config: PipelineConfig,
  logoImg: HTMLImageElement | null
): void {
  if (config.partTitleOverlayEnabled) {
    const partLabel = `PART ${String(partIndex).padStart(2, '0')}`;
    const barHeight = Math.round(height * 0.085);
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fillRect(0, Math.round(height * 0.03), width, barHeight);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.max(16, Math.round(width * 0.036))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const customTitle = config.partTitleOverlayText?.trim();
    const headerText = customTitle
      ? `${partLabel}/${String(totalParts).padStart(2, '0')} · ${customTitle}`
      : partLabel;
    ctx.fillText(headerText.slice(0, 48), width / 2, Math.round(height * 0.03 + barHeight / 2));
    ctx.restore();
  }

  if (config.watermarkEnabled) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0.1, config.watermarkOpacity || 0.75));
    const pad = Math.round(width * 0.035);
    const fontSize = Math.max(13, Math.round(width * 0.028));
    ctx.font = `600 ${fontSize}px sans-serif`;

    let x = width - pad;
    let y = height - pad;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';

    if (config.watermarkPosition === 'top-left') {
      x = pad;
      y = Math.round(height * 0.14);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
    } else if (config.watermarkPosition === 'top-right') {
      x = width - pad;
      y = Math.round(height * 0.14);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
    } else if (config.watermarkPosition === 'bottom-left') {
      x = pad;
      y = height - pad;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
    } else if (config.watermarkPosition === 'center') {
      x = width / 2;
      y = height / 2;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
    }

    if (logoImg) {
      const logoW = Math.round(width * 0.14);
      const logoH = Math.round((logoImg.height / Math.max(1, logoImg.width)) * logoW);
      const lx =
        ctx.textAlign === 'right'
          ? x - logoW
          : ctx.textAlign === 'center'
            ? x - logoW / 2
            : x;
      const ly =
        ctx.textBaseline === 'bottom'
          ? y - logoH - fontSize - 6
          : ctx.textBaseline === 'middle'
            ? y - logoH / 2 - fontSize
            : y;
      ctx.drawImage(logoImg, lx, ly, logoW, logoH);
    }

    if (config.watermarkText?.trim()) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      const metrics = ctx.measureText(config.watermarkText);
      const bgW = metrics.width + 16;
      const bgH = fontSize + 10;
      const bgX =
        ctx.textAlign === 'right'
          ? x - bgW + 8
          : ctx.textAlign === 'center'
            ? x - bgW / 2
            : x - 8;
      const bgY =
        ctx.textBaseline === 'bottom'
          ? y - bgH + 4
          : ctx.textBaseline === 'middle'
            ? y - bgH / 2
            : y - 4;
      ctx.fillRect(bgX, bgY, bgW, bgH);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(config.watermarkText.trim(), x, y);
    }
    ctx.restore();
  }
}

async function createDemoBlob(
  onProgress?: (pct: number, stepLabel: string) => void
): Promise<{ file: File; duration: number; title: string }> {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 1280;
  const ctx = canvas.getContext('2d')!;
  const { mimeType: preferredMime } = pickSupportedVideoMime();
  const stream = canvas.captureStream(24);

  let demoAudioCtx: AudioContext | null = null;
  const oscList: OscillatorNode[] = [];
  try {
    const AudioCtxCtor =
      typeof AudioContext !== 'undefined'
        ? AudioContext
        : (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtxCtor) {
      demoAudioCtx = new AudioCtxCtor();
      await demoAudioCtx.resume().catch(() => undefined);
      const dest = demoAudioCtx.createMediaStreamDestination();

      const voiceOsc = demoAudioCtx.createOscillator();
      voiceOsc.type = 'triangle';
      voiceOsc.frequency.value = 440;
      const voiceGain = demoAudioCtx.createGain();
      voiceGain.gain.value = 0.18;
      voiceOsc.connect(voiceGain).connect(dest);

      const bgBass = demoAudioCtx.createOscillator();
      bgBass.type = 'sine';
      bgBass.frequency.value = 90;
      const bgGain = demoAudioCtx.createGain();
      bgGain.gain.value = 0.08;
      bgBass.connect(bgGain).connect(dest);

      voiceOsc.start();
      bgBass.start();
      oscList.push(voiceOsc, bgBass);
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    }
  } catch {
    // ignore if audio synthesis unsupported
  }

  const { recorder, mimeType, ext } = createMediaRecorderSafe(stream, preferredMime);
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  recorder.start(250);

  const startMs = Date.now();
  let lastReportAt = 0;
  try {
    await new Promise<void>((resolve) => {
      const tick = () => {
        const elapsed = (Date.now() - startMs) / 1000;
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#2563eb';
        ctx.fillRect(60, 480 + Math.sin(elapsed * 3) * 40, 600, 120);
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 42px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('ReelsCutter Demo Video', canvas.width / 2, 540);
        ctx.font = '500 28px monospace';
        ctx.fillText(`${elapsed.toFixed(1)}s / 36.0s`, canvas.width / 2, 660);

        const now = Date.now();
        if (onProgress && now - lastReportAt >= 250) {
          lastReportAt = now;
          const pct = Math.min(20, 8 + Math.round((elapsed / 36) * 12));
          onProgress(pct, `Menyiapkan simulasi video & audio (${elapsed.toFixed(1)}d / 36.0d)...`);
        }

        if (elapsed >= 36) {
          window.clearInterval(timer);
          resolve();
        }
      };
      // Use interval so background tab minimization doesn't freeze frame pump
      const timer = window.setInterval(tick, 42);
      tick();
    });

    if (recorder.state === 'recording') {
      await new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
        recorder.stop();
      });
    }
  } finally {
    oscList.forEach((o) => {
      try {
        o.stop();
      } catch {
        // ignore
      }
    });
    stream.getTracks().forEach((t) => t.stop());
    if (demoAudioCtx) {
      await demoAudioCtx.close().catch(() => undefined);
    }
  }

  const blob = new Blob(chunks, { type: mimeType });
  return {
    file: new File([blob], `demo_reelscutter.${ext}`, { type: mimeType }),
    duration: 36,
    title: 'Demo Video ReelsCutter',
  };
}

/**
 * Legacy export kept non-blocking so background tasks continue seamlessly without pausing.
 */
export async function waitForForeground(): Promise<void> {
  return;
}

export async function startNativeBackgroundKeepAlive(
  title: string,
  text: string,
  progress = 0
): Promise<() => Promise<void>> {
  if (!isCapacitorNative()) {
    return async () => undefined;
  }
  try {
    await MediaSaveCut.startBackgroundKeepAlive({ title, text, progress });
    return async () => {
      try {
        await MediaSaveCut.stopBackgroundKeepAlive();
      } catch {
        // ignore
      }
    };
  } catch {
    return async () => undefined;
  }
}

export async function getNativeBackgroundStatus(): Promise<NativeBackgroundStatus | null> {
  if (!isCapacitorNative() || !MediaSaveCut.getBackgroundStatus) {
    return null;
  }
  try {
    return await MediaSaveCut.getBackgroundStatus();
  } catch {
    return null;
  }
}

export async function setNativePersistentBackgroundMode(
  enabled: boolean
): Promise<{ daemonEnabled: boolean; serviceRunning: boolean } | null> {
  if (!isCapacitorNative() || !MediaSaveCut.setPersistentBackgroundMode) {
    return null;
  }
  try {
    return await MediaSaveCut.setPersistentBackgroundMode({ enabled });
  } catch {
    return null;
  }
}

export async function requestNativeIgnoreBatteryOptimizations(): Promise<{
  alreadyIgnored: boolean;
  requested: boolean;
} | null> {
  if (!isCapacitorNative() || !MediaSaveCut.requestIgnoreBatteryOptimizations) {
    return null;
  }
  try {
    return await MediaSaveCut.requestIgnoreBatteryOptimizations();
  } catch {
    return null;
  }
}

export async function requestNativeNotificationPermission(): Promise<void> {
  if (!isCapacitorNative() || !MediaSaveCut.requestNotificationPermission) {
    return;
  }
  try {
    await MediaSaveCut.requestNotificationPermission();
  } catch {
    // ignore
  }
}

export async function listNativeBackgroundJobs(): Promise<{
  downloads: NativeDownloadProgressResponse[];
  cuts: NativeCutProgressResponse[];
}> {
  if (!isCapacitorNative()) {
    return { downloads: [], cuts: [] };
  }
  try {
    return await MediaSaveCut.getActiveBackgroundJobs();
  } catch {
    return { downloads: [], cuts: [] };
  }
}

async function acquireScreenWakeLock(): Promise<() => void> {
  try {
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (nav.wakeLock?.request) {
      const sentinel = await nav.wakeLock.request('screen');
      return () => {
        void sentinel.release().catch(() => undefined);
      };
    }
  } catch {
    // ignore unsupported or battery-saver restrictions
  }
  return () => undefined;
}

export function mapNativeCutSegments(
  segments: NativeCutSegmentInfo[] | undefined
): VideoSegment[] {
  return (segments || []).map((s) => ({
    index: s.index,
    filename: s.filename,
    startTime: s.startTime,
    endTime: s.endTime,
    duration: s.duration,
    sizeBytes: s.sizeBytes,
    streamUrl: Capacitor.convertFileSrc(s.fileUri),
    downloadUrl: s.fileUri,
    nativeUri: s.fileUri,
  }));
}

export async function deleteNativeSegmentFile(opts: {
  jobId: string;
  uri?: string;
  filename?: string;
}): Promise<boolean> {
  if (!isCapacitorNative() || !MediaSaveCut.deleteSegmentFile) return false;
  try {
    const res = await MediaSaveCut.deleteSegmentFile(opts);
    return Boolean(res?.deleted);
  } catch {
    return false;
  }
}

export async function pickNativeVideoFile(): Promise<
  | { supported: false }
  | { supported: true; cancelled: true }
  | { supported: true; cancelled: false; file: NativePickedVideoFile }
> {
  if (!isCapacitorNative() || !MediaSaveCut.pickVideoFile) {
    return { supported: false };
  }
  try {
    const res = await MediaSaveCut.pickVideoFile();
    if (!res || res.cancelled || !res.uri) {
      return { supported: true, cancelled: true };
    }
    return {
      supported: true,
      cancelled: false,
      file: {
        uri: res.uri,
        name: res.name || 'Video_Lokal.mp4',
        sizeBytes: res.sizeBytes || 0,
        durationSec: res.durationSec || 0,
        width: res.width || 720,
        height: res.height || 1280,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    if (/not implemented|unimplemented/i.test(msg)) {
      return { supported: false };
    }
    throw err;
  }
}

export async function pollNativeFbDownloadUntilDone(params: {
  jobId: string;
  onProgress: (loadedMb: number, pct: number, statusNote?: string) => void;
}): Promise<{ fileUri: string; totalBytes: number; cutAlreadyStarted?: boolean }> {
  let bridgeErrors = 0;
  while (true) {
    await new Promise<void>((r) => window.setTimeout(r, 450));
    let st: NativeDownloadProgressResponse;
    try {
      st = await MediaSaveCut.getFbDownloadProgress({ jobId: params.jobId });
      bridgeErrors = 0;
    } catch (err) {
      bridgeErrors += 1;
      if (bridgeErrors <= 8) {
        continue;
      }
      throw err;
    }
    const loadedMb = (st.loadedBytes || 0) / (1024 * 1024);
    params.onProgress(loadedMb, st.progress ?? -1, st.stepLabel);
    if (st.status === 'error') {
      throw new Error(st.error || 'Gagal mengunduh video dari Facebook.');
    }
    if (st.cutAlreadyStarted) {
      return {
        fileUri: st.fileUri || '',
        totalBytes: st.totalBytes || st.loadedBytes || 0,
        cutAlreadyStarted: true,
      };
    }
    if (st.status === 'completed' && st.fileUri) {
      return {
        fileUri: st.fileUri,
        totalBytes: st.totalBytes || st.loadedBytes || 0,
        cutAlreadyStarted: false,
      };
    }
  }
}

export async function fetchFacebookVideoNative(params: {
  jobId: string;
  createdAt: string;
  proxyUrl: string;
  directUrl?: string;
  proxyBaseUrl?: string;
  probeEndpoint?: string;
  facebookUrl?: string;
  title: string;
  token: string;
  autoStartCut?: boolean;
  autoCut?: boolean;
  intervalSeconds?: number;
  baseFilename?: string;
  onProgress: (loadedMb: number, pct: number, statusNote?: string) => void;
}): Promise<{ fileUri: string; totalBytes: number; cutAlreadyStarted?: boolean } | null> {
  if (!isCapacitorNative()) return null;
  try {
    await MediaSaveCut.startFbDownloadJob({
      jobId: params.jobId,
      proxyUrl: params.proxyUrl,
      directUrl: params.directUrl,
      proxyBaseUrl: params.proxyBaseUrl,
      probeEndpoint: params.probeEndpoint,
      facebookUrl: params.facebookUrl,
      token: params.token,
      title: params.title,
      createdAt: params.createdAt,
      autoStartCut: params.autoStartCut,
      autoCut: params.autoCut,
      intervalSeconds: params.intervalSeconds,
      baseFilename: params.baseFilename,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    if (/not implemented|unimplemented/i.test(msg)) {
      return null;
    }
    throw err;
  }

  return pollNativeFbDownloadUntilDone({
    jobId: params.jobId,
    onProgress: params.onProgress,
  });
}

export async function fetchFacebookVideoFile(params: {
  proxyUrl: string;
  directUrl?: string;
  title: string;
  token: string;
  onProgress: (loadedMb: number, pct: number, statusNote?: string) => void;
}): Promise<File> {
  const releaseWakeLock = await acquireScreenWakeLock();
  const stopBgService = await startNativeBackgroundKeepAlive(
    'Mengunduh Video Facebook',
    'Unduhan tetap berjalan saat aplikasi diminimize...',
    0
  );
  const safeBase = params.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48) || 'fb_reels';

  const doFetch = async (
    targetUrl: string,
    withAuthHeaders: boolean,
    rangeHeader?: string
  ): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (withAuthHeaders) {
      headers.Authorization = `Bearer ${params.token}`;
      headers['X-License-Token'] = params.token;
    }
    if (rangeHeader) {
      headers.Range = rangeHeader;
    }
    return fetch(targetUrl, {
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      cache: 'no-store',
    });
  };

  try {
    const CHUNK_BYTES = 1536 * 1024;
    const chunks: BlobPart[] = [];
    let loaded = 0;
    let totalBytes = 0;
    let useDirect = false;
    let supportsRange = true;
    let retries = 0;
    const MAX_RETRIES = 30;

    while (true) {
      const targetUrl = useDirect && params.directUrl ? params.directUrl : params.proxyUrl;
      const withAuth = !useDirect;
      const rangeEnd =
        totalBytes > 0 ? Math.min(totalBytes - 1, loaded + CHUNK_BYTES - 1) : loaded + CHUNK_BYTES - 1;
      const rangeHdr = supportsRange ? `bytes=${loaded}-${rangeEnd}` : undefined;

      try {
        let resp = await doFetch(targetUrl, withAuth, rangeHdr);
        let ct = (resp.headers.get('content-type') || '').toLowerCase();

        if (
          !useDirect &&
          (!resp.ok || ct.includes('application/json') || ct.includes('text/html')) &&
          params.directUrl
        ) {
          try {
            const directResp = await doFetch(params.directUrl, false, rangeHdr);
            const directCt = (directResp.headers.get('content-type') || '').toLowerCase();
            if (
              directResp.ok &&
              !directCt.includes('text/html') &&
              !directCt.includes('application/json')
            ) {
              resp = directResp;
              ct = directCt;
              useDirect = true;
            }
          } catch {
            // keep proxy response
          }
        }

        if (!resp.ok && resp.status !== 206) {
          if (resp.status === 416 && totalBytes > 0 && loaded >= totalBytes) {
            break;
          }
          let errMsg = `Gagal mengunduh video Facebook (HTTP ${resp.status}).`;
          if (ct.includes('application/json')) {
            try {
              const j = (await resp.json()) as { error?: string };
              if (j?.error) errMsg = j.error;
            } catch {
              // ignore
            }
          }
          throw new Error(errMsg);
        }

        if (ct.includes('text/html') || ct.includes('application/json')) {
          throw new Error(
            'Server mengembalikan respons bukan video MP4. Coba ulangi atau gunakan Upload Lokal.'
          );
        }

        if (resp.status === 206) {
          const cr = resp.headers.get('content-range') || '';
          const m = cr.match(/bytes\s+\d+-\d+\/(\d+)/i);
          if (m) {
            totalBytes = Number(m[1]);
          }
          const buf = await resp.arrayBuffer();
          if (buf.byteLength === 0) break;
          chunks.push(buf);
          loaded += buf.byteLength;
          retries = 0;
          const pct = totalBytes > 0 ? Math.min(99, Math.round((loaded / totalBytes) * 100)) : -1;
          params.onProgress(loaded / (1024 * 1024), pct);
          if (totalBytes > 0 && loaded >= totalBytes) {
            break;
          }
          continue;
        }

        supportsRange = false;
        const lenHdr = Number(resp.headers.get('content-length') || 0);
        if (lenHdr > 0 && loaded === 0) {
          totalBytes = lenHdr;
        }
        if (!resp.body) {
          const blob = await resp.blob();
          return new File([blob], `${safeBase}.mp4`, { type: blob.type || 'video/mp4' });
        }

        const reader = resp.body.getReader();
        let streamOffset = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            const prevOffset = streamOffset;
            streamOffset += value.byteLength;
            if (streamOffset <= loaded) {
              continue;
            }
            const slice = prevOffset < loaded ? value.subarray(loaded - prevOffset) : value;
            chunks.push(slice);
            loaded += slice.byteLength;
            const pct = totalBytes > 0 ? Math.min(99, Math.round((loaded / totalBytes) * 100)) : -1;
            params.onProgress(loaded / (1024 * 1024), pct);
          }
        }
        if (totalBytes > 0 && loaded < totalBytes) {
          throw new Error('Stream terputus sebelum unduhan selesai.');
        }
        break;
      } catch (err) {
        retries += 1;
        const isNetworkAbort =
          err instanceof TypeError ||
          (err instanceof Error && err.name === 'AbortError');
        if (retries <= MAX_RETRIES && (loaded > 0 || isNetworkAbort)) {
          const curPct = totalBytes > 0 ? Math.min(99, Math.round((loaded / totalBytes) * 100)) : -1;
          params.onProgress(
            loaded / (1024 * 1024),
            curPct,
            retries >= 3
              ? `Melanjutkan unduhan otomatis (${(loaded / (1024 * 1024)).toFixed(1)} MB tersimpan)...`
              : undefined
          );
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            await new Promise<void>((resolve) => {
              let settled = false;
              const finish = () => {
                if (settled) return;
                settled = true;
                document.removeEventListener('visibilitychange', onVis);
                window.clearTimeout(timer);
                resolve();
              };
              const onVis = () => {
                if (document.visibilityState === 'visible') finish();
              };
              const timer = window.setTimeout(finish, 4000);
              document.addEventListener('visibilitychange', onVis);
            });
          } else {
            await new Promise<void>((r) => window.setTimeout(r, 900));
          }
          supportsRange = true;
          continue;
        }
        throw err;
      }
    }

    const blob = new Blob(chunks, { type: 'video/mp4' });
    if (blob.size === 0) {
      throw new Error('File video yang diunduh kosong. Coba ulangi atau gunakan Upload Lokal.');
    }
    return new File([blob], `${safeBase}.mp4`, { type: 'video/mp4' });
  } finally {
    await stopBgService();
    releaseWakeLock();
  }
}

export async function pollNativeCutJobUntilDone(params: {
  jobId: string;
  createdAt: string;
  sourceTitle: string;
  config: PipelineConfig;
  knownDuration?: number;
  knownWidth?: number;
  knownHeight?: number;
  knownParts?: number;
  onJobUpdate: (job: VideoJob) => void;
}): Promise<VideoJob> {
  const { jobId, createdAt, sourceTitle, config } = params;
  const w = params.knownWidth || 720;
  const h = params.knownHeight || 1280;
  const estParts = params.knownParts || 1;
  const effectiveDur = params.knownDuration || 0;

  let bridgeErrors = 0;
  while (true) {
    await new Promise<void>((r) => window.setTimeout(r, 400));
    let st: NativeCutProgressResponse;
    try {
      st = await MediaSaveCut.getCutProgress({ jobId });
      bridgeErrors = 0;
    } catch (err) {
      bridgeErrors += 1;
      if (bridgeErrors <= 8) {
        continue;
      }
      throw err;
    }
    const mappedSegments = mapNativeCutSegments(st.segments);

    if (st.status === 'error') {
      throw new Error(st.error || 'Pemotongan video di perangkat gagal.');
    }

    if (st.status === 'completed') {
      const finalDur = st.durationSec && st.durationSec > 0 ? st.durationSec : effectiveDur;
      const completedJob: VideoJob = {
        id: jobId,
        createdAt: st.createdAt || createdAt,
        status: 'completed',
        progress: 100,
        stepLabel:
          finalDur > 180 &&
          (config.muteBacksound || config.watermarkEnabled || config.partTitleOverlayEnabled)
            ? `Selesai! ${mappedSegments.length} bagian utuh dipotong cepat (Mode Video Panjang menjaga durasi penuh & kualitas asli).`
            : `Selesai! ${mappedSegments.length} segmen siap disimpan ke Galeri HP.`,
        config,
        metadata: {
          title: st.title || sourceTitle,
          duration: finalDur,
          width: st.width || w,
          height: st.height || h,
          hasAudio: true,
          audioChannels: 2,
          estimatedSegments: mappedSegments.length,
        },
        segments: mappedSegments,
      };
      params.onJobUpdate(completedJob);
      return completedJob;
    }

    const livePct = Math.min(97, Math.max(36, 36 + Math.round((st.progress || 0) * 0.6)));
    params.onJobUpdate({
      id: jobId,
      createdAt: st.createdAt || createdAt,
      status: 'processing',
      progress: livePct,
      stepLabel: st.stepLabel || `Memotong video (${st.progress || 0}%)...`,
      config,
      metadata: {
        title: st.title || sourceTitle,
        duration: st.durationSec || effectiveDur,
        width: st.width || w,
        height: st.height || h,
        hasAudio: true,
        audioChannels: 2,
        estimatedSegments: st.estimatedSegments || estParts,
      },
      segments: mappedSegments,
    });
  }
}

export async function runBrowserLocalVideoJob(params: {
  sourceType: SourceType;
  videoFile: File | null;
  nativeSourceUri?: string;
  nativeSourceSizeBytes?: number;
  nativeCutAlreadyStarted?: boolean;
  watermarkLogoFile: File | null;
  config: PipelineConfig;
  existingJobId?: string;
  sourceTitle?: string;
  audioContext?: AudioContext | null;
  onJobUpdate: (job: VideoJob) => void;
}): Promise<VideoJob> {
  const jobId = params.existingJobId || `local-${Date.now()}`;
  const createdAt = new Date().toISOString();

  const makeBaseJob = (patch: Partial<VideoJob>): VideoJob => ({
    id: jobId,
    createdAt,
    status: 'analyzing',
    progress: 5,
    stepLabel: 'Menyiapkan video di perangkat...',
    config: params.config,
    segments: [],
    ...patch,
  });

  let inputFile = params.videoFile;
  let sourceTitle =
    params.sourceTitle?.trim() ||
    inputFile?.name.replace(/\.[^.]+$/, '') ||
    'Video ReelsCutter';

  const baseSafeFilename =
    sourceTitle.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) ||
    'ReelsCutter_Video';
  const intervalSecondsForCut = params.config.autoCut
    ? Math.max(5, params.config.cutIntervalSeconds || 900)
    : 9999999;

  // Seamless native background handoff when Facebook download auto-chained into native cut
  if (params.nativeCutAlreadyStarted && isCapacitorNative()) {
    try {
      return await pollNativeCutJobUntilDone({
        jobId,
        createdAt,
        sourceTitle,
        config: params.config,
        onJobUpdate: params.onJobUpdate,
      });
    } finally {
      await MediaSaveCut.cleanupDownloadJob({ jobId }).catch(() => undefined);
    }
  }

  // Zero-copy native cut path for native Android downloaded Facebook files
  if (params.nativeSourceUri && isCapacitorNative()) {
    const probe = await MediaSaveCut.probeVideo({ uri: params.nativeSourceUri });
    const effectiveDur =
      probe?.durationSec && Number.isFinite(probe.durationSec) && probe.durationSec > 0
        ? probe.durationSec
        : 0;
    if (effectiveDur <= 0) {
      throw new Error('Gagal membaca durasi asli video di perangkat.');
    }
    const w = probe?.width || 720;
    const h = probe?.height || 1280;
    const estParts = params.config.autoCut
      ? Math.max(1, Math.ceil(effectiveDur / intervalSecondsForCut))
      : 1;

    params.onJobUpdate(
      makeBaseJob({
        status: 'processing',
        progress: 36,
        stepLabel: `Memotong cepat ${estParts} bagian di latar belakang...`,
        metadata: {
          title: sourceTitle,
          duration: effectiveDur,
          width: w,
          height: h,
          hasAudio: true,
          audioChannels: 2,
          estimatedSegments: estParts,
        },
      })
    );

    await MediaSaveCut.startCutJob({
      jobId,
      uri: params.nativeSourceUri,
      intervalSeconds: intervalSecondsForCut,
      autoCut: params.config.autoCut,
      baseFilename: baseSafeFilename,
      title: sourceTitle,
      createdAt,
    });

    try {
      return await pollNativeCutJobUntilDone({
        jobId,
        createdAt,
        sourceTitle,
        config: params.config,
        knownDuration: effectiveDur,
        knownWidth: w,
        knownHeight: h,
        knownParts: estParts,
        onJobUpdate: params.onJobUpdate,
      });
    } finally {
      if (params.sourceType === 'facebook') {
        await MediaSaveCut.cleanupDownloadJob({ jobId }).catch(() => undefined);
      }
    }
  }

  if (params.sourceType === 'demo') {
    const stopDemoBg = await startNativeBackgroundKeepAlive(
      'Simulasi Video ReelsCutter',
      'Menghasilkan video simulasi demo...',
      10
    );
    try {
      params.onJobUpdate(
        makeBaseJob({
          status: 'downloading',
          progress: 8,
          stepLabel: 'Menyiapkan simulasi video & audio di perangkat...',
        })
      );
      const demo = await createDemoBlob((pct, stepLabel) => {
        params.onJobUpdate(
          makeBaseJob({
            status: 'downloading',
            progress: pct,
            stepLabel,
          })
        );
      });
      inputFile = demo.file;
      sourceTitle = demo.title;
    } finally {
      await stopDemoBg();
    }
  }

  if (!inputFile) {
    throw new Error('Pilih file video MP4/MOV/WebM terlebih dahulu.');
  }

  params.onJobUpdate(
    makeBaseJob({
      status: 'analyzing',
      progress: 14,
      stepLabel: 'Menganalisis resolusi, durasi & trek audio video...',
    })
  );

  const mp4Duration = await parseMp4DurationSeconds(inputFile);

  const tryNativeAndroidFastCut = async (knownDuration?: number): Promise<VideoJob | null> => {
    if (!isCapacitorNative() || !Capacitor.isPluginAvailable('Filesystem')) {
      return null;
    }
    const extMatch = inputFile.name.toLowerCase().match(/\.(mp4|mov|m4v|webm|mkv)$/);
    const inputExt = extMatch ? `.${extMatch[1]}` : '.mp4';
    const tempCachePath = `rc_cut_input_${jobId}${inputExt}`;
    let staged = false;
    const stopStagingBg = await startNativeBackgroundKeepAlive(
      'Menyiapkan Video ReelsCutter',
      'Menyalin file video ke pemrosesan latar belakang...',
      18
    );

    try {
      params.onJobUpdate(
        makeBaseJob({
          status: 'analyzing',
          progress: 16,
          stepLabel: 'Menyiapkan video untuk pemotongan cepat perangkat...',
        })
      );

      const stagedUri = await stageInputBlobToNativeCache(
        inputFile,
        tempCachePath,
        (pct, writtenMb, totalMb) => {
          params.onJobUpdate(
            makeBaseJob({
              status: 'analyzing',
              progress: Math.min(34, 16 + Math.round(pct * 0.18)),
              stepLabel: `Menyiapkan file video (${pct}% · ${writtenMb.toFixed(1)}/${totalMb.toFixed(1)} MB)...`,
            })
          );
        }
      );
      staged = true;

      const probe = await MediaSaveCut.probeVideo({ uri: stagedUri });
      const effectiveDur =
        probe?.durationSec && Number.isFinite(probe.durationSec) && probe.durationSec > 0
          ? probe.durationSec
          : knownDuration && knownDuration > 0
            ? knownDuration
            : mp4Duration && mp4Duration > 0
              ? mp4Duration
              : 0;

      if (effectiveDur <= 0) {
        throw new Error('Gagal membaca durasi asli video di perangkat.');
      }

      const w = probe?.width || 720;
      const h = probe?.height || 1280;
      const estParts = params.config.autoCut
        ? Math.max(1, Math.ceil(effectiveDur / intervalSecondsForCut))
        : 1;

      params.onJobUpdate(
        makeBaseJob({
          status: 'processing',
          progress: 36,
          stepLabel: `Memotong cepat ${estParts} bagian (durasi asli ${Math.round(effectiveDur / 60)} menit)...`,
          metadata: {
            title: sourceTitle,
            duration: effectiveDur,
            width: w,
            height: h,
            hasAudio: true,
            audioChannels: 2,
            estimatedSegments: estParts,
          },
        })
      );

      await MediaSaveCut.startCutJob({
        jobId,
        uri: stagedUri,
        intervalSeconds: intervalSecondsForCut,
        autoCut: params.config.autoCut,
        baseFilename: baseSafeFilename,
        title: sourceTitle,
        createdAt,
      });

      return await pollNativeCutJobUntilDone({
        jobId,
        createdAt,
        sourceTitle,
        config: params.config,
        knownDuration: effectiveDur,
        knownWidth: w,
        knownHeight: h,
        knownParts: estParts,
        onJobUpdate: params.onJobUpdate,
      });
    } catch (nativeErr) {
      const msg = nativeErr instanceof Error ? nativeErr.message : String(nativeErr || '');
      if (/UNSUPPORTED_MUXER_CODEC/i.test(msg)) {
        const isLongOrLarge =
          (knownDuration !== undefined && knownDuration > 180) ||
          (mp4Duration !== null && mp4Duration > 180) ||
          inputFile.size > 45 * 1024 * 1024;
        if (isLongOrLarge) {
          throw new Error(
            'Format codec audio/video panjang ini belum didukung pemotong cepat HP tanpa server FFmpeg (hindari perekaman ulang berjam-jam). Konversi ke MP4 H.264+AAC atau hubungkan URL Server Video FFmpeg.'
          );
        }
        return null;
      }
      if (/not implemented|unimplemented/i.test(msg)) {
        return null;
      }
      throw nativeErr;
    } finally {
      await stopStagingBg();
      if (staged) {
        await Filesystem.deleteFile({
          path: tempCachePath,
          directory: Directory.Cache,
        }).catch(() => undefined);
      }
    }
  };

  const hasAnyReencodeFilter = Boolean(
    params.config.muteBacksound ||
      params.config.watermarkEnabled ||
      params.config.partTitleOverlayEnabled
  );
  const browserMimeChoice = pickSupportedVideoMime();
  if (
    isCapacitorNative() &&
    params.sourceType !== 'demo' &&
    ((mp4Duration !== null && mp4Duration > 180) ||
      inputFile.size > 45 * 1024 * 1024 ||
      !hasAnyReencodeFilter ||
      browserMimeChoice.ext !== 'mp4')
  ) {
    const fastResult = await tryNativeAndroidFastCut(mp4Duration || undefined);
    if (fastResult) {
      return fastResult;
    }
  }

  const videoUrl = URL.createObjectURL(inputFile);
  const logoImg =
    params.config.watermarkEnabled && params.watermarkLogoFile
      ? await loadImage(params.watermarkLogoFile)
      : null;

  const AudioCtxCtor =
    typeof AudioContext !== 'undefined'
      ? AudioContext
      : (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  let sharedAudioCtx: AudioContext | null = params.audioContext || null;
  const releaseWakeLock = await acquireScreenWakeLock();
  const stopWebBgService = await startNativeBackgroundKeepAlive(
    'Memproses Video ReelsCutter',
    'Merender audio, watermark & pemotongan video...',
    20
  );

  try {
    const video = document.createElement('video');
    video.src = videoUrl;
    video.playsInline = true;
    video.preload = 'metadata';
    video.muted = false;
    video.volume = 1;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const startAnalyzeAt = Date.now();
      const cleanup = () => {
        window.clearTimeout(readyFallback);
        window.clearInterval(analyzeTicker);
      };
      const done = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const analyzeTicker = window.setInterval(() => {
        if (settled) return;
        const waitedSec = Math.round((Date.now() - startAnalyzeAt) / 1000);
        params.onJobUpdate(
          makeBaseJob({
            status: 'analyzing',
            progress: Math.min(18, 14 + Math.floor(waitedSec / 5)),
            stepLabel: `Membaca metadata & durasi video... (${waitedSec}d)`,
          })
        );
      }, 1000);
      const readyFallback = window.setTimeout(done, 45000);
      video.onloadedmetadata = () => {
        if (
          video.duration === Infinity ||
          (Number.isFinite(video.duration) && video.duration > 0 && video.videoWidth > 0)
        ) {
          done();
        }
      };
      video.onloadeddata = done;
      video.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('File video tidak dapat dibaca oleh perangkat.'));
      };
    });

    if (video.duration === Infinity) {
      await new Promise<void>((resolve) => {
        let doneInf = false;
        const finishInf = () => {
          if (doneInf) return;
          doneInf = true;
          video.removeEventListener('timeupdate', finishInf);
          video.removeEventListener('seeked', finishInf);
          window.clearTimeout(infTimer);
          resolve();
        };
        const infTimer = window.setTimeout(finishInf, 5000);
        video.addEventListener('timeupdate', finishInf);
        video.addEventListener('seeked', finishInf);
        try {
          video.currentTime = 1e10;
        } catch {
          finishInf();
        }
      });
      try {
        video.currentTime = 0;
      } catch {
        // ignore reset seek
      }
    }

    const domDuration =
      Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const totalDuration =
      domDuration > 0
        ? domDuration
        : mp4Duration && mp4Duration > 0
          ? mp4Duration
          : params.sourceType === 'demo'
            ? 36
            : 0;

    if (totalDuration <= 0) {
      throw new Error(
        'Gagal membaca durasi asli video. Pastikan file MP4/MOV/WebM tidak rusak atau gunakan versi terbaru APK.'
      );
    }

    if (isCapacitorNative() && params.sourceType !== 'demo' && totalDuration > 180) {
      const fastResult = await tryNativeAndroidFastCut(totalDuration);
      if (fastResult) {
        return fastResult;
      }
    }

    const width = video.videoWidth || 720;
    const height = video.videoHeight || 1280;
    const interval = params.config.autoCut
      ? Math.max(5, params.config.cutIntervalSeconds || 900)
      : totalDuration;
    const totalParts = Math.max(1, Math.ceil(totalDuration / interval));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    const { mimeType: preferredMime } = pickSupportedVideoMime();

    let sharedAudioDest: MediaStreamAudioDestinationNode | null = null;
    let fallbackVideoCaptureStream = false;
    try {
      if (!sharedAudioCtx && AudioCtxCtor) {
        sharedAudioCtx = new AudioCtxCtor();
      }
      if (sharedAudioCtx) {
        await sharedAudioCtx.resume().catch(() => undefined);
        const srcNode = sharedAudioCtx.createMediaElementSource(video);
        sharedAudioDest = sharedAudioCtx.createMediaStreamDestination();

        if (params.config.muteBacksound) {
          const isStrict = params.config.vocalMode === 'strict';
          const highpass = sharedAudioCtx.createBiquadFilter();
          highpass.type = 'highpass';
          highpass.frequency.value = isStrict ? 220 : 140;
          highpass.Q.value = 0.7;

          const lowpass = sharedAudioCtx.createBiquadFilter();
          lowpass.type = 'lowpass';
          lowpass.frequency.value = isStrict ? 3500 : 4400;
          lowpass.Q.value = 0.7;

          const presence = sharedAudioCtx.createBiquadFilter();
          presence.type = 'peaking';
          presence.frequency.value = 1600;
          presence.Q.value = 0.9;
          presence.gain.value = isStrict ? 5 : 3.5;

          const compressor = sharedAudioCtx.createDynamicsCompressor();
          compressor.threshold.value = -22;
          compressor.ratio.value = 4;
          compressor.attack.value = 0.005;
          compressor.release.value = 0.12;

          const vocalGain = sharedAudioCtx.createGain();
          vocalGain.gain.value = 1.35;

          if (isStrict) {
            const monoMix = sharedAudioCtx.createGain();
            monoMix.channelCount = 1;
            monoMix.channelCountMode = 'explicit';
            srcNode
              .connect(monoMix)
              .connect(highpass)
              .connect(lowpass)
              .connect(presence)
              .connect(compressor)
              .connect(vocalGain)
              .connect(sharedAudioDest);
          } else {
            srcNode
              .connect(highpass)
              .connect(lowpass)
              .connect(presence)
              .connect(compressor)
              .connect(vocalGain)
              .connect(sharedAudioDest);
          }
        } else {
          const passthrough = sharedAudioCtx.createGain();
          passthrough.gain.value = 1.0;
          srcNode.connect(passthrough).connect(sharedAudioDest);
        }
      }
    } catch {
      sharedAudioDest = null;
      const capFn = (video as unknown as { captureStream?: () => MediaStream }).captureStream;
      if (typeof capFn === 'function') {
        fallbackVideoCaptureStream = true;
      }
    }

    const segments: VideoSegment[] = [];

    for (let i = 0; i < totalParts; i++) {
      const partNumber = i + 1;
      const startTime = i * interval;
      const endTime = Math.min(totalDuration, (i + 1) * interval);
      const segDur = Math.max(1, endTime - startTime);

      params.onJobUpdate(
        makeBaseJob({
          status: 'processing',
          progress: Math.min(95, Math.round(15 + (i / totalParts) * 80)),
          stepLabel: `Memproses Part ${partNumber} dari ${totalParts} di perangkat...`,
          metadata: {
            title: sourceTitle,
            duration: totalDuration,
            width,
            height,
            hasAudio: true,
            audioChannels: 2,
            estimatedSegments: totalParts,
          },
          segments: [...segments],
        })
      );

      if (Math.abs(video.currentTime - startTime) > 0.05 || video.readyState < 2) {
        await new Promise<void>((resolve) => {
          let settled = false;
          const finishSeek = () => {
            if (settled) return;
            settled = true;
            video.removeEventListener('seeked', onSeeked);
            video.removeEventListener('canplay', onCanPlay);
            window.clearTimeout(fallbackTimer);
            resolve();
          };
          const onCanPlay = () => {
            if (Math.abs(video.currentTime - startTime) < 2) {
              finishSeek();
            }
          };
          const onSeeked = () => {
            if (video.readyState >= 2) {
              finishSeek();
            }
          };
          const fallbackTimer = window.setTimeout(finishSeek, 20000);
          video.addEventListener('seeked', onSeeked);
          video.addEventListener('canplay', onCanPlay);
          if (Math.abs(video.currentTime - startTime) > 0.05) {
            video.currentTime = startTime;
          } else if (video.readyState >= 2) {
            finishSeek();
          }
        });
      }

      ctx.drawImage(video, 0, 0, width, height);
      drawOverlay(ctx, width, height, partNumber, totalParts, params.config, logoImg);

      const canvasStream = canvas.captureStream(24);

      if (sharedAudioDest) {
        if (sharedAudioCtx?.state === 'suspended') {
          await sharedAudioCtx.resume().catch(() => undefined);
        }
        sharedAudioDest.stream.getAudioTracks().forEach((t) => canvasStream.addTrack(t));
      } else if (fallbackVideoCaptureStream) {
        try {
          const capFn = (video as unknown as { captureStream?: () => MediaStream }).captureStream;
          const vidStream = capFn!.call(video);
          vidStream.getAudioTracks().forEach((t) => canvasStream.addTrack(t));
        } catch {
          // ignore
        }
      }

      const { recorder, mimeType: activeMimeType, ext: activeExt } = createMediaRecorderSafe(
        canvasStream,
        preferredMime
      );
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.start(250);
      video.muted = false;
      try {
        await video.play();
      } catch {
        video.muted = true;
        await video.play().catch(() => undefined);
      }

      const partBasePct = 15 + (i / totalParts) * 80;
      const partSpanPct = 80 / totalParts;
      let lastUiEmitAt = 0;
      const emitRenderProgress = () => {
        const now = Date.now();
        if (now - lastUiEmitAt < 350) return;
        lastUiEmitAt = now;
        const partElapsed = Math.max(0, Math.min(segDur, video.currentTime - startTime));
        const partRatio = Math.min(1, partElapsed / Math.max(0.25, segDur));
        const livePct = Math.min(96, Math.round(partBasePct + partRatio * partSpanPct));
        const label = `Memproses Part ${partNumber}/${totalParts} (${Math.round(partElapsed)}d / ${Math.round(segDur)}d)...`;
        if (isCapacitorNative()) {
          void MediaSaveCut.updateBackgroundKeepAlive({
            title: 'Memproses Video ReelsCutter',
            text: label,
            progress: livePct,
          }).catch(() => undefined);
        }
        params.onJobUpdate(
          makeBaseJob({
            status: 'processing',
            progress: livePct,
            stepLabel: label,
            metadata: {
              title: sourceTitle,
              duration: totalDuration,
              width,
              height,
              hasAudio: true,
              audioChannels: 2,
              estimatedSegments: totalParts,
            },
            segments: [...segments],
          })
        );
      };

      const playStartedAt = Date.now();
      await new Promise<void>((resolve) => {
        let rafId = 0;
        let finished = false;
        let lastFrameAt = Date.now();
        const shouldFinishSegment = () => {
          const wallElapsed = Date.now() - playStartedAt;
          if (segDur > 1 && wallElapsed < 350) return false;
          if (video.ended && (i === totalParts - 1 || video.currentTime >= endTime - 1.5)) {
            return true;
          }
          return video.currentTime >= startTime - 0.5 && video.currentTime >= endTime - 0.05;
        };
        const finishSegment = () => {
          if (finished) return;
          finished = true;
          video.pause();
          video.removeEventListener('ended', onEnded);
          document.removeEventListener('visibilitychange', handleBgResume);
          cancelAnimationFrame(rafId);
          window.clearInterval(guardTimer);
          resolve();
        };
        const onEnded = () => {
          if (i === totalParts - 1 || video.currentTime >= endTime - 1.5) {
            finishSegment();
          }
        };
        // Keep processing continuously in background; if browser OS forced pause, immediately auto-resume!
        const handleBgResume = () => {
          if (finished) return;
          if (sharedAudioCtx?.state === 'suspended') {
            void sharedAudioCtx.resume().catch(() => undefined);
          }
          if (recorder.state === 'paused') {
            try {
              recorder.resume();
            } catch {
              // ignore
            }
          }
          if (video.paused && !video.ended && video.currentTime < endTime - 0.1) {
            void video.play().catch(() => undefined);
          }
        };
        document.addEventListener('visibilitychange', handleBgResume);
        video.addEventListener('ended', onEnded);
        // Interval keeps rendering continuously even when screen/tab is minimized
        const guardTimer = window.setInterval(() => {
          if (finished) return;
          if (video.paused && !video.ended && video.currentTime < endTime - 0.15) {
            void video.play().catch(() => undefined);
          }
          if (Date.now() - lastFrameAt > 36) {
            ctx.drawImage(video, 0, 0, width, height);
            drawOverlay(ctx, width, height, partNumber, totalParts, params.config, logoImg);
            lastFrameAt = Date.now();
          }
          emitRenderProgress();
          if (shouldFinishSegment()) {
            finishSegment();
          }
        }, 42);
        const pump = () => {
          if (finished) return;
          ctx.drawImage(video, 0, 0, width, height);
          drawOverlay(ctx, width, height, partNumber, totalParts, params.config, logoImg);
          lastFrameAt = Date.now();
          emitRenderProgress();
          if (shouldFinishSegment()) {
            finishSegment();
            return;
          }
          rafId = requestAnimationFrame(pump);
        };
        rafId = requestAnimationFrame(pump);
      });

      if (recorder.state === 'recording' || recorder.state === 'paused') {
        await new Promise<void>((resolve) => {
          recorder.onstop = () => resolve();
          recorder.stop();
        });
      }

      canvasStream.getVideoTracks().forEach((t) => t.stop());

      const blob = new Blob(chunks, { type: activeMimeType });
      const filename = `${sourceTitle.replace(/[^a-zA-Z0-9_-]+/g, '_')}_Part_${String(partNumber).padStart(2, '0')}.${activeExt}`;

      let nativeUri: string | undefined;
      let finalSizeBytes = blob.size;
      let streamUrl = '';
      let downloadUrl = '';

      if (
        isCapacitorNative() &&
        activeExt === 'mp4' &&
        blob.size > 0 &&
        Capacitor.isPluginAvailable('Filesystem')
      ) {
        const tmpNormName = `rc_norm_in_${jobId}_p${partNumber}.mp4`;
        try {
          const rawStageUri = await stageInputBlobToNativeCache(
            blob,
            tmpNormName,
            () => undefined
          );
          const norm = await MediaSaveCut.normalizeMp4({
            uri: rawStageUri,
            filename,
            jobId,
          });
          await Filesystem.deleteFile({
            path: tmpNormName,
            directory: Directory.Cache,
          }).catch(() => undefined);
          if (norm?.uri) {
            nativeUri = norm.uri;
            finalSizeBytes = norm.sizeBytes || blob.size;
            streamUrl = Capacitor.convertFileSrc(norm.uri);
            downloadUrl = norm.uri;
          }
        } catch {
          await Filesystem.deleteFile({
            path: tmpNormName,
            directory: Directory.Cache,
          }).catch(() => undefined);
        }
      }

      if (!streamUrl) {
        const segUrl = URL.createObjectURL(blob);
        streamUrl = segUrl;
        downloadUrl = segUrl;
      }

      segments.push({
        index: partNumber,
        filename,
        startTime,
        endTime,
        duration: segDur,
        sizeBytes: finalSizeBytes,
        streamUrl,
        downloadUrl,
        ...(nativeUri ? { nativeUri } : {}),
      });
    }

    const completed: VideoJob = {
      id: jobId,
      createdAt,
      status: 'completed',
      progress: 100,
      stepLabel: `Selesai! ${segments.length} segmen siap diunduh.`,
      config: params.config,
      metadata: {
        title: sourceTitle,
        duration: totalDuration,
        width,
        height,
        hasAudio: true,
        audioChannels: 2,
        estimatedSegments: totalParts,
      },
      segments,
    };
    params.onJobUpdate(completed);
    return completed;
  } finally {
    await stopWebBgService();
    releaseWakeLock();
    if (sharedAudioCtx) {
      await sharedAudioCtx.close().catch(() => undefined);
    }
    URL.revokeObjectURL(videoUrl);
  }
}

export async function nativeJsonRequest(
  url: string,
  init?: RequestInit
): Promise<Response> {
  if (!isCapacitorNative() || typeof MediaSaveCut.httpJsonRequest !== 'function') {
    throw new Error('Native HTTP bridge unavailable.');
  }
  const hdrs = new Headers(init?.headers);
  const rawAuth = hdrs.get('Authorization') || hdrs.get('authorization') || '';
  const bearer = rawAuth.replace(/^Bearer\s+/i, '').trim();
  const licenseHeader = hdrs.get('X-License-Token') || hdrs.get('x-license-token') || '';
  const adminHeader = hdrs.get('X-Admin-Token') || hdrs.get('x-admin-token') || '';
  const method = (init?.method || 'GET').toUpperCase();
  const body = typeof init?.body === 'string' ? init.body : '';

  const res = await MediaSaveCut.httpJsonRequest({
    url,
    method,
    body,
    ...(bearer ? { bearer } : {}),
    ...(licenseHeader ? { licenseToken: licenseHeader } : {}),
    ...(adminHeader ? { adminToken: adminHeader } : {}),
  });

  const rawStatus = Number(res?.status || 200);
  const validStatus = rawStatus >= 200 && rawStatus <= 599 ? rawStatus : 502;
  const noBody = validStatus === 204 || validStatus === 304;
  return new Response(noBody ? null : (res?.body ?? ''), {
    status: validStatus,
    headers: {
      'Content-Type': res?.contentType || 'application/json',
    },
  });
}

export async function resilientJsonFetch(
  url: string,
  init?: RequestInit,
  maxAttempts = 4
): Promise<Response> {
  let lastErr: unknown;
  const attempts = Math.max(1, maxAttempts);
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fetch(url, init);
    } catch (err) {
      lastErr = err;
      if (isCapacitorNative() && typeof MediaSaveCut.httpJsonRequest === 'function') {
        try {
          return await nativeJsonRequest(url, init);
        } catch (nativeErr) {
          lastErr = nativeErr;
        }
      }
      if (attempt + 1 < attempts) {
        await new Promise<void>((r) =>
          window.setTimeout(r, Math.min(3000, 700 * (attempt + 1)))
        );
      }
    }
  }
  throw lastErr;
}

