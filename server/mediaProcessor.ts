import { spawn } from 'child_process';
import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { PipelineConfig, VideoJob, VideoMetadata, VideoSegment, WatermarkPosition } from '../src/types';

export const STORAGE_ROOT = path.resolve(process.cwd(), '.tmp_media_jobs');
const FONT_PATH = '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf';

if (!fs.existsSync(STORAGE_ROOT)) {
  fs.mkdirSync(STORAGE_ROOT, { recursive: true });
}

const ALLOWED_HOST_SUFFIXES = [
  'facebook.com',
  'fb.watch',
  'fb.com',
  'fbcdn.net',
  'fbsbx.com',
];

function isPrivateOrLoopbackIp(ip: string): boolean {
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) {
    return true;
  }
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  const parts = normalized.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) {
    return false;
  }
  const [a, b] = parts;
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export async function validateSafeFacebookOrCdnUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Format URL tidak valid. Pastikan Anda menempelkan link Facebook Reels/Video lengkap.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Protokol URL harus http atau https.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname === 'localhost' || net.isIP(hostname) !== 0) {
    throw new Error('Host URL tidak diizinkan. Gunakan tautan resmi Facebook.');
  }

  const isAllowed = ALLOWED_HOST_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`)
  );
  if (!isAllowed) {
    throw new Error('Hanya tautan resmi Facebook (facebook.com, fb.watch, fbcdn.net) yang didukung.');
  }

  try {
    const resolved = await dns.lookup(hostname, { all: true });
    if (!resolved.length || resolved.some((entry) => isPrivateOrLoopbackIp(entry.address))) {
      throw new Error('Tujuan jaringan tidak valid atau terblokir demi keamanan.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('terblokir')) {
      throw err;
    }
    throw new Error('Domain Facebook tidak dapat dijangkau dari server saat ini.');
  }

  return parsed;
}

export function resolveSafeJobPath(jobId: string, ...subPaths: string[]): string {
  if (!/^[a-zA-Z0-9-]+$/.test(jobId)) {
    throw new Error('ID pekerjaan tidak valid.');
  }
  const jobDir = path.resolve(STORAGE_ROOT, jobId);
  if (!jobDir.startsWith(STORAGE_ROOT + path.sep)) {
    throw new Error('Akses direktori ditolak.');
  }
  const target = path.resolve(jobDir, ...subPaths);
  if (target !== jobDir && !target.startsWith(jobDir + path.sep)) {
    throw new Error('Akses path file ditolak.');
  }
  return target;
}

async function safeFetchWithRedirects(
  initialUrl: URL,
  maxRedirects = 6,
  timeoutMs = 25000
): Promise<{ response: Response; finalUrl: URL }> {
  let currentUrl = initialUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    await validateSafeFacebookOrCdnUrl(currentUrl.toString());
    const response = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,video/mp4,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
        'Sec-Fetch-User': '?1',
        'Upgrade-Insecure-Requests': '1',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error('Redirect dari Facebook tidak memiliki tujuan.');
      }
      currentUrl = new URL(location, currentUrl);
      continue;
    }

    return { response, finalUrl: currentUrl };
  }
  throw new Error('Terlalu banyak pengalihan URL dari Facebook.');
}

function unescapeFbString(raw: string): string {
  return raw
    .replace(/\\u0025/g, '%')
    .replace(/\\u0026/g, '&')
    .replace(/\\u003C/g, '<')
    .replace(/\\u003E/g, '>')
    .replace(/\\u002F/g, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"');
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)));
}

function extractMediaUrlFromHtml(htmlContent: string): string | null {
  const patterns = [
    /"browser_native_hd_url"\s*:\s*"([^"]+)"/,
    /"playable_url_quality_hd"\s*:\s*"([^"]+)"/,
    /"hd_src_no_ratelimit"\s*:\s*"([^"]+)"/,
    /"hd_src"\s*:\s*"([^"]+)"/,
    /"browser_native_sd_url"\s*:\s*"([^"]+)"/,
    /"playable_url"\s*:\s*"([^"]+)"/,
    /"sd_src_no_ratelimit"\s*:\s*"([^"]+)"/,
    /"sd_src"\s*:\s*"([^"]+)"/,
    /<meta\s+property="og:video(?::url)?"\s+content="([^"]+)"/i,
    /<meta\s+content="([^"]+)"\s+property="og:video(?::url)?"/i,
    /<BaseURL>([^<]+\.mp4[^<]*)<\/BaseURL>/i,
  ];

  for (const pattern of patterns) {
    const match = htmlContent.match(pattern);
    if (match && match[1]) {
      const candidate = decodeHtmlEntities(unescapeFbString(match[1]));
      if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
        return candidate;
      }
    }
  }
  return null;
}

export async function extractFacebookVideoInfo(rawUrl: string): Promise<{
  title: string;
  videoUrl: string;
  thumbnailUrl?: string;
}> {
  const safeUrl = await validateSafeFacebookOrCdnUrl(rawUrl);

  const candidatesToFetch: URL[] = [safeUrl];
  const pluginUrl = new URL('https://www.facebook.com/plugins/video.php');
  pluginUrl.searchParams.set('href', safeUrl.toString());
  candidatesToFetch.push(pluginUrl);

  if (safeUrl.hostname !== 'm.facebook.com') {
    const mUrl = new URL(safeUrl.toString());
    mUrl.hostname = 'm.facebook.com';
    candidatesToFetch.push(mUrl);
  }
  if (safeUrl.hostname !== 'mbasic.facebook.com') {
    const mbasicUrl = new URL(safeUrl.toString());
    mbasicUrl.hostname = 'mbasic.facebook.com';
    candidatesToFetch.push(mbasicUrl);
  }

  let bestHtml = '';
  let extractedMediaUrl: string | null = null;
  let canonicalUrl = safeUrl;

  for (let idx = 0; idx < candidatesToFetch.length; idx++) {
    const targetUrl = candidatesToFetch[idx];
    try {
      const { response: resp, finalUrl } = await safeFetchWithRedirects(targetUrl);
      if (idx === 0 && finalUrl.toString() !== safeUrl.toString()) {
        canonicalUrl = finalUrl;
        const canonicalPlugin = new URL('https://www.facebook.com/plugins/video.php');
        canonicalPlugin.searchParams.set('href', canonicalUrl.toString());
        candidatesToFetch.splice(1, 0, canonicalPlugin);
      }
      if (resp.ok) {
        const text = await resp.text();
        if (text && text.length > 400) {
          if (!bestHtml) bestHtml = text;
          const foundUrl = extractMediaUrlFromHtml(text);
          if (foundUrl) {
            bestHtml = text;
            extractedMediaUrl = foundUrl;
            break;
          }
        }
      }
    } catch {
      // Try next candidate
    }
  }

  if (!bestHtml) {
    throw new Error(
      'Gagal mengambil halaman Facebook. Pastikan video bersifat publik atau gunakan tab Upload Lokal.'
    );
  }

  if (!extractedMediaUrl) {
    throw new Error(
      'Stream video tidak ditemukan pada tautan tersebut (kemungkinan video privat, butuh login Facebook, atau pembatasan regional). Anda dapat mengunduh file MP4 secara manual lalu memprosesnya melalui tab "Upload Lokal".'
    );
  }

  // Validate extracted CDN URL against SSRF rules as well
  await validateSafeFacebookOrCdnUrl(extractedMediaUrl);

  let title = 'Facebook Reels Video';
  const ogTitleMatch =
    bestHtml.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i) ||
    bestHtml.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (ogTitleMatch && ogTitleMatch[1]) {
    const cleaned = decodeHtmlEntities(ogTitleMatch[1]).replace(/\s*\|\s*Facebook\s*$/i, '').trim();
    if (
      cleaned &&
      cleaned.toLowerCase() !== 'facebook' &&
      !cleaned.toLowerCase().includes('log in')
    ) {
      title = cleaned.slice(0, 120);
    }
  }

  let thumbnailUrl: string | undefined;
  const ogImageMatch = bestHtml.match(/<meta\s+property="og:image"\s+content="([^"]+)"/i);
  if (ogImageMatch && ogImageMatch[1]) {
    thumbnailUrl = decodeHtmlEntities(ogImageMatch[1]);
  }

  return { title, videoUrl: extractedMediaUrl, thumbnailUrl };
}

export async function downloadMediaStream(
  mediaUrl: string,
  destPath: string,
  onProgress: (pct: number, downloadedMb: number) => void
): Promise<void> {
  const safeUrl = await validateSafeFacebookOrCdnUrl(mediaUrl);
  const { response } = await safeFetchWithRedirects(safeUrl, 5, 600000);
  if (!response.ok || !response.body) {
    throw new Error(`Gagal mengunduh file video dari server Facebook (HTTP ${response.status}).`);
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    throw new Error(
      'Server Facebook mengembalikan halaman HTML, bukan file video. Gunakan tautan publik atau Upload File Lokal.'
    );
  }

  const contentLength = Number(response.headers.get('content-length') || 0);
  const writer = fs.createWriteStream(destPath);
  const reader = response.body.getReader();

  let downloaded = 0;
  let lastReportAt = 0;
  const MAX_BYTES = 2500 * 1024 * 1024; // 2.5GB safety cap for 3+ hour videos

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        downloaded += value.byteLength;
        if (downloaded > MAX_BYTES) {
          throw new Error('Ukuran video melebihi batas maksimal 2.5 GB.');
        }
        writer.write(Buffer.from(value));
        const now = Date.now();
        if (now - lastReportAt > 400) {
          lastReportAt = now;
          const mb = downloaded / (1024 * 1024);
          const pct = contentLength > 0 ? Math.min(99, Math.round((downloaded / contentLength) * 100)) : -1;
          onProgress(pct, mb);
        }
      }
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      writer.end(() => resolve());
      writer.on('error', reject);
    });
  }
}

function runProcess(
  command: string,
  args: string[],
  onStderr?: (chunk: string) => void
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: false });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (data: Buffer) => {
      stdout += data.toString();
    });

    child.stderr.on('data', (data: Buffer) => {
      const text = data.toString();
      stderr += text;
      if (onStderr) onStderr(text);
    });

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`${command} keluar dengan kode ${code}: ${stderr.slice(-400)}`));
      }
    });
  });
}

export async function probeMedia(
  filePath: string,
  title: string,
  cutIntervalSeconds: number,
  autoCut: boolean,
  thumbnailUrl?: string
): Promise<VideoMetadata> {
  const { stdout } = await runProcess('ffprobe', [
    '-v',
    'quiet',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string; tags?: Record<string, string> };
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
      channels?: number;
      duration?: string;
      tags?: Record<string, string>;
    }>;
  };

  const parseTagDuration = (tags?: Record<string, string>): number => {
    if (!tags) return 0;
    const raw = tags.DURATION || tags.duration || '';
    const m = raw.match(/^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/);
    if (!m) return 0;
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  };

  const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
  const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
  const rawDur =
    Number(parsed.format?.duration || 0) ||
    Number(videoStream?.duration || 0) ||
    Number(audioStream?.duration || 0) ||
    parseTagDuration(videoStream?.tags) ||
    parseTagDuration(parsed.format?.tags);
  if (!Number.isFinite(rawDur) || rawDur <= 0) {
    throw new Error('Gagal membaca durasi asli video. Pastikan file video lengkap dan tidak rusak.');
  }
  const duration = rawDur;
  const width = videoStream?.width || 720;
  const height = videoStream?.height || 1280;
  const hasAudio = Boolean(audioStream);
  const audioChannels = audioStream?.channels || 2;
  const estimatedSegments = autoCut ? Math.max(1, Math.ceil(duration / cutIntervalSeconds)) : 1;

  return {
    title,
    duration,
    width,
    height,
    hasAudio,
    audioChannels,
    estimatedSegments,
    thumbnailUrl,
  };
}

/**
 * Generates a realistic 36-second vertical (720x1280) Reels demo video containing:
 * - Center-channel pulsed speech-band cadence (450Hz-950Hz) simulating conversation
 * - Wide-stereo out-of-phase background music chord + low bass (90Hz) + high shimmer (5500Hz)
 * so users can immediately verify Auto Cut, Auto Mute Backsound, and Auto Watermark.
 */
export async function generateDemoVideo(destPath: string, durationSec = 36): Promise<void> {
  const audioExpr =
    // Center speech cadence (420Hz + 780Hz pulsed like syllables)
    '0.45*sin(2*PI*420*t)*(0.5+0.5*sin(2*PI*1.4*t)) + 0.25*sin(2*PI*780*t)*(0.5+0.5*sin(2*PI*2.1*t))' +
    // Simulated backsound music (bass 85Hz + wide stereo synth 261Hz/5200Hz)
    ' + 0.35*sin(2*PI*85*t) + 0.25*sin(2*PI*261*t) + 0.20*sin(2*PI*5200*t)';

  const rightAudioExpr =
    '0.45*sin(2*PI*420*t)*(0.5+0.5*sin(2*PI*1.4*t)) + 0.25*sin(2*PI*780*t)*(0.5+0.5*sin(2*PI*2.1*t))' +
    ' - 0.35*sin(2*PI*85*t) - 0.25*sin(2*PI*329*t) - 0.20*sin(2*PI*5200*t)';

  await runProcess('ffmpeg', [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=#0f172a:s=720x1280:r=24:d=${durationSec}`,
    '-f',
    'lavfi',
    '-i',
    `aevalsrc=${audioExpr}|${rightAudioExpr}:s=44100:d=${durationSec}`,
    '-vf',
    [
      `drawbox=x=40:y=120:w=640:h=1040:color=#1e293b@0.9:t=fill`,
      `drawbox=x=40:y=120:w=640:h=1040:color=#334155@0.8:t=2`,
      `drawtext=fontfile=${FONT_PATH}:text='DEMO REELS FACEBOOK':fontsize=36:fontcolor=#f8fafc:x=(w-tw)/2:y=240`,
      `drawtext=fontfile=${FONT_PATH}:text='Simulasi Percakapan + Backsound Musik':fontsize=22:fontcolor=#94a3b8:x=(w-tw)/2:y=300`,
      `drawtext=fontfile=${FONT_PATH}:text='%{pts\\:hms}':fontsize=64:fontcolor=#38bdf8:x=(w-tw)/2:y=600`,
    ].join(','),
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-shortest',
    destPath,
  ]);
}

