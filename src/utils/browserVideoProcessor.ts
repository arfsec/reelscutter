import { PipelineConfig, SourceType, VideoJob, VideoSegment } from '../types';

function pickSupportedVideoMime(): { mimeType: string; ext: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: 'video/webm', ext: 'webm' };
  }
  const candidates: Array<{ mimeType: string; ext: 'mp4' | 'webm' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  for (const item of candidates) {
    if (MediaRecorder.isTypeSupported(item.mimeType)) {
      return item;
    }
  }
  return { mimeType: 'video/webm', ext: 'webm' };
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

async function createDemoBlob(): Promise<{ file: File; duration: number; title: string }> {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 1280;
  const ctx = canvas.getContext('2d')!;
  const { mimeType, ext } = pickSupportedVideoMime();
  const stream = canvas.captureStream(24);
  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  recorder.start(250);

  const startMs = Date.now();
  await new Promise<void>((resolve) => {
    const draw = () => {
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
      ctx.fillText(`${elapsed.toFixed(1)}s / 4.0s`, canvas.width / 2, 660);
      if (elapsed >= 4) {
        resolve();
        return;
      }
      requestAnimationFrame(draw);
    };
    draw();
  });

  await new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
    recorder.stop();
  });
  stream.getTracks().forEach((t) => t.stop());

  const blob = new Blob(chunks, { type: mimeType });
  return {
    file: new File([blob], `demo_reelscutter.${ext}`, { type: mimeType }),
    duration: 4,
    title: 'Demo Video ReelsCutter',
  };
}

export async function fetchFacebookVideoFile(params: {
  proxyUrl: string;
  directUrl?: string;
  title: string;
  token: string;
  onProgress: (loadedMb: number, pct: number) => void;
}): Promise<File> {
  const fetchStream = async (targetUrl: string, withAuthHeaders: boolean): Promise<Response> => {
    return fetch(targetUrl, {
      headers: withAuthHeaders
        ? {
            Authorization: `Bearer ${params.token}`,
            'X-License-Token': params.token,
          }
        : undefined,
    });
  };

  let resp = await fetchStream(params.proxyUrl, true);
  let ct = (resp.headers.get('content-type') || '').toLowerCase();
  if ((!resp.ok || ct.includes('application/json') || ct.includes('text/html')) && params.directUrl) {
    try {
      const directResp = await fetchStream(params.directUrl, false);
      const directCt = (directResp.headers.get('content-type') || '').toLowerCase();
      if (directResp.ok && !directCt.includes('text/html') && !directCt.includes('application/json')) {
        resp = directResp;
        ct = directCt;
      }
    } catch {
      // keep proxy response for error message
    }
  }

  if (!resp.ok) {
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
    throw new Error('Server mengembalikan respons bukan video MP4. Coba ulangi atau gunakan Upload Lokal.');
  }

  const totalBytes = Number(resp.headers.get('content-length') || 0);
  if (!resp.body) {
    const blob = await resp.blob();
    return new File([blob], `${params.title.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'fb_reels'}.mp4`, {
      type: blob.type || 'video/mp4',
    });
  }

  const reader = resp.body.getReader();
  const chunks: BlobPart[] = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      const pct = totalBytes > 0 ? Math.min(99, Math.round((loaded / totalBytes) * 100)) : -1;
      params.onProgress(loaded / (1024 * 1024), pct);
    }
  }

  const blob = new Blob(chunks, { type: 'video/mp4' });
  const safeBase = params.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48) || 'fb_reels';
  return new File([blob], `${safeBase}.mp4`, { type: 'video/mp4' });
}

