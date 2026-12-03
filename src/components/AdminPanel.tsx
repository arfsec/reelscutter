import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FolderArchive,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Webhook,
} from 'lucide-react';
import { IntegrationConfigView, LicensePlan, LicenseRecord } from '../types';
import { apiUrl } from '../utils/apiBase';

interface AdminPanelProps {
  adminToken: string | null;
  initialTab?: 'licenses' | 'integration' | 'export';
  onAdminAuthenticated: (token: string) => void;
  onAdminLogout: () => void;
  onOpenStudioAsAdmin: () => void;
}

const PLAN_OPTIONS: Array<{ id: LicensePlan; label: string; defaultDays: number }> = [
  { id: 'trial', label: 'Trial (1 Hari)', defaultDays: 1 },
  { id: 'weekly', label: 'Mingguan (7 Hari)', defaultDays: 7 },
  { id: 'monthly', label: 'Bulanan (30 Hari)', defaultDays: 30 },
  { id: 'yearly', label: 'Tahunan (365 Hari)', defaultDays: 365 },
  { id: 'custom', label: 'Custom Hari', defaultDays: 14 },
];

const BUILD_APK_WORKFLOW_YML = `name: Build ReelsCutter newfixapk

on:
  push:
    branches: [ main, master ]
  workflow_dispatch:
    inputs:
      license_panel_url:
        description: 'URL API Panel Admin Lisensi (default: https://limopancer.com/reels/api.php)'
        required: false
        default: 'https://limopancer.com/reels/api.php'
      server_url:
        description: 'Opsional: URL Server Node.js Video Backend (kosongkan jika hanya pakai Upload Video lokal)'
        required: false
        default: ''

jobs:
  build-android-apk:
    runs-on: ubuntu-latest

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js 22
        uses: actions/setup-node@v4
        with:
          node-version: 22

      - name: Setup Java 21
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: 21

      - name: Install dependencies & build web CSS/JS bundle
        env:
          INPUT_LIC_URL: \${{ github.event.inputs.license_panel_url }}
          INPUT_SRV_URL: \${{ github.event.inputs.server_url }}
        run: |
          npm install --legacy-peer-deps
          if [ ! -f .env.production ]; then
            LIC_URL="\${INPUT_LIC_URL:-https://limopancer.com/reels/api.php}"
            echo "VITE_LICENSE_API_URL=$LIC_URL" > .env.production
            if [ -n "$INPUT_SRV_URL" ]; then
              echo "VITE_API_BASE_URL=$INPUT_SRV_URL" >> .env.production
            fi
          fi
          npm run build

      - name: Configure Capacitor Android & Plugins
        run: |
          npm install --legacy-peer-deps @capacitor/cli@8.6.3 @capacitor/android@8.6.3
          rm -rf android
          npx cap add android
          npx cap sync android
          python3 - <<'PYEOF'
          import os, textwrap
          manifest_path = "android/app/src/main/AndroidManifest.xml"
          if os.path.exists(manifest_path):
              with open(manifest_path, "r", encoding="utf-8") as f:
                  xml = f.read()
              perms = [
                  "android.permission.INTERNET",
                  "android.permission.READ_EXTERNAL_STORAGE",
                  "android.permission.WRITE_EXTERNAL_STORAGE",
                  "android.permission.READ_MEDIA_VIDEO",
                  "android.permission.WAKE_LOCK",
              ]
              for p in perms:
                  if p not in xml:
                      extra = ' android:maxSdkVersion="32"' if p == "android.permission.WRITE_EXTERNAL_STORAGE" else ""
                      xml = xml.replace("<application", f'<uses-permission android:name="{p}"{extra} />\\n    <application', 1)
              if "usesCleartextTraffic" not in xml:
                  xml = xml.replace("<application", '<application android:usesCleartextTraffic="true" android:requestLegacyExternalStorage="true"', 1)
              if "<queries>" not in xml:
                  queries_xml = (
                      '    <queries>\\n'
                      '        <package android:name="com.facebook.katana" />\\n'
                      '        <package android:name="com.facebook.lite" />\\n'
                      '        <package android:name="com.facebook.orca" />\\n'
                      '        <intent>\\n'
                      '            <action android:name="android.intent.action.SEND" />\\n'
                      '            <data android:mimeType="video/*" />\\n'
                      '        </intent>\\n'
                      '    </queries>\\n'
                  )
                  xml = xml.replace("<application", queries_xml + "    <application", 1)
              with open(manifest_path, "w", encoding="utf-8") as f:
                  f.write(xml)

          xml_dir = "android/app/src/main/res/xml"
          os.makedirs(xml_dir, exist_ok=True)
          file_paths_xml = textwrap.dedent("""\\
              <?xml version="1.0" encoding="utf-8"?>
              <paths xmlns:android="http://schemas.android.com/apk/res/android">
                  <external-path name="my_images" path="." />
                  <cache-path name="my_cache_images" path="." />
                  <files-path name="my_files" path="." />
                  <external-cache-path name="my_ext_cache" path="." />
                  <external-files-path name="my_ext_files" path="." />
              </paths>
          """)
          with open(os.path.join(xml_dir, "file_paths.xml"), "w", encoding="utf-8") as f:
              f.write(file_paths_xml)

          java_dir = "android/app/src/main/java/com/limopancer/reelscutter"
          os.makedirs(java_dir, exist_ok=True)
          media_save_java = textwrap.dedent("""\\
              package com.limopancer.reelscutter;

              import android.content.ClipData;
              import android.content.ClipboardManager;
              import android.content.ComponentName;
              import android.content.ContentResolver;
              import android.content.ContentValues;
              import android.content.Context;
              import android.content.Intent;
              import android.content.pm.PackageManager;
              import android.content.pm.ResolveInfo;
              import android.media.MediaCodec;
              import android.media.MediaExtractor;
              import android.media.MediaFormat;
              import android.media.MediaMetadataRetriever;
              import android.media.MediaMuxer;
              import android.media.MediaScannerConnection;
              import android.net.Uri;
              import android.os.Build;
              import android.os.Environment;
              import android.provider.MediaStore;
              import androidx.core.content.FileProvider;
              import com.getcapacitor.JSArray;
              import com.getcapacitor.JSObject;
              import com.getcapacitor.Plugin;
              import com.getcapacitor.PluginCall;
              import com.getcapacitor.PluginMethod;
              import com.getcapacitor.annotation.CapacitorPlugin;
              import java.io.File;
              import java.io.FileInputStream;
              import java.io.FileOutputStream;
              import java.io.InputStream;
              import java.io.OutputStream;
              import java.nio.ByteBuffer;
              import java.util.ArrayList;
              import java.util.List;
              import java.util.Locale;
              import java.util.concurrent.ConcurrentHashMap;
              import java.util.concurrent.ExecutorService;
              import java.util.concurrent.Executors;

              @CapacitorPlugin(name = "MediaSave")
              public class MediaSavePlugin extends Plugin {
                  private static final ExecutorService CUT_EXECUTOR = Executors.newCachedThreadPool();
                  private static final ConcurrentHashMap<String, CutJobState> CUT_JOBS = new ConcurrentHashMap<>();

                  private static class CutSegmentMeta {
                      int index;
                      String filename;
                      double startTime;
                      double endTime;
                      double duration;
                      long sizeBytes;
                      String fileUri;
                  }

                  private static class CutJobState {
                      volatile String status = "processing";
                      volatile int progress = 0;
                      volatile String stepLabel = "Memulai pemotongan video...";
                      volatile double durationSec = 0;
                      volatile int width = 720;
                      volatile int height = 1280;
                      volatile int estimatedSegments = 1;
                      volatile String error = null;
                      final List<CutSegmentMeta> segments = new ArrayList<>();
                  }

                  private void setRetrieverDataSource(MediaMetadataRetriever mmr, String uriStr) throws Exception {
                      Uri uri = Uri.parse(uriStr);
                      if ("file".equals(uri.getScheme()) && uri.getPath() != null) {
                          mmr.setDataSource(uri.getPath());
                      } else {
                          mmr.setDataSource(getContext(), uri);
                      }
                  }

                  private void setExtractorDataSource(MediaExtractor ex, String uriStr) throws Exception {
                      Uri uri = Uri.parse(uriStr);
                      if ("file".equals(uri.getScheme()) && uri.getPath() != null) {
                          ex.setDataSource(uri.getPath());
                      } else {
                          ex.setDataSource(getContext(), uri, null);
                      }
                  }

                  private int parseIntSafe(String raw, int fallback) {
                      if (raw == null || raw.isEmpty()) return fallback;
                      try {
                          return Integer.parseInt(raw.trim());
                      } catch (Exception e) {
                          return fallback;
                      }
                  }

                  private long parseLongSafe(String raw, long fallback) {
                      if (raw == null || raw.isEmpty()) return fallback;
                      try {
                          return Long.parseLong(raw.trim());
                      } catch (Exception e) {
                          return fallback;
                      }
                  }

                  private void deleteRecursive(File target) {
                      if (target == null || !target.exists()) return;
                      if (target.isDirectory()) {
                          File[] children = target.listFiles();
                          if (children != null) {
                              for (File c : children) {
                                  deleteRecursive(c);
                              }
                          }
                      }
                      target.delete();
                  }

                  private long drainAudioUntil(
                      MediaExtractor audioEx,
                      int muxAudioTrack,
                      MediaMuxer muxer,
                      ByteBuffer audioBuf,
                      long partStartUs,
                      long endLimitUs
                  ) {
                      if (audioEx == null || muxAudioTrack < 0) return -1L;
                      long lastAudioUs = -1L;
                      MediaCodec.BufferInfo aInfo = new MediaCodec.BufferInfo();
                      while (true) {
                          int sampleTrack = audioEx.getSampleTrackIndex();
                          if (sampleTrack < 0) break;
                          long aPts = audioEx.getSampleTime();
                          if (aPts < 0) break;
                          if (aPts < partStartUs) {
                              audioEx.advance();
                              continue;
                          }
                          if (endLimitUs >= 0 && aPts >= endLimitUs) {
                              break;
                          }
                          int aSize = audioEx.readSampleData(audioBuf, 0);
                          if (aSize < 0) break;
                          aInfo.offset = 0;
                          aInfo.size = aSize;
                          aInfo.presentationTimeUs = Math.max(0L, aPts - partStartUs);
                          aInfo.flags = (audioEx.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0
                              ? MediaCodec.BUFFER_FLAG_KEY_FRAME
                              : 0;
                          muxer.writeSampleData(muxAudioTrack, audioBuf, aInfo);
                          lastAudioUs = aPts;
                          audioEx.advance();
                      }
                      return lastAudioUs;
                  }

                  @PluginMethod
                  public void probeVideo(PluginCall call) {
                      String uriStr = call.getString("uri");
                      if (uriStr == null || uriStr.isEmpty()) {
                          call.reject("URI video kosong.");
                          return;
                      }
                      CUT_EXECUTOR.execute(() -> {
                          MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                          MediaExtractor ex = null;
                          try {
                              setRetrieverDataSource(mmr, uriStr);
                              long durationMs = parseLongSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION), 0L);
                              int width = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH), 720);
                              int height = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT), 1280);
                              int rotation = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION), 0);

                              if (durationMs <= 0) {
                                  ex = new MediaExtractor();
                                  setExtractorDataSource(ex, uriStr);
                                  for (int t = 0; t < ex.getTrackCount(); t++) {
                                      MediaFormat fmt = ex.getTrackFormat(t);
                                      if (fmt.containsKey(MediaFormat.KEY_DURATION)) {
                                          long trackUs = fmt.getLong(MediaFormat.KEY_DURATION);
                                          if (trackUs > durationMs * 1000L) {
                                              durationMs = trackUs / 1000L;
                                          }
                                      }
                                  }
                              }

                              if (rotation == 90 || rotation == 270) {
                                  int tmp = width;
                                  width = height;
                                  height = tmp;
                              }

                              JSObject ret = new JSObject();
                              ret.put("durationSec", durationMs / 1000.0);
                              ret.put("width", width > 0 ? width : 720);
                              ret.put("height", height > 0 ? height : 1280);
                              ret.put("rotation", rotation);
                              call.resolve(ret);
                          } catch (Exception e) {
                              call.reject("Gagal membaca metadata video: " + e.getMessage(), e);
                          } finally {
                              try { mmr.release(); } catch (Exception ignored) {}
                              if (ex != null) {
                                  try { ex.release(); } catch (Exception ignored) {}
                              }
                          }
                      });
                  }

                  @PluginMethod
                  public void startCutJob(PluginCall call) {
                      String jobId = call.getString("jobId");
                      String uriStr = call.getString("uri");
                      double intervalSecRaw = call.getDouble("intervalSeconds", 900.0);
                      boolean autoCut = Boolean.TRUE.equals(call.getBoolean("autoCut", true));
                      String baseFilename = call.getString("baseFilename", "ReelsCutter_Video");

                      if (jobId == null || jobId.isEmpty() || uriStr == null || uriStr.isEmpty()) {
                          call.reject("Parameter jobId dan uri wajib diisi.");
                          return;
                      }

                      CutJobState state = new CutJobState();
                      CUT_JOBS.put(jobId, state);

                      JSObject startedRet = new JSObject();
                      startedRet.put("started", true);
                      startedRet.put("jobId", jobId);
                      call.resolve(startedRet);

                      CUT_EXECUTOR.execute(() -> {
                          MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                          MediaExtractor videoEx = new MediaExtractor();
                          MediaExtractor audioEx = null;
                          MediaMuxer activeMuxer = null;
                          boolean muxerStarted = false;
                          boolean wroteVideoInPart = false;

                          try {
                              setRetrieverDataSource(mmr, uriStr);
                              long durationMs = parseLongSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION), 0L);
                              int rawW = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH), 720);
                              int rawH = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT), 1280);
                              int rotation = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION), 0);

                              setExtractorDataSource(videoEx, uriStr);
                              int trackCount = videoEx.getTrackCount();
                              int videoTrackIdx = -1;
                              int audioTrackIdx = -1;
                              MediaFormat videoFormat = null;
                              MediaFormat audioFormat = null;
                              String videoMime = "";
                              String audioMime = "";

                              for (int i = 0; i < trackCount; i++) {
                                  MediaFormat fmt = videoEx.getTrackFormat(i);
                                  String mime = fmt.getString(MediaFormat.KEY_MIME);
                                  if (mime == null) continue;
                                  if (videoTrackIdx < 0 && mime.startsWith("video/")) {
                                      videoTrackIdx = i;
                                      videoFormat = fmt;
                                      videoMime = mime.toLowerCase(Locale.ROOT);
                                      if (durationMs <= 0 && fmt.containsKey(MediaFormat.KEY_DURATION)) {
                                          durationMs = fmt.getLong(MediaFormat.KEY_DURATION) / 1000L;
                                      }
                                  } else if (audioTrackIdx < 0 && mime.startsWith("audio/")) {
                                      audioTrackIdx = i;
                                      audioFormat = fmt;
                                      audioMime = mime.toLowerCase(Locale.ROOT);
                                      if (durationMs <= 0 && fmt.containsKey(MediaFormat.KEY_DURATION)) {
                                          durationMs = fmt.getLong(MediaFormat.KEY_DURATION) / 1000L;
                                      }
                                  }
                              }

                              if (videoTrackIdx < 0 || videoFormat == null) {
                                  throw new Exception("UNSUPPORTED_MUXER_CODEC: Trek video tidak ditemukan.");
                              }

                              boolean isWebmVideo = videoMime.contains("vp8") || videoMime.contains("vp9") || videoMime.contains("av01");
                              boolean isMp4CompatibleVideo = videoMime.contains("avc") || videoMime.contains("hevc") || videoMime.contains("mp4v");
                              if (!isMp4CompatibleVideo && !isWebmVideo) {
                                  throw new Exception("UNSUPPORTED_MUXER_CODEC: Codec " + videoMime);
                              }
                              int muxerFormat = isWebmVideo
                                  ? MediaMuxer.OutputFormat.MUXER_OUTPUT_WEBM
                                  : MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4;
                              String outExt = isWebmVideo ? ".webm" : ".mp4";

                              if (audioTrackIdx >= 0 && audioFormat != null) {
                                  boolean audioOk = isWebmVideo
                                      ? (audioMime.contains("opus") || audioMime.contains("vorbis"))
                                      : (audioMime.contains("mp4a") || audioMime.contains("aac"));
                                  if (!audioOk) {
                                      throw new Exception("UNSUPPORTED_MUXER_CODEC: Audio codec " + audioMime);
                                  }
                              }

                              int dispW = (rotation == 90 || rotation == 270) ? rawH : rawW;
                              int dispH = (rotation == 90 || rotation == 270) ? rawW : rawH;
                              state.width = dispW > 0 ? dispW : 720;
                              state.height = dispH > 0 ? dispH : 1280;

                              long totalDurationUs = durationMs > 0 ? durationMs * 1000L : 0L;
                              state.durationSec = totalDurationUs / 1_000_000.0;
                              long intervalUs = autoCut
                                  ? Math.max(5_000_000L, Math.round(intervalSecRaw * 1_000_000.0))
                                  : Long.MAX_VALUE;
                              int estParts = (autoCut && totalDurationUs > 0)
                                  ? (int) Math.max(1, Math.ceil(totalDurationUs / (double) intervalUs))
                                  : 1;
                              state.estimatedSegments = estParts;

                              File outDir = new File(getContext().getCacheDir(), "ReelsCutterJobs/" + jobId);
                              deleteRecursive(outDir);
                              outDir.mkdirs();

                              videoEx.selectTrack(videoTrackIdx);
                              if (audioTrackIdx >= 0) {
                                  audioEx = new MediaExtractor();
                                  setExtractorDataSource(audioEx, uriStr);
                                  audioEx.selectTrack(audioTrackIdx);
                              }

                              int maxBuf = 2 * 1024 * 1024;
                              if (videoFormat.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                                  maxBuf = Math.max(maxBuf, videoFormat.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE));
                              }
                              ByteBuffer videoBuf = ByteBuffer.allocateDirect(maxBuf);
                              ByteBuffer audioBuf = ByteBuffer.allocateDirect(512 * 1024);

                              int partIdx = 1;
                              long partStartUs = -1L;
                              long targetCutUs = Long.MAX_VALUE;
                              long lastVideoSampleUs = 0L;
                              int framesSinceTarget = 0;

                              String partFilename = String.format(Locale.US, "%s_Part_%02d%s", baseFilename, partIdx, outExt);
                              File partFile = new File(outDir, partFilename);
                              activeMuxer = new MediaMuxer(partFile.getAbsolutePath(), muxerFormat);
                              if (rotation != 0) {
                                  activeMuxer.setOrientationHint(rotation);
                              }
                              int muxVideoTrack = activeMuxer.addTrack(videoFormat);
                              int muxAudioTrack = (audioEx != null && audioFormat != null) ? activeMuxer.addTrack(audioFormat) : -1;
                              activeMuxer.start();
                              muxerStarted = true;

                              MediaCodec.BufferInfo vInfo = new MediaCodec.BufferInfo();
                              long lastReportMs = 0L;

                              while (true) {
                                  int sampleSize;
                                  try {
                                      sampleSize = videoEx.readSampleData(videoBuf, 0);
                                  } catch (IllegalArgumentException smallBufErr) {
                                      videoBuf = ByteBuffer.allocateDirect(8 * 1024 * 1024);
                                      sampleSize = videoEx.readSampleData(videoBuf, 0);
                                  }
                                  if (sampleSize < 0) break;

                                  long samplePtsUs = videoEx.getSampleTime();
                                  int exFlags = videoEx.getSampleFlags();
                                  boolean isKey = (exFlags & MediaExtractor.SAMPLE_FLAG_SYNC) != 0;

                                  if (partStartUs < 0L) {
                                      partStartUs = Math.max(0L, samplePtsUs);
                                      targetCutUs = (intervalUs == Long.MAX_VALUE) ? Long.MAX_VALUE : partStartUs + intervalUs;
                                  }

                                  if (autoCut && samplePtsUs >= targetCutUs && wroteVideoInPart) {
                                      framesSinceTarget++;
                                      boolean remainingEnough = (totalDurationUs <= 0L) || (totalDurationUs - samplePtsUs > 1_500_000L);
                                      if (remainingEnough && (isKey || framesSinceTarget > 300)) {
                                          drainAudioUntil(audioEx, muxAudioTrack, activeMuxer, audioBuf, partStartUs, samplePtsUs);
                                          activeMuxer.stop();
                                          activeMuxer.release();
                                          muxerStarted = false;
                                          activeMuxer = null;

                                          CutSegmentMeta meta = new CutSegmentMeta();
                                          meta.index = partIdx;
                                          meta.filename = partFilename;
                                          meta.startTime = partStartUs / 1_000_000.0;
                                          meta.endTime = samplePtsUs / 1_000_000.0;
                                          meta.duration = Math.max(0.1, (samplePtsUs - partStartUs) / 1_000_000.0);
                                          meta.sizeBytes = partFile.length();
                                          meta.fileUri = Uri.fromFile(partFile).toString();
                                          synchronized (state.segments) {
                                              state.segments.add(meta);
                                          }

                                          partIdx++;
                                          partStartUs = samplePtsUs;
                                          targetCutUs = partStartUs + intervalUs;
                                          framesSinceTarget = 0;
                                          wroteVideoInPart = false;

                                          partFilename = String.format(Locale.US, "%s_Part_%02d%s", baseFilename, partIdx, outExt);
                                          partFile = new File(outDir, partFilename);
                                          activeMuxer = new MediaMuxer(partFile.getAbsolutePath(), muxerFormat);
                                          if (rotation != 0) {
                                              activeMuxer.setOrientationHint(rotation);
                                          }
                                          muxVideoTrack = activeMuxer.addTrack(videoFormat);
                                          muxAudioTrack = (audioEx != null && audioFormat != null) ? activeMuxer.addTrack(audioFormat) : -1;
                                          activeMuxer.start();
                                          muxerStarted = true;
                                      }
                                  }

                                  if (samplePtsUs < partStartUs && !isKey) {
                                      videoEx.advance();
                                      continue;
                                  }

                                  vInfo.offset = 0;
                                  vInfo.size = sampleSize;
                                  vInfo.presentationTimeUs = Math.max(0L, samplePtsUs - partStartUs);
                                  vInfo.flags = isKey ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
                                  activeMuxer.writeSampleData(muxVideoTrack, videoBuf, vInfo);
                                  wroteVideoInPart = true;
                                  if (samplePtsUs > lastVideoSampleUs) {
                                      lastVideoSampleUs = samplePtsUs;
                                  }

                                  long nowMs = System.currentTimeMillis();
                                  if (nowMs - lastReportMs >= 350L) {
                                      lastReportMs = nowMs;
                                      int pct = totalDurationUs > 0L
                                          ? (int) Math.min(98L, Math.max(1L, (samplePtsUs * 100L) / totalDurationUs))
                                          : Math.min(95, partIdx * 10);
                                      state.progress = pct;
                                      long curSec = samplePtsUs / 1_000_000L;
                                      long totSec = totalDurationUs / 1_000_000L;
                                      state.stepLabel = String.format(
                                          Locale.US,
                                          "Memotong cepat Part %02d/%02d (%02d:%02d:%02d / %02d:%02d:%02d)...",
                                          partIdx,
                                          Math.max(partIdx, estParts),
                                          curSec / 3600L, (curSec % 3600L) / 60L, curSec % 60L,
                                          totSec / 3600L, (totSec % 3600L) / 60L, totSec % 60L
                                      );
                                  }

                                  videoEx.advance();
                              }

                              if (activeMuxer != null && muxerStarted) {
                                  if (wroteVideoInPart) {
                                      long lastAudUs = drainAudioUntil(audioEx, muxAudioTrack, activeMuxer, audioBuf, Math.max(0L, partStartUs), -1L);
                                      long finalEndUs = Math.max(lastVideoSampleUs, Math.max(totalDurationUs, lastAudUs));
                                      activeMuxer.stop();
                                      activeMuxer.release();
                                      muxerStarted = false;
                                      activeMuxer = null;

                                      long safeStartUs = Math.max(0L, partStartUs);
                                      CutSegmentMeta meta = new CutSegmentMeta();
                                      meta.index = partIdx;
                                      meta.filename = partFilename;
                                      meta.startTime = safeStartUs / 1_000_000.0;
                                      meta.endTime = Math.max(safeStartUs + 100_000L, finalEndUs) / 1_000_000.0;
                                      meta.duration = Math.max(0.1, meta.endTime - meta.startTime);
                                      meta.sizeBytes = partFile.length();
                                      meta.fileUri = Uri.fromFile(partFile).toString();
                                      synchronized (state.segments) {
                                          state.segments.add(meta);
                                      }
                                      if (meta.endTime > state.durationSec) {
                                          state.durationSec = meta.endTime;
                                      }
                                  } else {
                                      try { activeMuxer.release(); } catch (Exception ignored) {}
                                      muxerStarted = false;
                                      activeMuxer = null;
                                      partFile.delete();
                                  }
                              }

                              if (state.segments.isEmpty()) {
                                  throw new Exception("Tidak ada frame video yang berhasil dipotong.");
                              }
                              state.estimatedSegments = state.segments.size();
                              state.progress = 100;
                              state.stepLabel = "Selesai memotong " + state.segments.size() + " bagian!";
                              state.status = "completed";
                          } catch (Exception err) {
                              state.error = err.getMessage() != null ? err.getMessage() : "Gagal memotong video di perangkat.";
                              state.status = "error";
                          } finally {
                              if (activeMuxer != null) {
                                  if (muxerStarted) {
                                      try { activeMuxer.stop(); } catch (Exception ignored) {}
                                  }
                                  try { activeMuxer.release(); } catch (Exception ignored) {}
                              }
                              try { videoEx.release(); } catch (Exception ignored) {}
                              if (audioEx != null) {
                                  try { audioEx.release(); } catch (Exception ignored) {}
                              }
                              try { mmr.release(); } catch (Exception ignored) {}
                          }
                      });
                  }

                  @PluginMethod
                  public void getCutProgress(PluginCall call) {
                      String jobId = call.getString("jobId");
                      CutJobState state = jobId != null ? CUT_JOBS.get(jobId) : null;
                      if (state == null) {
                          call.reject("Job pemotongan tidak ditemukan.");
                          return;
                      }
                      JSObject ret = new JSObject();
                      ret.put("status", state.status);
                      ret.put("progress", state.progress);
                      ret.put("stepLabel", state.stepLabel);
                      ret.put("durationSec", state.durationSec);
                      ret.put("width", state.width);
                      ret.put("height", state.height);
                      ret.put("estimatedSegments", state.estimatedSegments);
                      if (state.error != null) {
                          ret.put("error", state.error);
                      }
                      JSArray arr = new JSArray();
                      synchronized (state.segments) {
                          for (CutSegmentMeta m : state.segments) {
                              JSObject obj = new JSObject();
                              obj.put("index", m.index);
                              obj.put("filename", m.filename);
                              obj.put("startTime", m.startTime);
                              obj.put("endTime", m.endTime);
                              obj.put("duration", m.duration);
                              obj.put("sizeBytes", m.sizeBytes);
                              obj.put("fileUri", m.fileUri);
                              arr.put(obj);
                          }
                      }
                      ret.put("segments", arr);
                      call.resolve(ret);
                  }

                  @PluginMethod
                  public void cleanupCutJob(PluginCall call) {
                      String jobId = call.getString("jobId");
                      if (jobId != null && !jobId.isEmpty()) {
                          CUT_JOBS.remove(jobId);
                          File outDir = new File(getContext().getCacheDir(), "ReelsCutterJobs/" + jobId);
                          deleteRecursive(outDir);
                      }
                      JSObject ret = new JSObject();
                      ret.put("cleaned", true);
                      call.resolve(ret);
                  }

                  @PluginMethod
                  public void saveVideoToGallery(PluginCall call) {
                      String uriStr = call.getString("uri");
                      String filename = call.getString("filename", "ReelsCutter_Video.mp4");
                      String mimeType = call.getString("mimeType", "video/mp4");

                      if (uriStr == null || uriStr.isEmpty()) {
                          call.reject("URI video kosong.");
                          return;
                      }

                      try {
                          Uri srcUri = Uri.parse(uriStr);
                          ContentResolver resolver = getContext().getContentResolver();
                          try (InputStream in = "file".equals(srcUri.getScheme()) && srcUri.getPath() != null
                              ? new FileInputStream(new File(srcUri.getPath()))
                              : resolver.openInputStream(srcUri)) {
                              if (in == null) {
                                  call.reject("Tidak dapat membaca file video sementara.");
                                  return;
                              }

                              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                                  ContentValues values = new ContentValues();
                                  values.put(MediaStore.Video.Media.DISPLAY_NAME, filename);
                                  values.put(MediaStore.Video.Media.MIME_TYPE, mimeType);
                                  values.put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/ReelsCutter");
                                  values.put(MediaStore.Video.Media.IS_PENDING, 1);

                                  Uri itemUri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values);
                                  if (itemUri == null) {
                                      call.reject("Gagal membuat entri MediaStore Galeri.");
                                      return;
                                  }
                                  try (OutputStream out = resolver.openOutputStream(itemUri)) {
                                      if (out == null) {
                                          resolver.delete(itemUri, null, null);
                                          call.reject("Gagal membuka stream output Galeri.");
                                          return;
                                      }
                                      byte[] buf = new byte[65536];
                                      int len;
                                      while ((len = in.read(buf)) > 0) {
                                          out.write(buf, 0, len);
                                      }
                                  } catch (Exception writeErr) {
                                      resolver.delete(itemUri, null, null);
                                      throw writeErr;
                                  }
                                  values.clear();
                                  values.put(MediaStore.Video.Media.IS_PENDING, 0);
                                  resolver.update(itemUri, values, null, null);

                                  JSObject ret = new JSObject();
                                  ret.put("uri", itemUri.toString());
                                  ret.put("location", "Galeri HP · Movies/ReelsCutter/" + filename);
                                  call.resolve(ret);
                              } else {
                                  File dir = new File(
                                      Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES),
                                      "ReelsCutter"
                                  );
                                  if (!dir.exists() && !dir.mkdirs()) {
                                      call.reject("Gagal membuat folder Movies/ReelsCutter.");
                                      return;
                                  }
                                  File dest = new File(dir, filename);
                                  try (OutputStream out = new FileOutputStream(dest)) {
                                      byte[] buf = new byte[65536];
                                      int len;
                                      while ((len = in.read(buf)) > 0) {
                                          out.write(buf, 0, len);
                                      }
                                  }
                                  MediaScannerConnection.scanFile(
                                      getContext(),
                                      new String[]{dest.getAbsolutePath()},
                                      new String[]{mimeType},
                                      null
                                  );
                                  JSObject ret = new JSObject();
                                  ret.put("uri", Uri.fromFile(dest).toString());
                                  ret.put("location", "Galeri HP · Movies/ReelsCutter/" + filename);
                                  call.resolve(ret);
                              }
                          }
                      } catch (Exception e) {
                          call.reject("Gagal menyimpan ke Galeri: " + e.getMessage(), e);
                      }
                  }

                  @PluginMethod
                  public void shareToFacebookReels(PluginCall call) {
                      String uriStr = call.getString("uri");
                      String mimeType = call.getString("mimeType", "video/mp4");
                      String caption = call.getString("caption", "");

                      if (uriStr == null || uriStr.isEmpty()) {
                          call.reject("URI video kosong.");
                          return;
                      }

                      try {
                          if (caption != null && !caption.isEmpty()) {
                              ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                              if (cm != null) {
                                  cm.setPrimaryClip(ClipData.newPlainText("ReelsCutter SEO", caption));
                              }
                          }

                          Uri parsed = Uri.parse(uriStr);
                          Uri contentUri = parsed;
                          if ("file".equals(parsed.getScheme()) && parsed.getPath() != null) {
                              File srcFile = new File(parsed.getPath());
                              contentUri = FileProvider.getUriForFile(
                                  getContext(),
                                  getContext().getPackageName() + ".fileprovider",
                                  srcFile
                              );
                          }

                          PackageManager pm = getContext().getPackageManager();
                          String[] fbPackages = new String[]{"com.facebook.katana", "com.facebook.lite"};
                          for (String pkg : fbPackages) {
                              Intent probe = new Intent(Intent.ACTION_SEND);
                              probe.setType(mimeType);
                              probe.setPackage(pkg);
                              List<ResolveInfo> matches = pm.queryIntentActivities(probe, 0);
                              if (matches != null && !matches.isEmpty()) {
                                  ResolveInfo reelsMatch = null;
                                  for (ResolveInfo ri : matches) {
                                      String actName = ri.activityInfo != null && ri.activityInfo.name != null
                                          ? ri.activityInfo.name.toLowerCase(Locale.ROOT)
                                          : "";
                                      String label = ri.loadLabel(pm) != null
                                          ? ri.loadLabel(pm).toString().toLowerCase(Locale.ROOT)
                                          : "";
                                      if (actName.contains("reel") || label.contains("reel")) {
                                          reelsMatch = ri;
                                          break;
                                      }
                                  }

                                  Intent sendIntent = new Intent(Intent.ACTION_SEND);
                                  sendIntent.setType(mimeType);
                                  sendIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                                  if (caption != null && !caption.isEmpty()) {
                                      sendIntent.putExtra(Intent.EXTRA_TEXT, caption);
                                  }
                                  sendIntent.setPackage(pkg);
                                  sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                                  getContext().grantUriPermission(pkg, contentUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);

                                  if (reelsMatch != null && reelsMatch.activityInfo != null) {
                                      sendIntent.setComponent(new ComponentName(
                                          reelsMatch.activityInfo.packageName,
                                          reelsMatch.activityInfo.name
                                      ));
                                      getContext().startActivity(sendIntent);
                                      JSObject ret = new JSObject();
                                      ret.put("launched", "facebook-reels");
                                      ret.put("activity", reelsMatch.activityInfo.name);
                                      call.resolve(ret);
                                      return;
                                  }

                                  if (matches.size() == 1) {
                                      getContext().startActivity(sendIntent);
                                      JSObject ret = new JSObject();
                                      ret.put("launched", "facebook-app");
                                      ret.put("activity", matches.get(0).activityInfo != null ? matches.get(0).activityInfo.name : pkg);
                                      call.resolve(ret);
                                      return;
                                  }

                                  Intent chooser = Intent.createChooser(sendIntent, "Pilih Reels di Facebook");
                                  chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                  getContext().startActivity(chooser);
                                  JSObject ret = new JSObject();
                                  ret.put("launched", "facebook-menu");
                                  call.resolve(ret);
                                  return;
                              }
                          }

                          Intent sysIntent = new Intent(Intent.ACTION_SEND);
                          sysIntent.setType(mimeType);
                          sysIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                          if (caption != null && !caption.isEmpty()) {
                              sysIntent.putExtra(Intent.EXTRA_TEXT, caption);
                          }
                          sysIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                          Intent chooser = Intent.createChooser(sysIntent, "Pilih Facebook → Reels");
                          chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                          getContext().startActivity(chooser);
                          JSObject ret = new JSObject();
                          ret.put("launched", "system-chooser");
                          call.resolve(ret);
                      } catch (Exception e) {
                          call.reject("Gagal membuka Upload Facebook Reels: " + e.getMessage(), e);
                      }
                  }
              }
          """)
          with open(os.path.join(java_dir, "MediaSavePlugin.java"), "w", encoding="utf-8") as f:
              f.write(media_save_java)

          main_act = textwrap.dedent("""\\
              package com.limopancer.reelscutter;

              import android.os.Bundle;
              import com.getcapacitor.BridgeActivity;

              public class MainActivity extends BridgeActivity {
                  @Override
                  public void onCreate(Bundle savedInstanceState) {
                      registerPlugin(MediaSavePlugin.class);
                      super.onCreate(savedInstanceState);
                  }
              }
          """)
          with open(os.path.join(java_dir, "MainActivity.java"), "w", encoding="utf-8") as f:
              f.write(main_act)
          PYEOF

      - name: Build newfixapk Debug APK with Gradle
        run: |
          cd android
          chmod +x gradlew
          ./gradlew assembleDebug
          cp app/build/outputs/apk/debug/app-debug.apk app/build/outputs/apk/debug/newfixapk.apk

      - name: Upload newfixapk Artifact
        uses: actions/upload-artifact@v4
        with:
          name: newfixapk
          path: android/app/build/outputs/apk/debug/newfixapk.apk
`;