function getDrawtextCoords(position: WatermarkPosition): string {
  switch (position) {
    case 'top-left':
      return 'x=28:y=28';
    case 'top-right':
      return 'x=w-tw-28:y=28';
    case 'bottom-left':
      return 'x=28:y=h-th-28';
    case 'center':
      return 'x=(w-tw)/2:y=(h-th)/2';
    case 'bottom-right':
    default:
      return 'x=w-tw-28:y=h-th-28';
  }
}

function getOverlayCoords(position: WatermarkPosition, hasTextBelow: boolean): string {
  const yOffset = hasTextBelow ? 78 : 28;
  switch (position) {
    case 'top-left':
      return `x=28:y=${yOffset}`;
    case 'top-right':
      return `x=W-w-28:y=${yOffset}`;
    case 'bottom-left':
      return `x=28:y=H-h-${yOffset}`;
    case 'center':
      return `x=(W-w)/2:y=(H-h)/2-${hasTextBelow ? 36 : 0}`;
    case 'bottom-right':
    default:
      return `x=W-w-28:y=H-h-${yOffset}`;
  }
}

function cleanVideoTitleForOverlay(rawTitle?: string): string {
  if (!rawTitle || !rawTitle.trim()) return 'Video Reels Pilihan';
  let cleaned = rawTitle.trim();
  if (cleaned.includes('|')) {
    const parts = cleaned.split('|').map((p) => p.trim()).filter(Boolean);
    const nonStats = parts.find(
      (p) => !/(\btayangan\b|\btanggapan\b|\bviews?\b|\breactions?\b|\bditonton\b|\blikes?\b)/i.test(p)
    );
    cleaned = nonStats || parts[parts.length - 1] || cleaned;
  }
  cleaned = cleaned
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/#\S+/g, '')
    .replace(/[\r\n|•·]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = cleaned.split(' ').filter(Boolean);
  if (words.length > 3 && words[words.length - 1].length <= 2 && !/^\d+$/.test(words[words.length - 1])) {
    words.pop();
  }
  const beforeComma = words.join(' ').split(',')[0].trim();
  const chosen = (beforeComma.split(' ').length >= 3 ? beforeComma : words.join(' '))
    .split(' ')
    .slice(0, 6)
    .join(' ');
  return chosen.slice(0, 44) || 'Video Reels Pilihan';
}

function buildAudioFilter(config: PipelineConfig, audioChannels: number): string | null {
  if (!config.muteBacksound) return null;

  if (config.vocalMode === 'strict') {
    const base =
      'highpass=f=220,lowpass=f=3600,afftdn=nf=-26,acompressor=threshold=-18dB:ratio=6:attack=3:release=80,volume=1.65';
    return audioChannels >= 2 ? `pan=mono|c0=0.5*c0+0.5*c1,${base}` : base;
  }

  // Standard vocal isolation: attenuate wide stereo side music while preserving center speech
  const base =
    'highpass=f=150,lowpass=f=4200,afftdn=nf=-20,acompressor=threshold=-20dB:ratio=4:attack=5:release=100,volume=1.5';
  return audioChannels >= 2 ? `stereotools=slev=0.18:mlev=1.2,${base}` : base;
}

function parseTimeSeconds(line: string): number | null {
  const match = line.match(/time=(\d{2}):(\d{2}):(\d{2}\.\d+)/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  const s = Number(match[3]);
  return h * 3600 + m * 60 + s;
}

export async function processVideoPipeline(
  job: VideoJob,
  inputFilePath: string,
  watermarkLogoPath: string | undefined,
  onUpdate: (patch: Partial<VideoJob>) => void
): Promise<void> {
  const jobDir = resolveSafeJobPath(job.id);
  const { config } = job;

  onUpdate({
    status: 'analyzing',
    progress: 12,
    stepLabel: 'Menganalisis resolusi, durasi, dan kanal audio video...',
  });

  const title = job.metadata?.title || 'Video Facebook Reels';
  const cutIntervalSeconds = config.autoCut ? Math.max(10, config.cutIntervalSeconds || 900) : 999999;

  const metadata = await probeMedia(
    inputFilePath,
    title,
    cutIntervalSeconds,
    config.autoCut,
    job.metadata?.thumbnailUrl
  );

  onUpdate({ metadata, progress: 18 });

  // Prepare watermark text file safely (never inline user text in FFmpeg filter strings)
  const cleanWmText = (config.watermarkText || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 80);
  const wmTextFilePath = resolveSafeJobPath(job.id, 'watermark_text.txt');
  const useTextWatermark = config.watermarkEnabled && cleanWmText.length > 0;
  if (useTextWatermark) {
    fs.writeFileSync(wmTextFilePath, cleanWmText, 'utf-8');
  }

  const useLogoWatermark =
    config.watermarkEnabled && Boolean(watermarkLogoPath && fs.existsSync(watermarkLogoPath));
  const usePartTitleOverlay = config.partTitleOverlayEnabled !== false;
  const resolvedOverlayTitle = (
    (config.partTitleOverlayText || '').replace(/[\r\n]+/g, ' ').trim() ||
    cleanVideoTitleForOverlay(metadata.title)
  ).slice(0, 46);

  // Calculate cut segments
  const slices: Array<{ index: number; start: number; duration: number }> = [];
  if (!config.autoCut || metadata.duration <= cutIntervalSeconds) {
    slices.push({ index: 1, start: 0, duration: metadata.duration });
  } else {
    let cursor = 0;
    let idx = 1;
    while (cursor < metadata.duration - 0.25) {
      const segDur = Math.min(cutIntervalSeconds, metadata.duration - cursor);
      slices.push({ index: idx, start: cursor, duration: segDur });
      cursor += segDur;
      idx += 1;
    }
  }

  const audioFilter = metadata.hasAudio
    ? buildAudioFilter(config, metadata.audioChannels)
    : null;

  const opacity = Math.min(0.95, Math.max(0.25, config.watermarkOpacity || 0.75));
  const fontSize = Math.max(16, Math.round(metadata.height * 0.025));
  const logoTargetWidth = Math.max(72, Math.round(metadata.width * 0.16));

  const completedSegments: VideoSegment[] = [];

  for (let i = 0; i < slices.length; i++) {
    const slice = slices[i];
    const partLabel = String(slice.index).padStart(2, '0');
    const outFilename = `reelskut_part_${partLabel}.mp4`;
    const outPath = resolveSafeJobPath(job.id, outFilename);

    const basePct = 20 + Math.round((i / slices.length) * 75);
    const spanPct = Math.round(75 / slices.length);

    onUpdate({
      status: 'processing',
      progress: basePct,
      stepLabel: `Memproses Bagian ${slice.index} dari ${slices.length} (${config.muteBacksound ? 'Isolasi Suara + ' : ''}${usePartTitleOverlay ? 'Judul Part + ' : ''}${config.watermarkEnabled ? 'Watermark' : 'Potong Video'})...`,
    });

    const args: string[] = [
      '-y',
      '-ss',
      slice.start.toFixed(3),
      '-i',
      inputFilePath,
    ];

    if (useLogoWatermark && watermarkLogoPath) {
      args.push('-i', watermarkLogoPath);
    }

    args.push('-t', slice.duration.toFixed(3));

    // Build video filtergraph layers
    const videoDrawFilters: string[] = [];

    const badgeFilePath = resolveSafeJobPath(job.id, `part_badge_${partLabel}.txt`);
    const titleFilePath = resolveSafeJobPath(job.id, `part_title_${partLabel}.txt`);

    if (usePartTitleOverlay) {
      const isFinalPart = slices.length > 1 && slice.index === slices.length;
      const badgeText = isFinalPart ? `PART ${partLabel} · TAMAT` : `PART ${partLabel}`;
      fs.writeFileSync(badgeFilePath, badgeText, 'utf-8');

      const badgeFontSize = Math.min(34, Math.max(16, Math.round(metadata.height * 0.026)));
      const topOffset =
        config.watermarkPosition === 'top-left' || config.watermarkPosition === 'top-right'
          ? 76
          : 28;
      const escapedBadgeFile = badgeFilePath.replace(/\\/g, '/').replace(/:/g, '\\:');

      videoDrawFilters.push(
        `drawtext=fontfile=${FONT_PATH}:textfile='${escapedBadgeFile}':fontsize=${badgeFontSize}:fontcolor=white:x=(w-tw)/2:y=${topOffset}:box=1:boxcolor=0x1d4ed8@0.92:boxborderw=10`
      );

      if (resolvedOverlayTitle) {
        fs.writeFileSync(titleFilePath, resolvedOverlayTitle, 'utf-8');
        const maxTitleFont = Math.floor(
          (metadata.width * 0.86) / (Math.max(10, resolvedOverlayTitle.length) * 0.56)
        );
        const titleFontSize = Math.min(30, Math.max(14, Math.min(Math.round(metadata.height * 0.023), maxTitleFont)));
        const titleY = topOffset + badgeFontSize + 24;
        const escapedTitleFile = titleFilePath.replace(/\\/g, '/').replace(/:/g, '\\:');

        videoDrawFilters.push(
          `drawtext=fontfile=${FONT_PATH}:textfile='${escapedTitleFile}':fontsize=${titleFontSize}:fontcolor=white:x=(w-tw)/2:y=${titleY}:box=1:boxcolor=black@0.68:boxborderw=8`
        );
      }
    }

    if (useTextWatermark) {
      const escapedTextFile = wmTextFilePath.replace(/\\/g, '/').replace(/:/g, '\\:');
      videoDrawFilters.push(
        `drawtext=fontfile=${FONT_PATH}:textfile='${escapedTextFile}':fontsize=${fontSize}:fontcolor=white@${opacity.toFixed(
          2
        )}:${getDrawtextCoords(config.watermarkPosition)}:box=1:boxcolor=black@${(
          opacity * 0.55
        ).toFixed(2)}:boxborderw=10`
      );
    }

    const joinedDrawFilters = videoDrawFilters.join(',');

    if (useLogoWatermark) {
      const overlayCoords = getOverlayCoords(config.watermarkPosition, useTextWatermark);
      const logoFilter = `[1:v]scale=${logoTargetWidth}:-1,format=rgba,colorchannelmixer=aa=${opacity.toFixed(
        2
      )}[wm]`;
      const chain = joinedDrawFilters
        ? `${logoFilter};[0:v][wm]overlay=${overlayCoords},${joinedDrawFilters}[vout]`
        : `${logoFilter};[0:v][wm]overlay=${overlayCoords}[vout]`;
      args.push('-filter_complex', chain, '-map', '[vout]');
      if (metadata.hasAudio) {
        args.push('-map', '0:a?');
      }
    } else if (joinedDrawFilters) {
      args.push('-vf', joinedDrawFilters);
    }

    if (audioFilter && metadata.hasAudio) {
      args.push('-af', audioFilter);
    }

    const needsVideoFilter = Boolean(useLogoWatermark || videoDrawFilters.length > 0);

    if (needsVideoFilter) {
      args.push(
        '-c:v',
        'libx264',
        '-profile:v',
        'main',
        '-level:v',
        '4.0',
        '-preset',
        'superfast',
        '-crf',
        '23',
        '-threads',
        '0',
        '-pix_fmt',
        'yuv420p'
      );
    } else {
      args.push('-c:v', 'copy');
    }

    if (metadata.hasAudio) {
      if (audioFilter) {
        args.push('-c:a', 'aac', '-b:a', '128k', '-ar', '44100');
      } else {
        args.push('-c:a', 'copy');
      }
    } else {
      args.push('-an');
    }

    args.push('-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', outPath);

    await runProcess('ffmpeg', args, (stderrChunk) => {
      const t = parseTimeSeconds(stderrChunk);
      if (t !== null && slice.duration > 0) {
        const segRatio = Math.min(1, t / slice.duration);
        onUpdate({
          progress: Math.min(97, basePct + Math.round(segRatio * spanPct)),
        });
      }
    });

    if (fs.existsSync(badgeFilePath)) fs.unlinkSync(badgeFilePath);
    if (fs.existsSync(titleFilePath)) fs.unlinkSync(titleFilePath);

    const stat = fs.statSync(outPath);
    completedSegments.push({
      index: slice.index,
      filename: outFilename,
      startTime: slice.start,
      endTime: slice.start + slice.duration,
      duration: slice.duration,
      sizeBytes: stat.size,
      streamUrl: `/api/jobs/${job.id}/segments/${slice.index}/stream`,
      downloadUrl: `/api/jobs/${job.id}/segments/${slice.index}/download`,
    });

    onUpdate({
      segments: [...completedSegments],
    });
  }

  onUpdate({
    status: 'completed',
    progress: 100,
    stepLabel: `Selesai! ${completedSegments.length} bagian video siap diunduh dan dibagikan.`,
    segments: completedSegments,
    zipDownloadUrl: `/api/jobs/${job.id}/download-all`,
  });

  // Clean up temporary source input & watermark txt to keep workspace lean (keep segments!)
  if (fs.existsSync(wmTextFilePath)) {
    fs.unlinkSync(wmTextFilePath);
  }
}

export function createJobId(): string {
  return crypto.randomUUID();
}