export async function runBrowserLocalVideoJob(params: {
  sourceType: SourceType;
  videoFile: File | null;
  watermarkLogoFile: File | null;
  config: PipelineConfig;
  existingJobId?: string;
  sourceTitle?: string;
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

  if (params.sourceType === 'demo') {
    params.onJobUpdate(
      makeBaseJob({
        status: 'downloading',
        progress: 12,
        stepLabel: 'Membuat video demo lokal di perangkat...',
      })
    );
    const demo = await createDemoBlob();
    inputFile = demo.file;
    sourceTitle = demo.title;
  }

  if (!inputFile) {
    throw new Error('Pilih file video MP4/MOV/WebM terlebih dahulu.');
  }

  const videoUrl = URL.createObjectURL(inputFile);
  const logoImg =
    params.config.watermarkEnabled && params.watermarkLogoFile
      ? await loadImage(params.watermarkLogoFile)
      : null;

  try {
    const video = document.createElement('video');
    video.src = videoUrl;
    video.playsInline = true;
    video.preload = 'auto';
    video.muted = true;

    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('File video tidak dapat dibaca oleh perangkat.'));
    });

    const totalDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 4;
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
    const { mimeType, ext } = pickSupportedVideoMime();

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

      video.currentTime = startTime;
      await new Promise<void>((resolve) => {
        const onSeeked = () => {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked);
      });

      const canvasStream = canvas.captureStream(24);
      let audioCtx: AudioContext | null = null;
      let dest: MediaStreamAudioDestinationNode | null = null;

      if (!params.config.muteBacksound) {
        try {
          const capFn = (video as unknown as { captureStream?: () => MediaStream }).captureStream;
          if (typeof capFn === 'function') {
            const vidStream = capFn.call(video);
            vidStream.getAudioTracks().forEach((t) => canvasStream.addTrack(t));
            video.muted = false;
          } else if (typeof AudioContext !== 'undefined') {
            audioCtx = new AudioContext();
            const srcNode = audioCtx.createMediaElementSource(video);
            dest = audioCtx.createMediaStreamDestination();
            srcNode.connect(dest);
            dest.stream.getAudioTracks().forEach((t) => canvasStream.addTrack(t));
            video.muted = false;
          }
        } catch {
          video.muted = true;
        }
      } else {
        video.muted = true;
      }

      const recorder = new MediaRecorder(canvasStream, { mimeType });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.start(250);
      await video.play().catch(() => undefined);

      await new Promise<void>((resolve) => {
        let rafId = 0;
        let finished = false;
        const finishSegment = () => {
          if (finished) return;
          finished = true;
          video.pause();
          video.removeEventListener('ended', finishSegment);
          cancelAnimationFrame(rafId);
          window.clearInterval(guardTimer);
          resolve();
        };
        video.addEventListener('ended', finishSegment);
        const guardTimer = window.setInterval(() => {
          if (video.currentTime >= endTime - 0.05 || video.ended) {
            finishSegment();
          }
        }, 200);
        const pump = () => {
          if (finished) return;
          ctx.drawImage(video, 0, 0, width, height);
          drawOverlay(ctx, width, height, partNumber, totalParts, params.config, logoImg);
          if (video.currentTime >= endTime - 0.05 || video.ended) {
            finishSegment();
            return;
          }
          rafId = requestAnimationFrame(pump);
        };
        rafId = requestAnimationFrame(pump);
      });

      await new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
        recorder.stop();
      });

      canvasStream.getTracks().forEach((t) => t.stop());
      if (audioCtx) {
        await audioCtx.close().catch(() => undefined);
      }

      const blob = new Blob(chunks, { type: mimeType });
      const segUrl = URL.createObjectURL(blob);
      const filename = `${sourceTitle.replace(/[^a-zA-Z0-9_-]+/g, '_')}_Part_${String(partNumber).padStart(2, '0')}.${ext}`;

      segments.push({
        index: partNumber,
        filename,
        startTime,
        endTime,
        duration: segDur,
        sizeBytes: blob.size,
        streamUrl: segUrl,
        downloadUrl: segUrl,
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
    URL.revokeObjectURL(videoUrl);
  }
}