export default function AdminPanel({
  adminToken,
  initialTab = 'licenses',
  onAdminAuthenticated,
  onAdminLogout,
  onOpenStudioAsAdmin,
}: AdminPanelProps) {
  const [authStatus, setAuthStatus] = useState<{
    needsSetup: boolean;
    envOverride: boolean;
  } | null>(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  // Dashboard state
  const [activeTab, setActiveTab] = useState<'licenses' | 'integration' | 'export'>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [licenses, setLicenses] = useState<LicenseRecord[]>([]);
  const [stats, setStats] = useState({
    totalLicenses: 0,
    activeLicenses: 0,
    boundDevices: 0,
    jobsToday: 0,
  });
  const [integration, setIntegration] = useState<IntegrationConfigView | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [daysModalLic, setDaysModalLic] = useState<LicenseRecord | null>(null);
  const [daysModalInput, setDaysModalInput] = useState(30);

  // Filter & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'expired' | 'suspended'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create License Form
  const [customKey, setCustomKey] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerContact, setCustomerContact] = useState('');
  const [plan, setPlan] = useState<LicensePlan>('monthly');
  const [durationDays, setDurationDays] = useState(30);
  const [dailyLimit, setDailyLimit] = useState(20);
  const [batchCount, setBatchCount] = useState(1);
  const [notes, setNotes] = useState('');
  const [creating, setCreating] = useState(false);

  // Integration & Contact Settings Form
  const [intMode, setIntMode] = useState<'local' | 'remote'>('local');
  const [remoteVerifyUrl, setRemoteVerifyUrl] = useState('');
  const [remoteApiKey, setRemoteApiKey] = useState('');
  const [webhookCallbackUrl, setWebhookCallbackUrl] = useState('');
  const [portalUrlInput, setPortalUrlInput] = useState('https://limopancer.com');
  const [contactWhatsappInput, setContactWhatsappInput] = useState('');
  const [contactTiktokInput, setContactTiktokInput] = useState('');
  const [announcementInput, setAnnouncementInput] = useState('');
  const [revealedNewIntKey, setRevealedNewIntKey] = useState<string | null>(null);
  const [savingInt, setSavingInt] = useState(false);
  const [intError, setIntError] = useState<string | null>(null);
  const [testApiOutput, setTestApiOutput] = useState<string | null>(null);
  const [exportingTarget, setExportingTarget] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [apkLicenseUrlInput, setApkLicenseUrlInput] = useState<string>(
    'https://limopancer.com/reels/api.php'
  );
  const [apkServerUrlInput, setApkServerUrlInput] = useState<string>('');

  useEffect(() => {
    void (async () => {
      try {
        const resp = await fetch(apiUrl('/api/admin/auth-status'));
        if (resp.ok) {
          const data = (await resp.json()) as { needsSetup: boolean; envOverride: boolean };
          setAuthStatus(data);
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  const fetchOverview = useCallback(async () => {
    if (!adminToken) return;
    setLoadingOverview(true);
    try {
      const resp = await fetch(apiUrl('/api/admin/overview'), {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (resp.status === 401) {
        onAdminLogout();
        return;
      }
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        stats: typeof stats;
        licenses: LicenseRecord[];
        integration: IntegrationConfigView;
      };
      setStats(data.stats);
      setLicenses(data.licenses);
      setIntegration(data.integration);
      setIntMode(data.integration.mode);
      setRemoteVerifyUrl(data.integration.remoteVerifyUrl);
      setWebhookCallbackUrl(data.integration.webhookCallbackUrl);
      setPortalUrlInput(data.integration.portalUrl || 'https://limopancer.com');
      setContactWhatsappInput(data.integration.contactWhatsapp || '');
      setContactTiktokInput(data.integration.contactTiktok || '');
      setAnnouncementInput(data.integration.announcement || '');
    } finally {
      setLoadingOverview(false);
    }
  }, [adminToken, onAdminLogout]);

  useEffect(() => {
    if (adminToken) {
      void fetchOverview();
    }
  }, [adminToken, fetchOverview]);

  const handleAdminAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!passcodeInput.trim()) {
      setAuthError('Masukkan password admin.');
      return;
    }
    setAuthLoading(true);
    try {
      let currentNeedsSetup = Boolean(authStatus?.needsSetup);
      if (!authStatus) {
        try {
          const stResp = await fetch(apiUrl('/api/admin/auth-status'));
          if (stResp.ok) {
            const stData = (await stResp.json()) as { needsSetup: boolean; envOverride: boolean };
            setAuthStatus(stData);
            currentNeedsSetup = Boolean(stData.needsSetup);
          }
        } catch {
          // fallback to login
        }
      }
      const endpoint = currentNeedsSetup ? '/api/admin/claim-setup' : '/api/admin/login';
      const resp = await fetch(apiUrl(endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput.trim() }),
      });
      const data = (await resp.json()) as { token?: string; error?: string };
      if (!resp.ok || !data.token) {
        setAuthError(data.error || 'Autentikasi gagal.');
        return;
      }
      setPasscodeInput('');
      onAdminAuthenticated(data.token);
    } catch {
      setAuthError('Gagal menghubungi server.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleCopy = async (text: string, markerId: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // fallback ignored
    }
    setCopiedId(markerId);
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === markerId ? null : curr));
    }, 2000);
  };

  const handleCreateLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setCreating(true);
    setActionBanner(null);
    setActionError(null);
    const cleanedCustom = customKey.trim().toUpperCase();
    try {
      const resp = await fetch(apiUrl('/api/admin/licenses'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          customerName: customerName.trim() || (cleanedCustom ? `Pemilik ${cleanedCustom}` : 'Penyewa ReelsCutter'),
          customerContact: customerContact.trim(),
          customKey: cleanedCustom || undefined,
          plan,
          durationDays,
          dailyLimit,
          count: cleanedCustom ? 1 : batchCount,
          notes: notes.trim(),
        }),
      });
      const data = (await resp.json()) as { licenses?: LicenseRecord[]; error?: string };
      if (!resp.ok || !data.licenses) {
        setActionError(data.error || 'Gagal membuat kunci lisensi.');
        return;
      }
      setCustomKey('');
      setCustomerName('');
      setCustomerContact('');
      setNotes('');
      setActionBanner(
        `${data.licenses.length} kunci lisensi aktif berhasil dibuat: ${data.licenses[0].key}`
      );
      await fetchOverview();
    } catch {
      setActionError('Gagal terhubung ke server saat membuat lisensi.');
    } finally {
      setCreating(false);
    }
  };

  const handleApplyOwnerPreset = () => {
    setCustomKey('OWNER');
    setCustomerName('Owner ReelsCutter');
    setPlan('yearly');
    setDurationDays(3650);
    setDailyLimit(0);
    setBatchCount(1);
    setNotes('Akses Penuh Owner');
    setActionError(null);
  };

  const handleLicenseAction = async (
    id: string,
    type: 'extend' | 'set-days' | 'reset-device' | 'suspend' | 'activate' | 'revoke',
    extraDays?: number
  ) => {
    if (!adminToken) return;
    setActionError(null);
    setActionBanner(null);
    const resp = await fetch(apiUrl(`/api/admin/licenses/${id}`), {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ type, extraDays }),
    });
    const data = (await resp.json().catch(() => ({}))) as { error?: string };
    if (resp.ok) {
      setActionBanner(
        type === 'reset-device'
          ? 'Kunci perangkat direset. User dapat mengaktifkan ulang di perangkat baru.'
          : type === 'extend'
            ? `Masa sewa diperpanjang +${extraDays || 30} hari.`
            : type === 'set-days'
              ? `Batas waktu lisensi diatur menjadi ${extraDays || 30} hari.`
              : 'Status lisensi diperbarui.'
      );
      await fetchOverview();
    } else {
      setActionError(data.error || 'Gagal memperbarui status lisensi.');
    }
  };

  const handleDeleteLicense = async (id: string) => {
    if (!adminToken) return;
    setActionError(null);
    const resp = await fetch(apiUrl(`/api/admin/licenses/${id}`), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (resp.ok) {
      setActionBanner('Kunci lisensi berhasil dihapus.');
      await fetchOverview();
    } else {
      setActionError('Gagal menghapus kunci lisensi.');
    }
  };

  const handleSaveIntegration = async (regenerateKey = false) => {
    if (!adminToken) return;
    setSavingInt(true);
    setIntError(null);
    try {
      const resp = await fetch(apiUrl('/api/admin/integration'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          mode: intMode,
          remoteVerifyUrl: remoteVerifyUrl.trim(),
          remoteApiKey: remoteApiKey.trim() || undefined,
          webhookCallbackUrl: webhookCallbackUrl.trim(),
          portalUrl: portalUrlInput.trim(),
          contactWhatsapp: contactWhatsappInput.trim(),
          contactTiktok: contactTiktokInput.trim(),
          announcement: announcementInput.trim(),
          regenerateKey,
        }),
      });
      const data = (await resp.json()) as {
        config?: IntegrationConfigView;
        newlyGeneratedKey?: string;
        error?: string;
      };
      if (!resp.ok || !data.config) {
        setIntError(data.error || 'Gagal menyimpan pengaturan integrasi.');
        return;
      }
      setIntegration(data.config);
      setRemoteApiKey('');
      if (data.newlyGeneratedKey) {
        setRevealedNewIntKey(data.newlyGeneratedKey);
      }
      setActionBanner('Pengaturan integrasi & kontak sewa lisensi berhasil disimpan.');
    } catch {
      setIntError('Gagal menghubungi server.');
    } finally {
      setSavingInt(false);
    }
  };

  const buildExportQueryParams = (target: 'hosting' | 'github-apk' | 'portal'): URLSearchParams => {
    const params = new URLSearchParams({ target });
    if (target === 'github-apk') {
      if (apkLicenseUrlInput.trim()) {
        params.set('licenseUrl', apkLicenseUrlInput.trim());
      }
      if (apkServerUrlInput.trim()) {
        params.set('serverUrl', apkServerUrlInput.trim());
      }
    }
    return params;
  };

  const verifyZipBytes = (bytes: Uint8Array, expectedLengthHeader: string | null): void => {
    if (bytes.byteLength < 64) {
      throw new Error(
        'File ZIP kosong atau rusak. Muat ulang halaman lalu coba unduh ulang.'
      );
    }
    if (expectedLengthHeader) {
      const expected = Number(expectedLengthHeader);
      if (Number.isFinite(expected) && expected > 0 && bytes.byteLength !== expected) {
        throw new Error(
          `Unduhan ZIP terpotong (${bytes.byteLength} dari ${expected} byte). Silakan gunakan tombol "Unduh Langsung".`
        );
      }
    }
    if (
      bytes[0] !== 0x50 ||
      bytes[1] !== 0x4b ||
      bytes[2] !== 0x03 ||
      bytes[3] !== 0x04
    ) {
      throw new Error(
        'Respons server bukan arsip ZIP valid (kemungkinan sesi habis atau terblokir proxy). Silakan login ulang admin.'
      );
    }
    const scanStart = Math.max(0, bytes.byteLength - 65558);
    let hasEocd = false;
    for (let i = bytes.byteLength - 22; i >= scanStart; i--) {
      if (
        bytes[i] === 0x50 &&
        bytes[i + 1] === 0x4b &&
        bytes[i + 2] === 0x05 &&
        bytes[i + 3] === 0x06
      ) {
        hasEocd = true;
        break;
      }
    }
    if (!hasEocd) {
      throw new Error(
        'Struktur ZIP tidak lengkap (End-of-Central-Directory tidak ditemukan). Gunakan tombol "Unduh Langsung" di bawah.'
      );
    }
  };

  const handleDownloadExportZip = async (
    target: 'hosting' | 'github-apk' | 'portal',
    defaultFilename: string
  ) => {
    if (!adminToken) return;
    setExportError(null);
    setExportingTarget(target);
    try {
      const params = buildExportQueryParams(target);
      const resp = await fetch(apiUrl(`/api/admin/export-package?${params.toString()}`), {
        headers: { Authorization: `Bearer ${adminToken}` },
        cache: 'no-store',
      });
      if (!resp.ok) {
        let msg = `Gagal membuat ZIP (${resp.status}).`;
        try {
          const j = (await resp.json()) as { error?: string };
          if (j.error) msg = j.error;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('application/json')) {
        throw new Error(
          'Server mengembalikan halaman HTML/JSON bukan file ZIP. Silakan muat ulang halaman dan masuk ulang sebagai admin.'
        );
      }
      const ab = await resp.arrayBuffer();
      const bytes = new Uint8Array(ab);
      verifyZipBytes(bytes, resp.headers.get('content-length'));

      const blob = new Blob([bytes], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = defaultFilename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 120000);

      const kbLabel =
        bytes.byteLength >= 1024 * 1024
          ? `${(bytes.byteLength / (1024 * 1024)).toFixed(2)} MB`
          : `${(bytes.byteLength / 1024).toFixed(1)} KB`;
      setActionBanner(
        `Paket ${defaultFilename} (${kbLabel} · struktur ZIP terverifikasi valid) berhasil diunduh.`
      );
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Gagal mengekspor paket ZIP.');
    } finally {
      setExportingTarget(null);
    }
  };

  const handleDirectBrowserDownload = async (
    target: 'hosting' | 'github-apk' | 'portal',
    defaultFilename: string
  ) => {
    if (!adminToken) return;
    setExportError(null);
    setExportingTarget(`direct:${target}`);
    try {
      const resp = await fetch(apiUrl('/api/admin/export-ticket'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = (await resp.json().catch(() => ({}))) as { ticket?: string; error?: string };
      if (!resp.ok || !data.ticket) {
        throw new Error(data.error || 'Gagal membuat tautan unduhan langsung.');
      }
      const params = buildExportQueryParams(target);
      params.set('dlTicket', data.ticket);
      const directUrl = apiUrl(`/api/admin/export-package?${params.toString()}`);
      const a = document.createElement('a');
      a.href = directUrl;
      a.download = defaultFilename;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setActionBanner(`Unduhan langsung ${defaultFilename} dimulai lewat browser.`);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Gagal memulai unduhan langsung.');
    } finally {
      setExportingTarget(null);
    }
  };

  const handleTestIssueEndpoint = async () => {
    if (!revealedNewIntKey) {
      setTestApiOutput(
        'Klik "Buat Ulang Key Integrasi" terlebih dahulu untuk melihat kunci aktif, lalu jalankan uji coba.'
      );
      return;
    }
    try {
      const resp = await fetch(apiUrl('/api/integration/licenses/issue'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Integration-Key': revealedNewIntKey,
        },
        body: JSON.stringify({
          customerName: 'Tes Webhook limopancer.com',
          customerContact: '08123456789',
          plan: 'monthly',
          durationDays: 30,
          dailyLimit: 25,
          orderId: `LP-${Date.now().toString().slice(-6)}`,
        }),
      });
      const data = await resp.json();
      setTestApiOutput(JSON.stringify(data, null, 2));
      await fetchOverview();
    } catch {
      setTestApiOutput('Gagal menghubungi endpoint integrasi.');
    }
  };

  const filteredLicenses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return licenses.filter((lic) => {
      if (statusFilter !== 'all' && lic.status !== statusFilter) return false;
      if (!q) return true;
      return (
        lic.key.toLowerCase().includes(q) ||
        lic.customerName.toLowerCase().includes(q) ||
        (lic.customerContact || '').toLowerCase().includes(q) ||
        (lic.boundDeviceLabel || '').toLowerCase().includes(q)
      );
    });
  }, [licenses, searchQuery, statusFilter]);

  // --- Render Auth Screen if not logged in as Admin ---
  if (!adminToken) {
    return (
      <div className="max-w-md mx-auto px-6 py-16">
        <div className="bg-white border border-slate-200 rounded-xl p-8">
          <p className="text-xs font-medium text-slate-500 mb-1.5">
            Panel Admin · limopancer.com/reels/
          </p>
          <h1 className="font-display text-xl font-bold text-slate-900">
            {authStatus?.needsSetup
              ? 'Atur Password Admin Pertama Kali'
              : 'Masuk Panel Admin Sewa Lisensi'}
          </h1>
          <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
            {authStatus?.needsSetup
              ? 'Belum ada password admin tersimpan. Buat password baru (min. 6 karakter) untuk mengunci panel admin dan mengelola kunci lisensi.'
              : 'Masukkan password admin untuk mengelola penyewa, masa aktif kunci, reset perangkat (1 User 1 Key), dan integrasi limopancer.com/reels/.'}
          </p>

          <form onSubmit={handleAdminAuthSubmit} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="admin-passcode"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                {authStatus?.needsSetup ? 'Buat Password Admin Baru' : 'Password Admin'}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="admin-passcode"
                  type="password"
                  value={passcodeInput}
                  onChange={(e) => {
                    setPasscodeInput(e.target.value);
                    setAuthError(null);
                  }}
                  placeholder="Minimal 6 karakter"
                  className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                />
              </div>
            </div>

            {authError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{authError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
            >
              {authLoading
                ? 'Memproses...'
                : authStatus?.needsSetup
                  ? 'Simpan Password & Buka Panel'
                  : 'Masuk Panel Admin'}
            </button>
          </form>

          <div className="mt-5 p-3.5 bg-blue-50 border border-blue-200 rounded-lg text-[11px] text-blue-900 space-y-1.5">
            <div className="font-semibold flex items-center gap-1.5">
              <FolderArchive className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>File ZIP Hosting &amp; GitHub APK Tersedia Setelah Login Admin:</span>
            </div>
            <ul className="space-y-0.5 text-blue-800 font-mono">
              <li>1. newfixapk-github.zip (Build → newfixapk.apk)</li>
              <li>2. newfixpanel.zip (Upload ke limopancer.com/reels/)</li>
              <li>3. ReelsCutter-Hosting-FullStack.zip (Opsional Node.js)</li>
            </ul>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1320px] mx-auto px-6 py-8 space-y-8">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500 mb-1">
            Panel Admin Sewa Lisensi · limopancer.com/reels/
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Manajemen Lisensi (1 User 1 Key) &amp; Integrasi
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('export')}
            className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
          >
            <FolderArchive className="w-3.5 h-3.5" />
            <span>Unduh ZIP Hosting &amp; APK</span>
          </button>
          <button
            type="button"
            onClick={onOpenStudioAsAdmin}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer transition-colors whitespace-nowrap"
          >
            Buka Studio Video (Mode Admin)
          </button>
          <button
            type="button"
            onClick={() => void fetchOverview()}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
            <span>Segarkan</span>
          </button>
          <button
            type="button"
            onClick={onAdminLogout}
            className="px-3 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg cursor-pointer whitespace-nowrap"
          >
            Keluar Admin
          </button>
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs text-slate-500">Total Kunci Lisensi</div>
          <div className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
            {stats.totalLicenses}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Lisensi Aktif</div>
          <div className="mt-1 font-display text-2xl font-bold text-emerald-700 tabular-nums">
            {stats.activeLicenses}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Perangkat Terikat (1 User 1 Key)</div>
          <div className="mt-1 font-display text-2xl font-bold text-blue-700 tabular-nums">
            {stats.boundDevices}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Video Diproses Hari Ini</div>
          <div className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
            {stats.jobsToday}
          </div>
        </div>
      </div>

      {actionError && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs font-medium text-red-800 flex items-center justify-between gap-4 shadow-xs">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-red-700 hover:underline cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {actionBanner && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-medium text-emerald-900 flex items-center justify-between gap-4 shadow-xs">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{actionBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="text-emerald-700 hover:underline cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('licenses')}
          className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'licenses'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Kelola Penyewa &amp; Kunci Lisensi
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('integration')}
          className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'integration'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          WA, TikTok, Pengumuman &amp; API
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('export')}
          className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'export'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Unduh ZIP Hosting &amp; GitHub APK
        </button>
      </div>

      {activeTab === 'licenses' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Issue New Rental License */}
          <form
            onSubmit={handleCreateLicense}
            className="lg:col-span-4 bg-white border border-slate-200 rounded-xl shadow-xs p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-blue-600" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Terbitkan Lisensi Baru
                </h2>
              </div>
              <button
                type="button"
                onClick={handleApplyOwnerPreset}
                className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Sparkles className="w-3 h-3" />
                <span>Preset OWNER</span>
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="custom-key" className="block text-xs font-medium text-slate-700">
                  Kode Lisensi (Manual / Acak)
                </label>
                {customKey && (
                  <button
                    type="button"
                    onClick={() => setCustomKey('')}
                    className="text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    Pakai Acak
                  </button>
                )}
              </div>
              <input
                id="custom-key"
                type="text"
                maxLength={40}
                value={customKey}
                onChange={(e) => {
                  const cleaned = e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
                  setCustomKey(cleaned);
                  if (cleaned) setBatchCount(1);
                }}
                placeholder="Kosongkan = acak · atau ketik misal: OWNER"
                className="w-full px-3 py-2 text-sm font-mono uppercase bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 focus:bg-white"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Ketik kode sendiri seperti <span className="font-mono font-semibold text-slate-700">OWNER</span> atau <span className="font-mono font-semibold text-slate-700">VIP-01</span>, atau kosongkan untuk kode acak.
              </p>
            </div>

            <div>
              <label htmlFor="cust-name" className="block text-xs font-medium text-slate-700 mb-1">
                Nama Penyewa / Pemilik
              </label>
              <input
                id="cust-name"
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Contoh: Owner / Budi Santoso"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label
                htmlFor="cust-contact"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                WhatsApp / Email Penyewa (Opsional)
              </label>
              <input
                id="cust-contact"
                type="text"
                value={customerContact}
                onChange={(e) => setCustomerContact(e.target.value)}
                placeholder="0812xxxx / email@domain.com"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label htmlFor="plan-select" className="block text-xs font-medium text-slate-700 mb-1">
                Paket Sewa
              </label>
              <select
                id="plan-select"
                value={plan}
                onChange={(e) => {
                  const nextPlan = e.target.value as LicensePlan;
                  setPlan(nextPlan);
                  const found = PLAN_OPTIONS.find((p) => p.id === nextPlan);
                  if (found) setDurationDays(found.defaultDays);
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              >
                {PLAN_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="dur-days" className="block text-xs font-medium text-slate-700 mb-1">
                  Durasi (Hari)
                </label>
                <input
                  id="dur-days"
                  type="number"
                  min={1}
                  max={3650}
                  value={durationDays}
                  onChange={(e) => setDurationDays(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label
                  htmlFor="daily-limit"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Kuota/Hari
                </label>
                <input
                  id="daily-limit"
                  type="number"
                  min={0}
                  max={1000}
                  value={dailyLimit}
                  onChange={(e) => setDailyLimit(Number(e.target.value))}
                  title="0 = Unlimited"
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label
                  htmlFor="batch-count"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Jumlah Key
                </label>
                <input
                  id="batch-count"
                  type="number"
                  min={1}
                  max={20}
                  disabled={Boolean(customKey.trim())}
                  value={customKey.trim() ? 1 : batchCount}
                  onChange={(e) => setBatchCount(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white disabled:bg-slate-100 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              Kuota/Hari = <span className="font-mono">0</span> berarti unlimited. Kunci langsung
              berstatus <strong>Aktif</strong> dan siap dipakai login di APK/web.
            </p>

            <div>
              <label htmlFor="lic-notes" className="block text-xs font-medium text-slate-700 mb-1">
                Catatan Order (Opsional)
              </label>
              <input
                id="lic-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Transfer BCA / Order #104"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <button
              type="submit"
              disabled={creating}
              className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              <span>
                {creating
                  ? 'Menerbitkan...'
                  : customKey.trim()
                    ? `Buat Key "${customKey.trim()}"`
                    : 'Buat Kunci Lisensi'}
              </span>
            </button>
          </form>

          {/* Right: License Table */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'all', label: 'Semua' },
                    { id: 'active', label: 'Aktif' },
                    { id: 'expired', label: 'Habis' },
                    { id: 'suspended', label: 'Ditangguhkan' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                      statusFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari kode lisensi, nama, perangkat..."
                className="w-full sm:w-64 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            {filteredLicenses.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                      <th className="py-2.5 px-5">Kunci Lisensi &amp; Penyewa</th>
                      <th className="py-2.5 px-3">Masa Sewa</th>
                      <th className="py-2.5 px-3">Perangkat (1 Key)</th>
                      <th className="py-2.5 px-3 text-right">Kuota</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-5 text-right">Kelola</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {filteredLicenses.map((lic) => {
                      const remainingDays = lic.expiresAt
                        ? Math.max(
                            0,
                            Math.ceil(
                              (new Date(lic.expiresAt).getTime() - Date.now()) / 86400000
                            )
                          )
                        : lic.durationDays;
                      const waText = `Halo ${lic.customerName}, berikut lisensi ReelsCutter (limopancer.com/reels/) Anda:\nKode Lisensi: ${lic.key}\nMasa Aktif: ${lic.durationDays} Hari (1 User 1 Key)`;

                      return (
                        <tr key={lic.id} className="hover:bg-slate-50">
                          <td className="py-3 px-5">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold text-slate-900">
                                {lic.key}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleCopy(lic.key, `key:${lic.id}`)}
                                title="Salin Kode Lisensi"
                                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                              >
                                {copiedId === `key:${lic.id}` ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                            <div className="text-slate-700 font-medium mt-0.5">
                              {lic.customerName}
                              {lic.customerContact ? ` · ${lic.customerContact}` : ''}
                            </div>
                            {lic.notes && (
                              <div className="text-[11px] text-slate-400 mt-0.5">{lic.notes}</div>
                            )}
                          </td>
                          <td className="py-3 px-3 tabular-nums whitespace-nowrap">
                            <div className="font-medium text-slate-900">
                              {lic.activatedAt
                                ? `${remainingDays} hari tersisa`
                                : `Siap dipakai · ${lic.durationDays} hari`}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {lic.expiresAt
                                ? `s/d ${new Date(lic.expiresAt).toLocaleDateString('id-ID')}`
                                : 'Masa aktif hitung saat login APK'}
                            </div>
                          </td>
                          <td className="py-3 px-3 max-w-[160px]">
                            {lic.boundDeviceId ? (
                              <div className="flex items-center gap-1.5 text-slate-700">
                                <Smartphone className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                                <span className="truncate">{lic.boundDeviceLabel || 'Terkunci'}</span>
                              </div>
                            ) : (
                              <span className="text-slate-400">Belum terikat</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {lic.usageCountToday}/{lic.dailyLimit === 0 ? '∞' : lic.dailyLimit}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap font-medium">
                            {lic.status === 'active' ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-700">
                                Aktif
                              </span>
                            ) : lic.status === 'suspended' ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
                                Ditangguhkan
                              </span>
                            ) : lic.status === 'expired' ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-600">
                                Kedaluwarsa
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-red-50 border border-red-200 text-[11px] font-semibold text-red-700">
                                Dicabut
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleCopy(waText, `wa:${lic.id}`)}
                                className="px-2 py-1 text-[11px] font-medium border border-slate-200 rounded bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                              >
                                {copiedId === `wa:${lic.id}` ? 'Tersalin' : 'Info WA'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleLicenseAction(lic.id, 'extend', 30)}
                                className="px-2 py-1 text-[11px] font-medium border border-slate-200 rounded bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                              >
                                +30h
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDaysModalLic(lic);
                                  setDaysModalInput(lic.durationDays || 30);
                                }}
                                className="px-2 py-1 text-[11px] font-medium border border-blue-200 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 cursor-pointer"
                              >
                                Atur Hari
                              </button>
                              {lic.boundDeviceId && (
                                <button
                                  type="button"
                                  onClick={() => void handleLicenseAction(lic.id, 'reset-device')}
                                  className="px-2 py-1 text-[11px] font-medium border border-blue-200 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 cursor-pointer"
                                >
                                  Reset HP/PC
                                </button>
                              )}
                              {lic.status === 'active' ? (
                                <button
                                  type="button"
                                  onClick={() => void handleLicenseAction(lic.id, 'suspend')}
                                  className="px-2 py-1 text-[11px] font-medium border border-amber-200 rounded bg-amber-50 hover:bg-amber-100 text-amber-800 cursor-pointer"
                                >
                                  Bekukan
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleLicenseAction(lic.id, 'activate')}
                                  className="px-2 py-1 text-[11px] font-medium border border-emerald-200 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 cursor-pointer"
                                >
                                  Aktifkan
                                </button>
                              )}
                              <button
                                type="button"
                                aria-label="Hapus lisensi"
                                onClick={() => void handleDeleteLicense(lic.id)}
                                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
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
            ) : (
              <div className="px-6 py-12 text-center text-xs text-slate-500">
                Belum ada kunci lisensi yang sesuai. Terbitkan kunci sewa pertama di panel sebelah
                kiri.
              </div>
            )}
          </div>
        </div>
      ) : activeTab === 'integration' ? (
        /* TAB 2: Two-Way Integration & Rental Contacts */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Mode & Remote Verification */}
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center gap-2">
              <Webhook className="w-4 h-4 text-blue-600" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Koneksi Aplikasi ↔ Panel Admin limopancer.com/reels/
              </h2>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setIntMode('local')}
                className={`p-3 text-left rounded-lg border cursor-pointer transition-colors ${
                  intMode === 'local'
                    ? 'bg-blue-50 border-blue-600 text-blue-950'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-semibold">Mode Server Lokal (Mandiri)</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Aplikasi &amp; Panel Admin berjalan di server ini sekaligus.
                </div>
              </button>
              <button
                type="button"
                onClick={() => setIntMode('remote')}
                className={`p-3 text-left rounded-lg border cursor-pointer transition-colors ${
                  intMode === 'remote'
                    ? 'bg-blue-50 border-blue-600 text-blue-950'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-semibold">Mode Pusat (Remote API)</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Client memverifikasi lisensi langsung ke limopancer.com/reels/.
                </div>
              </button>
            </div>

            <div>
              <label
                htmlFor="remote-verify-url"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Endpoint Verifikasi Pusat (HTTPS)
              </label>
              <input
                id="remote-verify-url"
                type="url"
                value={remoteVerifyUrl}
                onChange={(e) => setRemoteVerifyUrl(e.target.value)}
                placeholder="https://limopancer.com/reels/api/integration/licenses/verify"
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label
                htmlFor="remote-api-key"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                API Key Server Pusat{' '}
                {integration?.remoteApiKeyConfigured ? '(Sudah tersimpan)' : '(Opsional)'}
              </label>
              <input
                id="remote-api-key"
                type="password"
                value={remoteApiKey}
                onChange={(e) => setRemoteApiKey(e.target.value)}
                placeholder={
                  integration?.remoteApiKeyConfigured
                    ? 'Biarkan kosong jika tidak mengubah'
                    : 'Tempel LP-INT-... dari server pusat'
                }
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label
                htmlFor="webhook-callback-url"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Webhook Notifikasi ke limopancer.com/reels/ (Opsional, HTTPS)
              </label>
              <input
                id="webhook-callback-url"
                type="url"
                value={webhookCallbackUrl}
                onChange={(e) => setWebhookCallbackUrl(e.target.value)}
                placeholder="https://limopancer.com/reels/api/webhook/license-activated"
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>

            <div className="pt-3 border-t border-slate-200 space-y-3">
              <h3 className="text-xs font-semibold text-slate-900">
                Pengaturan Kontak Admin &amp; Pengumuman ke User
              </h3>
              <div>
                <label
                  htmlFor="contact-wa"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Nomor / Link WhatsApp Admin
                </label>
                <input
                  id="contact-wa"
                  type="text"
                  value={contactWhatsappInput}
                  onChange={(e) => setContactWhatsappInput(e.target.value)}
                  placeholder="6281234567890 atau https://wa.me/6281234567890"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="contact-tiktok"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Username / Link TikTok Admin
                  </label>
                  <input
                    id="contact-tiktok"
                    type="text"
                    value={contactTiktokInput}
                    onChange={(e) => setContactTiktokInput(e.target.value)}
                    placeholder="@limopancer atau https://www.tiktok.com/@limopancer"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label
                    htmlFor="portal-url"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Website Utama
                  </label>
                  <input
                    id="portal-url"
                    type="url"
                    value={portalUrlInput}
                    onChange={(e) => setPortalUrlInput(e.target.value)}
                    placeholder="https://limopancer.com"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label
                  htmlFor="user-announcement"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Pengumuman ke User (Kosongkan untuk sembunyikan)
                </label>
                <textarea
                  id="user-announcement"
                  rows={3}
                  maxLength={400}
                  value={announcementInput}
                  onChange={(e) => setAnnouncementInput(e.target.value)}
                  placeholder="Contoh: Promo sewa lisensi mingguan & bulanan! Hubungi WhatsApp admin untuk perpanjangan."
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg resize-y"
                />
              </div>
            </div>

            {intError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{intError}</span>
              </div>
            )}

            <button
              type="button"
              disabled={savingInt}
              onClick={() => void handleSaveIntegration(false)}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer transition-colors"
            >
              {savingInt ? 'Menyimpan...' : 'Simpan Pengaturan Koneksi'}
            </button>
          </div>

          {/* Right: Outbound API Key & Endpoints for limopancer.com/reels/ */}
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  API Integrasi untuk limopancer.com/reels/
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Gunakan API ini agar sistem pembayaran/web di limopancer.com otomatis menerbitkan
                  dan memverifikasi lisensi.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleSaveIntegration(true)}
                className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Buat Ulang Key</span>
              </button>
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
              <div className="text-[11px] font-medium text-slate-500">
                Header: <span className="font-mono text-slate-800">X-Integration-Key</span>
              </div>
              <div className="font-mono text-xs text-slate-900 break-all">
                {revealedNewIntKey || integration?.integrationKeyPreview || 'LP-INT-••••'}
              </div>
              {revealedNewIntKey && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-amber-700 font-medium">
                    Salin key ini sekarang — tidak akan ditampilkan utuh lagi setelah halaman ditutup.
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy(revealedNewIntKey, 'intkey')}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded cursor-pointer shrink-0"
                  >
                    {copiedId === 'intkey' ? 'Tersalin' : 'Salin Key'}
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="font-mono font-semibold text-slate-900">
                  POST /api/integration/licenses/issue
                </div>
                <p className="text-slate-600 mt-1">
                  Terbitkan lisensi otomatis saat order sewa dibayar di limopancer.com/reels/. Body:{' '}
                  <span className="font-mono">
                    {`{"customerName":"...","plan":"monthly","durationDays":30,"dailyLimit":20}`}
                  </span>
                </p>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="font-mono font-semibold text-slate-900">
                  POST /api/integration/licenses/verify
                </div>
                <p className="text-slate-600 mt-1">
                  Verifikasi kunci 1 User 1 Key dari aplikasi client lain. Body:{' '}
                  <span className="font-mono">
                    {`{"licenseKey":"RC-...","deviceId":"...","deviceLabel":"..."}`}
                  </span>
                </p>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="font-mono font-semibold text-slate-900">
                  POST /api/integration/licenses/action
                </div>
                <p className="text-slate-600 mt-1">
                  Perpanjang, reset perangkat, bekukan, atau cabut lisensi jarak jauh. Body:{' '}
                  <span className="font-mono">
                    {`{"licenseKey":"RC-...","action":"extend|reset-device|suspend|revoke","extraDays":30}`}
                  </span>
                </p>
              </div>
            </div>

            <div className="pt-1">
              <button
                type="button"
                onClick={() => void handleTestIssueEndpoint()}
                className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg cursor-pointer"
              >
                Uji Terbitkan Lisensi via API Integrasi
              </button>
              {testApiOutput && (
                <pre className="mt-3 p-3 bg-slate-950 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto">
                  {testApiOutput}
                </pre>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* TAB 3: Export ZIP Packages for Hosting (with CSS) & GitHub -> Android APK */
        <div className="space-y-6">
          {exportError && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{exportError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Package 1: newfixapk GitHub -> Android APK */}
            <div className="bg-white border-2 border-blue-600 rounded-xl p-6 flex flex-col justify-between space-y-5">
              <div>
                <div className="flex items-center gap-2 text-blue-600 text-xs font-semibold">
                  <Smartphone className="w-4 h-4" />
                  <span>1. Paket GitHub → Build newfixapk.apk</span>
                </div>
                <h2 className="font-display text-base font-bold text-slate-900 mt-2">
                  newfixapk-github.zip
                </h2>
                <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                  Upload ke GitHub untuk menghasilkan file{' '}
                  <span className="font-mono font-semibold">newfixapk.apk</span> yang berjalan lokal
                  (tanpa error 404 Page Not Found) dan langsung terhubung ke{' '}
                  <span className="font-mono">limopancer.com/reels/</span>.
                </p>

                <div className="mt-3 space-y-2.5">
                  <div>
                    <label
                      htmlFor="apk-license-url"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      URL Panel Admin Lisensi (newfixpanel):
                    </label>
                    <input
                      id="apk-license-url"
                      type="url"
                      value={apkLicenseUrlInput}
                      onChange={(e) => setApkLicenseUrlInput(e.target.value)}
                      placeholder="https://limopancer.com/reels/api.php"
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-900"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="apk-server-url"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      URL Server Video Node.js (Opsional):
                    </label>
                    <input
                      id="apk-server-url"
                      type="url"
                      value={apkServerUrlInput}
                      onChange={(e) => setApkServerUrlInput(e.target.value)}
                      placeholder="Kosongkan jika proses video langsung di HP"
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-900"
                    />
                  </div>
                </div>

                <ul className="mt-3 space-y-1 text-[11px] text-slate-500">
                  <li>· Artifact Actions bernama <span className="font-mono">newfixapk</span> (<span className="font-mono">newfixapk.apk</span>)</li>
                  <li>· Memuat aset lokal <span className="font-mono">dist/</span> (bebas error 404 server)</li>
                  <li>· Tampilan user tetap bersih tanpa menu Admin/ZIP</li>
                </ul>
              </div>
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={Boolean(exportingTarget)}
                  onClick={() =>
                    void handleDownloadExportZip('github-apk', 'newfixapk-github.zip')
                  }
                  className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {exportingTarget === 'github-apk'
                      ? 'Menyiapkan newfixapk-github.zip...'
                      : 'Unduh newfixapk-github.zip'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(exportingTarget)}
                  onClick={() =>
                    void handleDirectBrowserDownload('github-apk', 'newfixapk-github.zip')
                  }
                  className="w-full py-1.5 px-3 text-[11px] font-medium text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-lg cursor-pointer transition-colors"
                >
                  {exportingTarget === 'direct:github-apk'
                    ? 'Membuka tautan unduhan...'
                    : 'Unduh Langsung (Alternatif Browser)'}
                </button>
              </div>
            </div>

            {/* Package 2: newfixpanel.zip -> limopancer.com/reels/ */}
            <div className="bg-white border-2 border-emerald-600 rounded-xl p-6 flex flex-col justify-between space-y-5">
              <div>
                <div className="flex items-center gap-2 text-emerald-700 text-xs font-semibold">
                  <FolderArchive className="w-4 h-4" />
                  <span>2. Panel Admin limopancer.com/reels/</span>
                </div>
                <h2 className="font-display text-base font-bold text-slate-900 mt-2">
                  newfixpanel.zip
                </h2>
                <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                  Tinggal upload &amp; extract ke <span className="font-mono">public_html/reels/</span> tanpa setting hosting apapun.
                  Sudah lengkap API aktivasi key, cek batas waktu, hapus key, reset HP, WA, TikTok, dan pengumuman ke <span className="font-mono">newfixapk</span>.
                </p>
                <ul className="mt-3 space-y-1 text-[11px] text-slate-500">
                  <li>· Lengkap HTML + <span className="font-mono">style.css</span> + JS + <span className="font-mono">api.php</span> + <span className="font-mono">.htaccess</span></li>
                  <li>· Tanpa database MySQL &amp; tanpa Node.js (otomatis simpan JSON aman)</li>
                  <li>· Hanya minta Sandi Admin saat buka <span className="font-mono">limopancer.com/reels/</span></li>
                </ul>
              </div>
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={Boolean(exportingTarget)}
                  onClick={() =>
                    void handleDownloadExportZip('portal', 'newfixpanel.zip')
                  }
                  className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {exportingTarget === 'portal'
                      ? 'Menyiapkan newfixpanel.zip...'
                      : 'Unduh newfixpanel.zip'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(exportingTarget)}
                  onClick={() =>
                    void handleDirectBrowserDownload('portal', 'newfixpanel.zip')
                  }
                  className="w-full py-1.5 px-3 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 border border-emerald-200 rounded-lg cursor-pointer transition-colors"
                >
                  {exportingTarget === 'direct:portal'
                    ? 'Membuka tautan unduhan...'
                    : 'Unduh Langsung (Alternatif Browser)'}
                </button>
              </div>
            </div>

            {/* Package 3: Hosting Full-Stack (Opsional Node.js) */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-5">
              <div>
                <div className="flex items-center gap-2 text-slate-700 text-xs font-semibold">
                  <FolderArchive className="w-4 h-4" />
                  <span>3. Paket Hosting Node.js (Opsional)</span>
                </div>
                <h2 className="font-display text-base font-bold text-slate-900 mt-2">
                  ReelsCutter-Hosting-FullStack.zip
                </h2>
                <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                  Khusus jika Anda menyewa VPS / cPanel Node.js untuk menjalankan downloader tautan Facebook &amp; FFmpeg di server terpisah.
                </p>
                <ul className="mt-3 space-y-1 text-[11px] text-slate-500">
                  <li>· Folder <span className="font-mono">dist/assets/*.css</span> sudah ter-compile</li>
                  <li>· Termasuk panduan deploy <span className="font-mono">README-HOSTING.txt</span></li>
                  <li>· Membutuhkan Node.js 20+ &amp; FFmpeg di server</li>
                </ul>
              </div>
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={Boolean(exportingTarget)}
                  onClick={() =>
                    void handleDownloadExportZip('hosting', 'ReelsCutter-Hosting-FullStack.zip')
                  }
                  className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {exportingTarget === 'hosting'
                      ? 'Menyiapkan ZIP Hosting...'
                      : 'Unduh ZIP Hosting (Opsional)'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(exportingTarget)}
                  onClick={() =>
                    void handleDirectBrowserDownload('hosting', 'ReelsCutter-Hosting-FullStack.zip')
                  }
                  className="w-full py-1.5 px-3 text-[11px] font-medium text-slate-700 hover:bg-slate-50 border border-slate-200 rounded-lg cursor-pointer transition-colors"
                >
                  {exportingTarget === 'direct:hosting'
                    ? 'Membuka tautan unduhan...'
                    : 'Unduh Langsung (Alternatif Browser)'}
                </button>
              </div>
            </div>
          </div>

          <div className="bg-slate-900 text-slate-100 rounded-xl p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-bold text-white">
                  Folder <span className="font-mono">.github</span> Ditolak / Gagal Upload Lewat Web GitHub?
                </h3>
                <p className="text-xs text-slate-300 mt-1">
                  GitHub web sering memblokir upload langsung folder <span className="font-mono">.github</span>.
                  Upload semua file lain dulu, lalu di GitHub klik <strong>Add file → Create new file</strong>,
                  isi nama file persis <span className="font-mono text-blue-300">.github/workflows/build-apk.yml</span>,
                  dan tempel isi script ini:
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleCopy(BUILD_APK_WORKFLOW_YML, 'wf-yml')}
                className="px-3.5 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-lg inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                {copiedId === 'wf-yml' ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Isi build-apk.yml Tersalin!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Salin Isi build-apk.yml</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {daysModalLic && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-lg p-6 space-y-4">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">
                Atur Batas Waktu Key
              </h3>
              <p className="text-xs text-slate-600 mt-1">
                Kunci: <strong className="font-mono">{daysModalLic.key}</strong> ({daysModalLic.customerName})
              </p>
            </div>
            <div>
              <label htmlFor="modal-days-input" className="block text-xs font-medium text-slate-700 mb-1">
                Durasi Masa Aktif Baru (Hari)
              </label>
              <input
                id="modal-days-input"
                type="number"
                min={1}
                max={3650}
                value={daysModalInput}
                onChange={(e) => setDaysModalInput(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDaysModalLic(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = daysModalLic.id;
                  const days = Math.max(1, Math.min(3650, Math.round(daysModalInput || 30)));
                  setDaysModalLic(null);
                  void handleLicenseAction(id, 'set-days', days);
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
              >
                Simpan Batas Waktu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
