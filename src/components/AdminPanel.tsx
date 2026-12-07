import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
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
  SlidersHorizontal,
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
                  "android.permission.ACCESS_NETWORK_STATE",
                  "android.permission.READ_EXTERNAL_STORAGE",
                  "android.permission.WRITE_EXTERNAL_STORAGE",
                  "android.permission.READ_MEDIA_VIDEO",
                  "android.permission.WAKE_LOCK",
                  "android.permission.ACCESS_WIFI_STATE",
                  "android.permission.FOREGROUND_SERVICE",
                  "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
                  "android.permission.POST_NOTIFICATIONS",
                  "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
              ]
              for p in perms:
                  if p not in xml:
                      extra = ' android:maxSdkVersion="32"' if p == "android.permission.WRITE_EXTERNAL_STORAGE" else ""
                      xml = xml.replace("<application", f'<uses-permission android:name="{p}"{extra} />\\n    <application', 1)
              if "usesCleartextTraffic" not in xml:
                  xml = xml.replace("<application", '<application android:usesCleartextTraffic="true" android:requestLegacyExternalStorage="true" android:largeHeap="true" android:alwaysRetainTaskState="true"', 1)
              if "ReelsCutterForegroundService" not in xml:
                  service_xml = (
                      '        <service\\n'
                      '            android:name=".ReelsCutterForegroundService"\\n'
                      '            android:exported="false"\\n'
                      '            android:stopWithTask="false"\\n'
                      '            android:foregroundServiceType="dataSync" />\\n'
                      '    </application>'
                  )
                  xml = xml.replace("    </application>", service_xml, 1)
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

          fg_service_java = textwrap.dedent("""\\
              package com.limopancer.reelscutter;

              import android.app.Notification;
              import android.app.NotificationChannel;
              import android.app.NotificationManager;
              import android.app.PendingIntent;
              import android.app.Service;
              import android.content.Context;
              import android.content.Intent;
              import android.content.SharedPreferences;
              import android.content.pm.ServiceInfo;
              import android.net.wifi.WifiManager;
              import android.os.Build;
              import android.os.IBinder;
              import android.os.PowerManager;
              import androidx.core.app.NotificationCompat;

              public class ReelsCutterForegroundService extends Service {
                  public static final String CHANNEL_ID = "reelscutter_bg_channel";
                  public static final int NOTIFICATION_ID = 4091;
                  public static final String PREFS_NAME = "reelscutter_daemon_prefs";
                  public static final String PREF_DAEMON_PINNED = "daemon_pinned";
                  public static final String ACTION_START_OR_UPDATE = "com.limopancer.reelscutter.BG_UPDATE";
                  public static final String ACTION_STOP = "com.limopancer.reelscutter.BG_STOP";
                  public static final String ACTION_DAEMON_ON = "com.limopancer.reelscutter.DAEMON_ON";
                  public static final String ACTION_DAEMON_OFF = "com.limopancer.reelscutter.DAEMON_OFF";
                  public static final String EXTRA_TITLE = "title";
                  public static final String EXTRA_TEXT = "text";
                  public static final String EXTRA_PROGRESS = "progress";

                  private static volatile boolean daemonPinned = true;
                  private static volatile boolean prefsLoaded = false;
                  private static volatile boolean serviceActive = false;
                  private static volatile int activeTaskCount = 0;

                  private PowerManager.WakeLock wakeLock;
                  private WifiManager.WifiLock wifiLock;
                  private boolean foregroundStarted = false;

                  public static boolean initDaemonFromPrefs(Context context) {
                      if (!prefsLoaded && context != null) {
                          try {
                              Context appCtx = context.getApplicationContext();
                              SharedPreferences sp = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                              daemonPinned = sp.getBoolean(PREF_DAEMON_PINNED, true);
                              prefsLoaded = true;
                          } catch (Exception ignored) {
                              daemonPinned = true;
                          }
                      }
                      return daemonPinned;
                  }

                  private static void saveDaemonPref(Context context, boolean enabled) {
                      daemonPinned = enabled;
                      prefsLoaded = true;
                      if (context != null) {
                          try {
                              Context appCtx = context.getApplicationContext();
                              appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                                  .edit()
                                  .putBoolean(PREF_DAEMON_PINNED, enabled)
                                  .apply();
                          } catch (Exception ignored) {}
                      }
                  }

                  public static boolean isDaemonPinned() {
                      return daemonPinned;
                  }

                  public static boolean isServiceRunning() {
                      return serviceActive;
                  }

                  public static boolean shouldKeepWebViewAlive() {
                      return daemonPinned || serviceActive || activeTaskCount > 0;
                  }

                  public static void setActiveTaskCount(int count) {
                      activeTaskCount = Math.max(0, count);
                  }

                  public static void setDaemonPinned(Context context, boolean enabled) {
                      Context appCtx = context != null ? context.getApplicationContext() : null;
                      saveDaemonPref(appCtx, enabled);
                      if (appCtx == null) return;
                      if (enabled) {
                          startOrUpdate(
                              appCtx,
                              "ReelsCutter · Mode Latar Belakang Aktif",
                              "Tetap berjalan seperti Termux meski buka aplikasi lain atau layar mati",
                              -1
                          );
                      } else if (activeTaskCount <= 0) {
                          stopService(appCtx);
                      } else {
                          startOrUpdate(
                              appCtx,
                              "ReelsCutter Memproses Video",
                              "Menyelesaikan proses video di latar belakang...",
                              -1
                          );
                      }
                  }

                  public static void startOrUpdate(Context context, String title, String text, int progress) {
                      if (context == null) return;
                      Context appCtx = context.getApplicationContext();
                      try {
                          Intent intent = new Intent(appCtx, ReelsCutterForegroundService.class);
                          intent.setAction(ACTION_START_OR_UPDATE);
                          intent.putExtra(EXTRA_TITLE, title != null ? title : "ReelsCutter Aktif");
                          intent.putExtra(EXTRA_TEXT, text != null ? text : "Memproses video di latar belakang...");
                          intent.putExtra(EXTRA_PROGRESS, progress);
                          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                              appCtx.startForegroundService(intent);
                          } else {
                              appCtx.startService(intent);
                          }
                      } catch (Exception ignored) {
                          // Safe fallback on OEM restrictions
                      }
                  }

                  public static void stopService(Context context) {
                      if (context == null) return;
                      Context appCtx = context.getApplicationContext();
                      initDaemonFromPrefs(appCtx);
                      try {
                          if (daemonPinned || activeTaskCount > 0) {
                              startOrUpdate(
                                  appCtx,
                                  "ReelsCutter · Mode Latar Belakang Aktif",
                                  "Siap di latar belakang seperti Termux · Aman buka aplikasi lain",
                                  -1
                              );
                              return;
                          }
                          appCtx.stopService(new Intent(appCtx, ReelsCutterForegroundService.class));
                      } catch (Exception ignored) {}
                  }

                  private void ensureChannel() {
                      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                          NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                          if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                              NotificationChannel ch = new NotificationChannel(
                                  CHANNEL_ID,
                                  "Proses Video Latar Belakang",
                                  NotificationManager.IMPORTANCE_LOW
                              );
                              ch.setDescription("Menjaga unduhan & pemotongan video tetap berjalan seperti Termux saat aplikasi diminimize");
                              ch.setShowBadge(false);
                              nm.createNotificationChannel(ch);
                          }
                      }
                  }

                  private void acquireLocks() {
                      try {
                          if (wakeLock == null) {
                              PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                              if (pm != null) {
                                  wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ReelsCutter:BgWakeLock");
                                  wakeLock.setReferenceCounted(false);
                              }
                          }
                          if (wakeLock != null && !wakeLock.isHeld()) {
                              wakeLock.acquire(8 * 60 * 60 * 1000L);
                          }
                      } catch (Exception ignored) {}

                      try {
                          if (wifiLock == null) {
                              WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                              if (wm != null) {
                                  int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                                      ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                                      : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                                  wifiLock = wm.createWifiLock(mode, "ReelsCutter:BgWifiLock");
                                  wifiLock.setReferenceCounted(false);
                              }
                          }
                          if (wifiLock != null && !wifiLock.isHeld()) {
                              wifiLock.acquire();
                          }
                      } catch (Exception ignored) {}
                  }

                  private void releaseLocks() {
                      try {
                          if (wakeLock != null && wakeLock.isHeld()) {
                              wakeLock.release();
                          }
                      } catch (Exception ignored) {}
                      try {
                          if (wifiLock != null && wifiLock.isHeld()) {
                              wifiLock.release();
                          }
                      } catch (Exception ignored) {}
                  }

                  private Notification buildNotification(String title, String text, int progress) {
                      Intent openIntent = new Intent(this, MainActivity.class);
                      openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                      int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                          flags |= PendingIntent.FLAG_IMMUTABLE;
                      }
                      PendingIntent pi = PendingIntent.getActivity(this, 0, openIntent, flags);
                      int smallIcon = progress >= 0
                          ? android.R.drawable.stat_sys_download
                          : android.R.drawable.stat_notify_sync;

                      NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                          .setContentTitle(title)
                          .setContentText(text)
                          .setSmallIcon(smallIcon)
                          .setOngoing(true)
                          .setOnlyAlertOnce(true)
                          .setPriority(NotificationCompat.PRIORITY_LOW)
                          .setCategory(NotificationCompat.CATEGORY_SERVICE)
                          .setContentIntent(pi);

                      if (daemonPinned && activeTaskCount <= 0) {
                          Intent stopDaemonIntent = new Intent(this, ReelsCutterForegroundService.class);
                          stopDaemonIntent.setAction(ACTION_DAEMON_OFF);
                          PendingIntent stopPi = PendingIntent.getService(this, 1, stopDaemonIntent, flags);
                          builder.addAction(android.R.drawable.ic_menu_close_clear_cancel, "Matikan BG", stopPi);
                      }

                      if (progress >= 0 && progress <= 100) {
                          builder.setProgress(100, progress, progress == 0);
                      } else {
                          builder.setProgress(0, 0, false);
                      }
                      return builder.build();
                  }

                  private boolean safeStartForeground(Notification notif) {
                      try {
                          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                              startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
                          } else {
                              startForeground(NOTIFICATION_ID, notif);
                          }
                          foregroundStarted = true;
                          return true;
                      } catch (Exception ignored) {
                          return false;
                      }
                  }

                  @Override
                  public void onCreate() {
                      super.onCreate();
                      initDaemonFromPrefs(getApplicationContext());
                      ensureChannel();
                      acquireLocks();
                  }

                  @Override
                  public int onStartCommand(Intent intent, int flags, int startId) {
                      initDaemonFromPrefs(getApplicationContext());
                      String action = intent != null ? intent.getAction() : ACTION_START_OR_UPDATE;
                      if (ACTION_DAEMON_OFF.equals(action)) {
                          saveDaemonPref(getApplicationContext(), false);
                          if (activeTaskCount > 0) {
                              ensureChannel();
                              acquireLocks();
                              Notification n = buildNotification(
                                  "ReelsCutter Memproses Video",
                                  "Menyelesaikan tugas aktif...",
                                  -1
                              );
                              if (!foregroundStarted) {
                                  safeStartForeground(n);
                              } else {
                                  NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                                  if (nm != null) nm.notify(NOTIFICATION_ID, n);
                              }
                              serviceActive = true;
                              return START_STICKY;
                          }
                          action = ACTION_STOP;
                      }

                      if (ACTION_STOP.equals(action)) {
                          if (daemonPinned || activeTaskCount > 0) {
                              ensureChannel();
                              acquireLocks();
                              Notification n = buildNotification(
                                  "ReelsCutter · Mode Latar Belakang Aktif",
                                  activeTaskCount > 0
                                      ? "Menyelesaikan proses video di latar belakang..."
                                      : "Siap di latar belakang seperti Termux · Aman buka aplikasi lain",
                                  -1
                              );
                              if (!foregroundStarted) {
                                  safeStartForeground(n);
                              } else {
                                  NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                                  if (nm != null) nm.notify(NOTIFICATION_ID, n);
                              }
                              serviceActive = true;
                              return START_STICKY;
                          }
                          if (!foregroundStarted) {
                              ensureChannel();
                              safeStartForeground(buildNotification(
                                  "ReelsCutter",
                                  "Menghentikan layanan latar belakang...",
                                  -1
                              ));
                          }
                          releaseLocks();
                          foregroundStarted = false;
                          serviceActive = false;
                          try {
                              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                                  stopForeground(STOP_FOREGROUND_REMOVE);
                              } else {
                                  stopForeground(true);
                              }
                          } catch (Exception ignored) {}
                          stopSelf();
                          return START_NOT_STICKY;
                      }

                      if (ACTION_DAEMON_ON.equals(action)) {
                          saveDaemonPref(getApplicationContext(), true);
                      }

                      ensureChannel();
                      acquireLocks();
                      serviceActive = true;

                      String title = intent != null && intent.getStringExtra(EXTRA_TITLE) != null
                          ? intent.getStringExtra(EXTRA_TITLE)
                          : (daemonPinned ? "ReelsCutter · Mode Latar Belakang Aktif" : "ReelsCutter Berjalan di Latar Belakang");
                      String text = intent != null && intent.getStringExtra(EXTRA_TEXT) != null
                          ? intent.getStringExtra(EXTRA_TEXT)
                          : (daemonPinned ? "Siap di latar belakang seperti Termux · Aman diminimize" : "Memproses video... aman diminimize");
                      int progress = intent != null ? intent.getIntExtra(EXTRA_PROGRESS, -1) : -1;
                      Notification notif = buildNotification(title, text, progress);

                      if (!foregroundStarted) {
                          safeStartForeground(notif);
                      } else {
                          NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                          if (nm != null) {
                              nm.notify(NOTIFICATION_ID, notif);
                          }
                      }
                      return START_STICKY;
                  }

                  @Override
                  public void onTaskRemoved(Intent rootIntent) {
                      if (daemonPinned || activeTaskCount > 0) {
                          ensureChannel();
                          acquireLocks();
                          if (foregroundStarted) {
                              try {
                                  Notification n = buildNotification(
                                      "ReelsCutter · Mode Latar Belakang Aktif",
                                      activeTaskCount > 0
                                          ? "Menjaga proses video tetap berjalan..."
                                          : "Berjalan di latar belakang seperti Termux",
                                      -1
                                  );
                                  NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                                  if (nm != null) {
                                      nm.notify(NOTIFICATION_ID, n);
                                  }
                              } catch (Exception ignored) {}
                          }
                      }
                      super.onTaskRemoved(rootIntent);
                  }

                  // Android 15+ (API 35+) dataSync FGS timeout handler prevents RemoteServiceException crashes
                  public void onTimeout(int startId, int fgsType) {
                      releaseLocks();
                      foregroundStarted = false;
                      serviceActive = false;
                      try {
                          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                              stopForeground(STOP_FOREGROUND_REMOVE);
                          } else {
                              stopForeground(true);
                          }
                      } catch (Exception ignored) {}
                      stopSelf(startId);
                  }

                  @Override
                  public void onDestroy() {
                      releaseLocks();
                      foregroundStarted = false;
                      serviceActive = false;
                      try {
                          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                              stopForeground(STOP_FOREGROUND_REMOVE);
                          } else {
                              stopForeground(true);
                          }
                      } catch (Exception ignored) {}
                      super.onDestroy();
                  }

                  @Override
                  public IBinder onBind(Intent intent) {
                      return null;
                  }
              }
          """)
          with open(os.path.join(java_dir, "ReelsCutterForegroundService.java"), "w", encoding="utf-8") as f:
              f.write(fg_service_java)

          media_save_java = textwrap.dedent("""\\
              package com.limopancer.reelscutter;

              import android.Manifest;
              import android.app.Activity;
              import android.content.ClipData;
              import android.content.ClipboardManager;
              import android.content.ComponentName;
              import android.content.ContentResolver;
              import android.content.ContentValues;
              import android.content.Context;
              import android.content.Intent;
              import android.content.pm.PackageManager;
              import android.content.pm.ResolveInfo;
              import android.database.Cursor;
              import android.media.MediaCodec;
              import android.media.MediaExtractor;
              import android.media.MediaFormat;
              import android.media.MediaMetadataRetriever;
              import android.media.MediaMuxer;
              import android.media.MediaScannerConnection;
              import android.net.ConnectivityManager;
              import android.net.Network;
              import android.net.NetworkCapabilities;
              import android.net.NetworkInfo;
              import android.net.Uri;
              import android.os.Build;
              import android.os.Environment;
              import android.os.PowerManager;
              import android.provider.MediaStore;
              import android.provider.OpenableColumns;
              import android.provider.Settings;
              import androidx.activity.result.ActivityResult;
              import androidx.core.app.ActivityCompat;
              import androidx.core.app.NotificationManagerCompat;
              import androidx.core.content.ContextCompat;
              import androidx.core.content.FileProvider;
              import com.getcapacitor.JSArray;
              import com.getcapacitor.JSObject;
              import com.getcapacitor.Plugin;
              import com.getcapacitor.PluginCall;
              import com.getcapacitor.PluginMethod;
              import com.getcapacitor.annotation.ActivityCallback;
              import com.getcapacitor.annotation.CapacitorPlugin;
              import java.io.BufferedReader;
              import java.io.File;
              import java.io.FileInputStream;
              import java.io.FileOutputStream;
              import java.io.InputStream;
              import java.io.InputStreamReader;
              import java.io.OutputStream;
              import java.net.HttpURLConnection;
              import java.net.URL;
              import java.net.URLEncoder;
              import java.nio.ByteBuffer;
              import java.nio.charset.StandardCharsets;
              import java.util.ArrayList;
              import java.util.List;
              import java.util.Locale;
              import java.util.concurrent.ConcurrentHashMap;
              import java.util.concurrent.ExecutorService;
              import java.util.concurrent.Executors;
              import java.util.concurrent.atomic.AtomicInteger;
              import java.util.regex.Matcher;
              import java.util.regex.Pattern;
              import org.json.JSONObject;

              @CapacitorPlugin(name = "MediaSave")
              public class MediaSavePlugin extends Plugin {
                  private static final ExecutorService CUT_EXECUTOR = Executors.newCachedThreadPool();
                  private static final ConcurrentHashMap<String, CutJobState> CUT_JOBS = new ConcurrentHashMap<>();
                  private static final ConcurrentHashMap<String, DownloadJobState> DOWNLOAD_JOBS = new ConcurrentHashMap<>();
                  private static final AtomicInteger ACTIVE_BG_TASKS = new AtomicInteger(0);
                  private static volatile long lastNotifUpdateMs = 0L;

                  private Context appCtx() {
                      return getContext().getApplicationContext();
                  }

                  private boolean isNetworkAvailable(Context safeCtx) {
                      try {
                          ConnectivityManager cm = (ConnectivityManager) safeCtx.getSystemService(Context.CONNECTIVITY_SERVICE);
                          if (cm == null) return true;
                          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                              Network activeNet = cm.getActiveNetwork();
                              if (activeNet == null) return false;
                              NetworkCapabilities caps = cm.getNetworkCapabilities(activeNet);
                              return caps != null && (
                                  caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                                  || caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                                  || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
                                  || caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                              );
                          } else {
                              NetworkInfo ni = cm.getActiveNetworkInfo();
                              return ni != null && ni.isConnected();
                          }
                      } catch (Exception ignored) {
                          return true;
                      }
                  }

                  private void waitBrieflyForNetwork(Context safeCtx) {
                      for (int i = 0; i < 10; i++) {
                          if (isNetworkAvailable(safeCtx)) return;
                          try { Thread.sleep(1000L); } catch (InterruptedException ignored) { return; }
                      }
                  }

                  private void acquireBgForeground(Context safeCtx, String title, String text, int pct) {
                      int count = ACTIVE_BG_TASKS.incrementAndGet();
                      ReelsCutterForegroundService.setActiveTaskCount(count);
                      lastNotifUpdateMs = System.currentTimeMillis();
                      ReelsCutterForegroundService.startOrUpdate(safeCtx, title, text, pct);
                  }

                  private void updateBgForeground(Context safeCtx, String title, String text, int pct) {
                      long now = System.currentTimeMillis();
                      if (now - lastNotifUpdateMs < 900L && pct < 100) {
                          return;
                      }
                      lastNotifUpdateMs = now;
                      ReelsCutterForegroundService.startOrUpdate(safeCtx, title, text, pct);
                  }

                  private void releaseBgForeground(Context safeCtx) {
                      int rem = ACTIVE_BG_TASKS.decrementAndGet();
                      if (rem <= 0) {
                          ACTIVE_BG_TASKS.set(0);
                          ReelsCutterForegroundService.setActiveTaskCount(0);
                          ReelsCutterForegroundService.stopService(safeCtx);
                      } else {
                          ReelsCutterForegroundService.setActiveTaskCount(rem);
                      }
                  }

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
                      String jobId;
                      String title;
                      String createdAt;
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

                  private static class DownloadJobState {
                      String jobId;
                      String title;
                      String createdAt;
                      volatile String status = "downloading";
                      volatile int progress = 0;
                      volatile long loadedBytes = 0;
                      volatile long totalBytes = 0;
                      volatile String stepLabel = "Mengunduh video Facebook...";
                      volatile String fileUri = null;
                      volatile String error = null;
                  }

                  private void setRetrieverDataSource(Context safeCtx, MediaMetadataRetriever mmr, String uriStr) throws Exception {
                      Uri uri = Uri.parse(uriStr);
                      if ("file".equals(uri.getScheme()) && uri.getPath() != null) {
                          mmr.setDataSource(uri.getPath());
                      } else {
                          mmr.setDataSource(safeCtx, uri);
                      }
                  }

                  private void setExtractorDataSource(Context safeCtx, MediaExtractor ex, String uriStr) throws Exception {
                      Uri uri = Uri.parse(uriStr);
                      if ("file".equals(uri.getScheme()) && uri.getPath() != null) {
                          ex.setDataSource(uri.getPath());
                      } else {
                          ex.setDataSource(safeCtx, uri, null);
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

                  @PluginMethod
                  public void getBackgroundStatus(PluginCall call) {
                      Context ctx = appCtx();
                      ReelsCutterForegroundService.initDaemonFromPrefs(ctx);
                      boolean ignoringBattery = true;
                      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                          try {
                              PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                              ignoringBattery = pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
                          } catch (Exception ignored) {
                              ignoringBattery = false;
                          }
                      }
                      boolean notificationsGranted = true;
                      try {
                          notificationsGranted = NotificationManagerCompat.from(ctx).areNotificationsEnabled();
                          if (Build.VERSION.SDK_INT >= 33) {
                              notificationsGranted = notificationsGranted &&
                                  ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
                          }
                      } catch (Exception ignored) {}

                      JSObject ret = new JSObject();
                      ret.put("daemonEnabled", ReelsCutterForegroundService.isDaemonPinned());
                      ret.put("serviceRunning", ReelsCutterForegroundService.isServiceRunning());
                      ret.put("ignoringBatteryOptimizations", ignoringBattery);
                      ret.put("notificationsGranted", notificationsGranted);
                      call.resolve(ret);
                  }

                  @PluginMethod
                  public void setPersistentBackgroundMode(PluginCall call) {
                      boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
                      ReelsCutterForegroundService.setDaemonPinned(appCtx(), enabled);
                      JSObject ret = new JSObject();
                      ret.put("daemonEnabled", ReelsCutterForegroundService.isDaemonPinned());
                      ret.put("serviceRunning", ReelsCutterForegroundService.isServiceRunning());
                      call.resolve(ret);
                  }

                  @PluginMethod
                  public void requestIgnoreBatteryOptimizations(PluginCall call) {
                      Context ctx = getContext();
                      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                          JSObject ret = new JSObject();
                          ret.put("alreadyIgnored", true);
                          ret.put("requested", false);
                          call.resolve(ret);
                          return;
                      }
                      try {
                          PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                          String pkg = ctx.getPackageName();
                          if (pm != null && pm.isIgnoringBatteryOptimizations(pkg)) {
                              JSObject ret = new JSObject();
                              ret.put("alreadyIgnored", true);
                              ret.put("requested", false);
                              call.resolve(ret);
                              return;
                          }
                          Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                          intent.setData(Uri.parse("package:" + pkg));
                          intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                          try {
                              ctx.startActivity(intent);
                          } catch (Exception e1) {
                              Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                              fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                              ctx.startActivity(fallback);
                          }
                          JSObject ret = new JSObject();
                          ret.put("alreadyIgnored", false);
                          ret.put("requested", true);
                          call.resolve(ret);
                      } catch (Exception e) {
                          call.reject("Gagal membuka pengaturan optimasi baterai: " + e.getMessage(), e);
                      }
                  }

                  @PluginMethod
                  public void requestNotificationPermission(PluginCall call) {
                      if (Build.VERSION.SDK_INT >= 33 && getActivity() != null) {
                          if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                              != PackageManager.PERMISSION_GRANTED) {
                              ActivityCompat.requestPermissions(
                                  getActivity(),
                                  new String[]{Manifest.permission.POST_NOTIFICATIONS},
                                  1043
                              );
                          }
                      }
                      JSObject ret = new JSObject();
                      ret.put("requested", true);
                      call.resolve(ret);
                  }

                  @PluginMethod
                  public void startBackgroundKeepAlive(PluginCall call) {
                      String title = call.getString("title", "ReelsCutter Memproses Video");
                      String text = call.getString("text", "Tetap berjalan saat aplikasi diminimize...");
                      int pct = call.getInt("progress", 0);
                      acquireBgForeground(appCtx(), title, text, pct);
                      JSObject ret = new JSObject();
                      ret.put("active", true);
                      call.resolve(ret);
                  }

                  @PluginMethod
                  public void updateBackgroundKeepAlive(PluginCall call) {
                      String title = call.getString("title", "ReelsCutter Memproses Video");
                      String text = call.getString("text", "Tetap berjalan saat aplikasi diminimize...");
                      int pct = call.getInt("progress", 0);
                      updateBgForeground(appCtx(), title, text, pct);
                      JSObject ret = new JSObject();
                      ret.put("updated", true);
                      call.resolve(ret);
                  }

                  @PluginMethod
                  public void stopBackgroundKeepAlive(PluginCall call) {
                      releaseBgForeground(appCtx());
                      JSObject ret = new JSObject();
                      ret.put("stopped", true);
                      call.resolve(ret);
                  }

                  @PluginMethod
                  public void httpJsonRequest(PluginCall call) {
                      final String urlStr = call.getString("url", "");
                      final String method = call.getString("method", "GET").toUpperCase(Locale.ROOT);
                      final String bodyStr = call.getString("body", "");
                      final String bearer = call.getString("bearer", "");
                      final String licenseHeader = call.getString("licenseToken", "");
                      final String adminHeader = call.getString("adminToken", "");

                      if (urlStr == null || urlStr.isEmpty()) {
                          call.reject("URL permintaan kosong.");
                          return;
                      }

                      final Context safeCtx = appCtx();
                      CUT_EXECUTOR.execute(() -> {
                          HttpURLConnection conn = null;
                          try {
                              waitBrieflyForNetwork(safeCtx);
                              URL u = new URL(urlStr);
                              conn = (HttpURLConnection) u.openConnection();
                              conn.setRequestMethod(method);
                              conn.setConnectTimeout(20000);
                              conn.setReadTimeout(35000);
                              conn.setRequestProperty("Accept", "application/json");
                              if (bearer != null && !bearer.isEmpty()) {
                                  conn.setRequestProperty("Authorization", "Bearer " + bearer);
                              }
                              if (licenseHeader != null && !licenseHeader.isEmpty()) {
                                  conn.setRequestProperty("X-License-Token", licenseHeader);
                              }
                              if (adminHeader != null && !adminHeader.isEmpty()) {
                                  conn.setRequestProperty("X-Admin-Token", adminHeader);
                              }
                              if ("POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method)) {
                                  conn.setDoOutput(true);
                                  conn.setRequestProperty("Content-Type", "application/json");
                                  byte[] out = (bodyStr != null ? bodyStr : "{}").getBytes(StandardCharsets.UTF_8);
                                  try (OutputStream os = conn.getOutputStream()) {
                                      os.write(out);
                                  }
                              }

                              int code = conn.getResponseCode();
                              InputStream is = code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream();
                              StringBuilder sb = new StringBuilder();
                              if (is != null) {
                                  try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                                      String line;
                                      while ((line = br.readLine()) != null) {
                                          sb.append(line);
                                      }
                                  }
                              }
                              String ct = conn.getContentType() != null ? conn.getContentType() : "application/json";
                              JSObject ret = new JSObject();
                              ret.put("status", code);
                              ret.put("contentType", ct);
                              ret.put("body", sb.toString());
                              call.resolve(ret);
                          } catch (Exception e) {
                              call.reject("Permintaan jaringan gagal: " + e.getMessage(), e);
                          } finally {
                              if (conn != null) conn.disconnect();
                          }
                      });
                  }

                  @PluginMethod
                  public void pickVideoFile(PluginCall call) {
                      try {
                          Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                          intent.addCategory(Intent.CATEGORY_OPENABLE);
                          intent.setType("video/*");
                          intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                              "video/mp4",
                              "video/quicktime",
                              "video/webm",
                              "video/x-matroska",
                              "video/*"
                          });
                          intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                          startActivityForResult(call, intent, "onVideoFilePicked");
                      } catch (Exception e) {
                          call.reject("Gagal membuka pemilih file video: " + e.getMessage(), e);
                      }
                  }

                  @ActivityCallback
                  private void onVideoFilePicked(PluginCall call, ActivityResult result) {
                      if (call == null) return;
                      if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
                          JSObject cancelled = new JSObject();
                          cancelled.put("cancelled", true);
                          call.resolve(cancelled);
                          return;
                      }
                      final Uri pickedUri = result.getData().getData();
                      final Context safeCtx = appCtx();
                      boolean persistGranted = false;
                      try {
                          safeCtx.getContentResolver().takePersistableUriPermission(
                              pickedUri,
                              Intent.FLAG_GRANT_READ_URI_PERMISSION
                          );
                          persistGranted = true;
                      } catch (Exception ignored) {
                          persistGranted = false;
                      }
                      final boolean isPersistable = persistGranted;

                      CUT_EXECUTOR.execute(() -> {
                          String displayName = "Video_Lokal.mp4";
                          long sizeBytes = 0L;
                          try (Cursor cursor = safeCtx.getContentResolver().query(pickedUri, null, null, null, null)) {
                              if (cursor != null && cursor.moveToFirst()) {
                                  int nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                                  int sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE);
                                  if (nameIdx >= 0 && cursor.getString(nameIdx) != null) {
                                      displayName = cursor.getString(nameIdx);
                                  }
                                  if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                                      sizeBytes = cursor.getLong(sizeIdx);
                                  }
                              }
                          } catch (Exception ignored) {}

                          Uri effectiveUri = pickedUri;
                          if ("content".equalsIgnoreCase(pickedUri.getScheme()) && !isPersistable) {
                              File pickedDir = new File(safeCtx.getFilesDir(), "ReelsCutterPicked");
                              deleteRecursive(pickedDir);
                              pickedDir.mkdirs();
                              String safeFile = displayName.replaceAll("[^a-zA-Z0-9._-]+", "_");
                              if (safeFile.isEmpty()) safeFile = "picked_video.mp4";
                              File localCopy = new File(pickedDir, System.currentTimeMillis() + "_" + safeFile);
                              try (InputStream in = safeCtx.getContentResolver().openInputStream(pickedUri);
                                   FileOutputStream out = new FileOutputStream(localCopy)) {
                                  if (in != null) {
                                      byte[] copyBuf = new byte[131072];
                                      int len;
                                      while ((len = in.read(copyBuf)) > 0) {
                                          out.write(copyBuf, 0, len);
                                      }
                                      if (localCopy.length() > 0L) {
                                          effectiveUri = Uri.fromFile(localCopy);
                                          sizeBytes = localCopy.length();
                                      } else {
                                          localCopy.delete();
                                      }
                                  }
                              } catch (Exception ignored) {
                                  if (localCopy.exists()) localCopy.delete();
                              }
                          }

                          double durationSec = 0.0;
                          int width = 720;
                          int height = 1280;
                          MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                          MediaExtractor ex = null;
                          try {
                              setRetrieverDataSource(safeCtx, mmr, effectiveUri.toString());
                              long durationMs = parseLongSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION), 0L);
                              width = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH), 720);
                              height = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT), 1280);
                              int rot = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION), 0);
                              if (durationMs <= 0) {
                                  ex = new MediaExtractor();
                                  setExtractorDataSource(safeCtx, ex, effectiveUri.toString());
                                  for (int t = 0; t < ex.getTrackCount(); t++) {
                                      MediaFormat fmt = ex.getTrackFormat(t);
                                      if (fmt.containsKey(MediaFormat.KEY_DURATION)) {
                                          long trackUs = fmt.getLong(MediaFormat.KEY_DURATION);
                                          if (trackUs > durationMs * 1000L) durationMs = trackUs / 1000L;
                                      }
                                  }
                              }
                              if (rot == 90 || rot == 270) {
                                  int tmp = width;
                                  width = height;
                                  height = tmp;
                              }
                              durationSec = durationMs / 1000.0;
                          } catch (Exception ignored) {
                          } finally {
                              try { mmr.release(); } catch (Exception ignored) {}
                              if (ex != null) {
                                  try { ex.release(); } catch (Exception ignored) {}
                              }
                          }

                          JSObject ret = new JSObject();
                          ret.put("cancelled", false);
                          ret.put("uri", effectiveUri.toString());
                          ret.put("name", displayName);
                          ret.put("sizeBytes", sizeBytes);
                          ret.put("durationSec", durationSec);
                          ret.put("width", width > 0 ? width : 720);
                          ret.put("height", height > 0 ? height : 1280);
                          call.resolve(ret);
                      });
                  }

                  private HttpURLConnection openConnectionWithRedirects(
                      String initialUrl,
                      boolean sendAuthHeaders,
                      String token,
                      long downloadedBytes
                  ) throws Exception {
                      String currentUrl = initialUrl;
                      for (int hop = 0; hop < 7; hop++) {
                          URL u = new URL(currentUrl);
                          HttpURLConnection conn = (HttpURLConnection) u.openConnection();
                          conn.setInstanceFollowRedirects(false);
                          conn.setConnectTimeout(25000);
                          conn.setReadTimeout(60000);
                          conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36");
                          conn.setRequestProperty("Accept", "*/*");
                          conn.setRequestProperty("Accept-Encoding", "identity");
                          conn.setRequestProperty("Connection", "keep-alive");
                          if (hop == 0 && sendAuthHeaders && token != null && !token.isEmpty()) {
                              conn.setRequestProperty("Authorization", "Bearer " + token);
                              conn.setRequestProperty("X-License-Token", token);
                          }
                          if (downloadedBytes > 0L) {
                              conn.setRequestProperty("Range", "bytes=" + downloadedBytes + "-");
                          }
                          int code = conn.getResponseCode();
                          if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                              String loc = conn.getHeaderField("Location");
                              conn.disconnect();
                              if (loc == null || loc.trim().isEmpty()) {
                                  throw new Exception("Redirect tujuan video kosong (HTTP " + code + ").");
                              }
                              currentUrl = new URL(u, loc.trim()).toString();
                              continue;
                          }
                          return conn;
                      }
                      throw new Exception("Terlalu banyak pengalihan URL saat mengunduh video.");
                  }

                  private String[] probeFbMediaNative(String probeEndpoint, String facebookUrl, String token) throws Exception {
                      URL u = new URL(probeEndpoint);
                      HttpURLConnection conn = (HttpURLConnection) u.openConnection();
                      conn.setRequestMethod("POST");
                      conn.setConnectTimeout(25000);
                      conn.setReadTimeout(35000);
                      conn.setDoOutput(true);
                      conn.setRequestProperty("Content-Type", "application/json");
                      conn.setRequestProperty("Accept", "application/json");
                      if (token != null && !token.isEmpty()) {
                          conn.setRequestProperty("Authorization", "Bearer " + token);
                          conn.setRequestProperty("X-License-Token", token);
                      }
                      JSONObject reqBody = new JSONObject();
                      reqBody.put("url", facebookUrl);
                      byte[] outBytes = reqBody.toString().getBytes(StandardCharsets.UTF_8);
                      try (OutputStream os = conn.getOutputStream()) {
                          os.write(outBytes);
                      }
                      int code = conn.getResponseCode();
                      InputStream is = code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream();
                      StringBuilder sb = new StringBuilder();
                      if (is != null) {
                          try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                              String line;
                              while ((line = br.readLine()) != null) {
                                  sb.append(line);
                              }
                          }
                      }
                      conn.disconnect();
                      JSONObject json = sb.length() > 0 ? new JSONObject(sb.toString()) : new JSONObject();
                      if (code < 200 || code >= 300) {
                          throw new Exception(json.optString("error", "Gagal membaca tautan Facebook (HTTP " + code + ")."));
                      }
                      String vUrl = json.optString("videoUrl", "");
                      String vTitle = json.optString("title", "Video Facebook Reels");
                      if (vUrl.isEmpty()) {
                          throw new Exception("Stream video Facebook tidak ditemukan atau bersifat privat.");
                      }
                      return new String[]{ vUrl, vTitle };
                  }

                  private long validateVideoFileDurationMs(Context safeCtx, File file) {
                      MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                      MediaExtractor ex = null;
                      try {
                          mmr.setDataSource(file.getAbsolutePath());
                          long durMs = parseLongSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION), 0L);
                          ex = new MediaExtractor();
                          ex.setDataSource(file.getAbsolutePath());
                          int videoTrackIdx = -1;
                          for (int t = 0; t < ex.getTrackCount(); t++) {
                              MediaFormat fmt = ex.getTrackFormat(t);
                              String mime = fmt.getString(MediaFormat.KEY_MIME);
                              if (videoTrackIdx < 0 && mime != null && mime.startsWith("video/")) {
                                  videoTrackIdx = t;
                              }
                              if (fmt.containsKey(MediaFormat.KEY_DURATION)) {
                                  long trackUs = fmt.getLong(MediaFormat.KEY_DURATION);
                                  if (trackUs / 1000L > durMs) durMs = trackUs / 1000L;
                              }
                          }
                          if (durMs <= 0L || videoTrackIdx < 0) return 0L;
                          ex.selectTrack(videoTrackIdx);
                          ByteBuffer probeBuf = ByteBuffer.allocateDirect(512 * 1024);
                          if (durMs > 35_000L) {
                              long targetUs = Math.max(0L, durMs * 1000L - 8_000_000L);
                              ex.seekTo(targetUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC);
                              long endPtsUs = ex.getSampleTime();
                              int sampleBytes = -1;
                              try {
                                  sampleBytes = ex.readSampleData(probeBuf, 0);
                              } catch (IllegalArgumentException smallBuf) {
                                  probeBuf = ByteBuffer.allocateDirect(2 * 1024 * 1024);
                                  sampleBytes = ex.readSampleData(probeBuf, 0);
                              }
                              // Faststart MP4s have full moov duration at byte 0 even if truncated at 4s;
                              // require actual readable video sample near the declared end (allow long GOPs on valid multi-hour files).
                              if (sampleBytes <= 0 || (endPtsUs < (durMs * 500L) && endPtsUs < (durMs * 1000L - 120_000_000L))) {
                                  return 0L;
                              }
                          } else {
                              int sampleBytes = ex.readSampleData(probeBuf, 0);
                              if (sampleBytes <= 0) return 0L;
                          }
                          return durMs;
                      } catch (Exception ignored) {
                          return 0L;
                      } finally {
                          try { mmr.release(); } catch (Exception ignored) {}
                          if (ex != null) {
                              try { ex.release(); } catch (Exception ignored) {}
                          }
                      }
                  }

                  @PluginMethod
                  public void startFbDownloadJob(PluginCall call) {
                      String jobId = call.getString("jobId");
                      final String initProxyUrl = call.getString("proxyUrl", "");
                      final String initDirectUrl = call.getString("directUrl", "");
                      final String proxyBaseUrl = call.getString("proxyBaseUrl", "");
                      final String probeEndpoint = call.getString("probeEndpoint", "");
                      final String facebookUrl = call.getString("facebookUrl", "");
                      final String token = call.getString("token", "");
                      final String initTitle = call.getString("title", "Video Facebook Reels");
                      final String createdAt = call.getString("createdAt", "");
                      final boolean autoStartCut = Boolean.TRUE.equals(call.getBoolean("autoStartCut", false));
                      final boolean autoCut = Boolean.TRUE.equals(call.getBoolean("autoCut", true));
                      final double intervalSecRaw = call.getDouble("intervalSeconds", 900.0);
                      final String initBaseFilename = call.getString("baseFilename", "ReelsCutter_Video");

                      boolean hasInitialUrl = (initProxyUrl != null && !initProxyUrl.isEmpty()) || (initDirectUrl != null && !initDirectUrl.isEmpty());
                      boolean canProbeNative = (probeEndpoint != null && !probeEndpoint.isEmpty() && facebookUrl != null && !facebookUrl.isEmpty());
                      if (jobId == null || jobId.isEmpty() || (!hasInitialUrl && !canProbeNative)) {
                          call.reject("Parameter jobId dan url wajib diisi.");
                          return;
                      }

                      final Context safeCtx = appCtx();
                      DownloadJobState state = new DownloadJobState();
                      state.jobId = jobId;
                      state.title = initTitle;
                      state.createdAt = createdAt;
                      state.status = "downloading";
                      state.stepLabel = hasInitialUrl
                          ? "Mengunduh video FB di latar belakang..."
                          : "Mengambil link video HD Facebook di latar belakang...";
                      DOWNLOAD_JOBS.put(jobId, state);

                      // Start ForegroundService synchronously before background thread & app switch
                      acquireBgForeground(safeCtx, "Mengunduh Video Facebook", state.stepLabel, 0);

                      JSObject startedRet = new JSObject();
                      startedRet.put("started", true);
                      startedRet.put("jobId", jobId);
                      call.resolve(startedRet);

                      CUT_EXECUTOR.execute(() -> {
                          File dlDir = new File(safeCtx.getFilesDir(), "ReelsCutterDownloads");
                          dlDir.mkdirs();
                          File outFile = new File(dlDir, jobId + ".mp4");
                          if (outFile.exists()) {
                              outFile.delete();
                          }

                          String directUrl = initDirectUrl != null ? initDirectUrl : "";
                          String proxyUrl = initProxyUrl != null ? initProxyUrl : "";
                          String effectiveTitle = initTitle;
                          String effectiveBaseFilename = initBaseFilename;
                          long downloaded = 0L;
                          long totalBytes = 0L;
                          int retries = 0;
                          final int MAX_RETRIES = 36;
                          byte[] buf = new byte[65536];

                          try {
                              if (directUrl.isEmpty() && proxyUrl.isEmpty() && canProbeNative) {
                                  String[] probed = null;
                                  Exception lastProbeErr = null;
                                  for (int pAttempt = 0; pAttempt < 4; pAttempt++) {
                                      try {
                                          waitBrieflyForNetwork(safeCtx);
                                          probed = probeFbMediaNative(probeEndpoint, facebookUrl, token);
                                          break;
                                      } catch (Exception pErr) {
                                          lastProbeErr = pErr;
                                          try { Thread.sleep(1000L * (pAttempt + 1)); } catch (InterruptedException ignored) {}
                                      }
                                  }
                                  if (probed == null) {
                                      throw lastProbeErr != null ? lastProbeErr : new Exception("Gagal membaca tautan Facebook.");
                                  }
                                  directUrl = probed[0];
                                  if (probed[1] != null && !probed[1].isEmpty()) {
                                      effectiveTitle = probed[1];
                                      state.title = effectiveTitle;
                                      String cleanTitle = effectiveTitle.replaceAll("[^a-zA-Z0-9_-]+", "_").replaceAll("^_+|_+$", "");
                                      if (!cleanTitle.isEmpty()) {
                                          effectiveBaseFilename = cleanTitle.length() > 48 ? cleanTitle.substring(0, 48) : cleanTitle;
                                      }
                                  }
                                  if (proxyBaseUrl != null && !proxyBaseUrl.isEmpty()) {
                                      String sep = proxyBaseUrl.contains("?") ? "&" : "?";
                                      proxyUrl = proxyBaseUrl + sep + "url=" + URLEncoder.encode(directUrl, "UTF-8")
                                          + (token != null && !token.isEmpty() ? "&token=" + URLEncoder.encode(token, "UTF-8") : "");
                                  }
                                  state.stepLabel = "Mengunduh video FB di latar belakang...";
                                  updateBgForeground(safeCtx, "Mengunduh Video Facebook", state.stepLabel, 4);
                              }

                              boolean hasDirect = !directUrl.isEmpty();
                              boolean hasProxy = !proxyUrl.isEmpty();
                              boolean useDirect = hasDirect;
                              boolean switchedOnce = false;
                              boolean refreshedOnce = false;
                              final Pattern crPattern = Pattern.compile("bytes\\\\\\\\s+(\\\\\\\\d+)-(\\\\\\\\d+)/(\\\\\\\\d+|\\\\\\\\*)", Pattern.CASE_INSENSITIVE);

                              while (true) {
                                  String targetUrl = (useDirect && hasDirect) ? directUrl : (hasProxy ? proxyUrl : directUrl);
                                  HttpURLConnection conn = null;
                                  try {
                                      conn = openConnectionWithRedirects(targetUrl, !useDirect, token, downloaded);
                                      int code = conn.getResponseCode();
                                      String ct = conn.getContentType() != null ? conn.getContentType().toLowerCase(Locale.ROOT) : "";

                                      if ((code >= 400 || ct.contains("application/json") || ct.contains("text/html")) && !(code == 416 && totalBytes > 0L && downloaded >= totalBytes)) {
                                          if (!switchedOnce && ((useDirect && hasProxy) || (!useDirect && hasDirect))) {
                                              switchedOnce = true;
                                              useDirect = !useDirect;
                                              conn.disconnect();
                                              continue;
                                          }
                                          // Refresh signed FB CDN URL if link expired mid-download on multi-hour videos (403/410)
                                          if ((code == 403 || code == 410 || code == 404) && !refreshedOnce && canProbeNative) {
                                              refreshedOnce = true;
                                              switchedOnce = false;
                                              conn.disconnect();
                                              String[] refreshed = probeFbMediaNative(probeEndpoint, facebookUrl, token);
                                              directUrl = refreshed[0];
                                              hasDirect = !directUrl.isEmpty();
                                              if (proxyBaseUrl != null && !proxyBaseUrl.isEmpty() && hasDirect) {
                                                  String sep = proxyBaseUrl.contains("?") ? "&" : "?";
                                                  proxyUrl = proxyBaseUrl + sep + "url=" + URLEncoder.encode(directUrl, "UTF-8")
                                                      + (token != null && !token.isEmpty() ? "&token=" + URLEncoder.encode(token, "UTF-8") : "");
                                                  hasProxy = true;
                                              }
                                              useDirect = hasDirect;
                                              continue;
                                          }
                                          switchedOnce = false;
                                          throw new Exception("Gagal mengunduh video Facebook (HTTP " + code + ").");
                                      }
                                      switchedOnce = false;
                                      refreshedOnce = false;

                                      if (code == 416 && totalBytes > 0L && downloaded >= totalBytes) {
                                          conn.disconnect();
                                          break;
                                      }

                                      if (code < 200 || code >= 300) {
                                          throw new Exception("Gagal mengunduh video Facebook (HTTP " + code + ").");
                                      }

                                      boolean isPartial = (code == 206);
                                      long skipRemaining = (!isPartial && downloaded > 0L) ? downloaded : 0L;
                                      if (isPartial) {
                                          String cr = conn.getHeaderField("Content-Range");
                                          if (cr != null) {
                                              Matcher m = crPattern.matcher(cr.trim());
                                              if (m.find()) {
                                                  long rangeStart = parseLongSafe(m.group(1), downloaded);
                                                  if (rangeStart > downloaded) {
                                                      conn.disconnect();
                                                      throw new Exception("Offset Content-Range melompat saat melanjutkan unduhan.");
                                                  }
                                                  if (rangeStart < downloaded) {
                                                      skipRemaining = downloaded - rangeStart;
                                                  }
                                                  String totStr = m.group(3);
                                                  if (totStr != null && !"*".equals(totStr)) {
                                                      long parsedTotal = parseLongSafe(totStr, 0L);
                                                      if (parsedTotal > 0L) totalBytes = parsedTotal;
                                                  }
                                              }
                                          }
                                      } else {
                                          long cl = conn.getContentLengthLong();
                                          if (cl > 0L && downloaded == 0L) {
                                              totalBytes = cl;
                                          }
                                      }

                                      boolean append = (downloaded > 0L);
                                      try (InputStream in = conn.getInputStream();
                                           FileOutputStream fos = new FileOutputStream(outFile, append)) {
                                          int n;
                                          while ((n = in.read(buf)) != -1) {
                                              if (skipRemaining > 0L) {
                                                  if (n <= skipRemaining) {
                                                      skipRemaining -= n;
                                                      continue;
                                                  } else {
                                                      int startOff = (int) skipRemaining;
                                                      int writeLen = n - startOff;
                                                      skipRemaining = 0L;
                                                      fos.write(buf, startOff, writeLen);
                                                      downloaded += writeLen;
                                                  }
                                              } else {
                                                  fos.write(buf, 0, n);
                                                  downloaded += n;
                                              }
                                              retries = 0;
                                              state.loadedBytes = downloaded;
                                              state.totalBytes = totalBytes;
                                              double mb = downloaded / (1024.0 * 1024.0);
                                              if (totalBytes > 0L) {
                                                  int pct = (int) Math.min(99L, Math.max(1L, (downloaded * 100L) / totalBytes));
                                                  state.progress = pct;
                                                  state.stepLabel = String.format(Locale.US, "Mengunduh video FB (%d%% · %.1f / %.1f MB)...", pct, mb, totalBytes / (1024.0 * 1024.0));
                                              } else {
                                                  state.progress = (int) Math.min(95L, Math.round(95.0 * (1.0 - Math.exp(-mb / 12.0))));
                                                  state.stepLabel = String.format(Locale.US, "Mengunduh video FB (%.1f MB tersimpan)...", mb);
                                              }
                                              updateBgForeground(safeCtx, "Mengunduh Video Facebook", state.stepLabel, state.progress);
                                          }
                                      }

                                      if (totalBytes > 0L && downloaded >= totalBytes) {
                                          break;
                                      }
                                      if (totalBytes <= 0L && downloaded > 0L) {
                                          long validDurMs = validateVideoFileDurationMs(safeCtx, outFile);
                                          if (validDurMs > 0L) {
                                              break;
                                          }
                                          throw new Exception("Unduhan belum utuh (stream terputus sebelum selesai).");
                                      }
                                      throw new Exception("Stream terputus sebelum unduhan selesai.");
                                  } catch (Exception loopErr) {
                                      retries++;
                                      if (retries <= MAX_RETRIES) {
                                          if (useDirect && hasProxy && (retries % 3 == 0)) {
                                              useDirect = false;
                                          } else if (!useDirect && hasDirect) {
                                              useDirect = true;
                                          }
                                          waitBrieflyForNetwork(safeCtx);
                                          double mbSaved = downloaded / (1024.0 * 1024.0);
                                          if (retries >= 2) {
                                              state.stepLabel = String.format(Locale.US, "Melanjutkan unduhan otomatis (%.1f MB tersimpan, percobaan %d)...", mbSaved, retries);
                                              updateBgForeground(safeCtx, "Mengunduh Video Facebook", state.stepLabel, state.progress);
                                          }
                                          long waitMs = Math.min(4000L, 650L * retries);
                                          try { Thread.sleep(waitMs); } catch (InterruptedException ignored) {}
                                          continue;
                                      }
                                      throw loopErr;
                                  } finally {
                                      if (conn != null) {
                                          conn.disconnect();
                                      }
                                  }
                              }

                              if (!outFile.exists() || outFile.length() == 0L) {
                                  throw new Exception("File unduhan kosong. Coba ulangi atau gunakan Upload Lokal.");
                              }

                              state.loadedBytes = outFile.length();
                              state.totalBytes = Math.max(totalBytes, outFile.length());
                              String downloadedUri = Uri.fromFile(outFile).toString();
                              state.fileUri = downloadedUri;
                              state.progress = 100;
                              state.stepLabel = String.format(Locale.US, "Unduhan selesai (%.1f MB) · Mempersiapkan pemotongan...", outFile.length() / (1024.0 * 1024.0));

                              if (autoStartCut) {
                                  CutJobState cutState = new CutJobState();
                                  cutState.jobId = jobId;
                                  cutState.title = effectiveTitle;
                                  cutState.createdAt = createdAt;
                                  cutState.stepLabel = "Memulai pemotongan video di latar belakang...";
                                  CUT_JOBS.put(jobId, cutState);
                                  state.status = "completed";
                                  try {
                                      runCutJobInternal(safeCtx, cutState, downloadedUri, intervalSecRaw, autoCut, effectiveBaseFilename);
                                  } finally {
                                      DOWNLOAD_JOBS.remove(jobId);
                                      if (outFile.exists()) {
                                          outFile.delete();
                                      }
                                  }
                              } else {
                                  state.status = "completed";
                              }
                          } catch (Exception e) {
                              state.error = e.getMessage() != null ? e.getMessage() : "Gagal mengunduh video Facebook.";
                              state.status = "error";
                          } finally {
                              releaseBgForeground(safeCtx);
                          }
                      });
                  }

                  @PluginMethod
                  public void getFbDownloadProgress(PluginCall call) {
                      String jobId = call.getString("jobId");
                      DownloadJobState state = jobId != null ? DOWNLOAD_JOBS.get(jobId) : null;
                      CutJobState cutState = jobId != null ? CUT_JOBS.get(jobId) : null;
                      if (state == null) {
                          if (cutState != null) {
                              JSObject handoff = new JSObject();
                              handoff.put("jobId", cutState.jobId);
                              handoff.put("title", cutState.title);
                              handoff.put("createdAt", cutState.createdAt);
                              handoff.put("status", "completed");
                              handoff.put("progress", 100);
                              handoff.put("loadedBytes", 0L);
                              handoff.put("totalBytes", 0L);
                              handoff.put("stepLabel", cutState.stepLabel);
                              handoff.put("cutAlreadyStarted", true);
                              call.resolve(handoff);
                              return;
                          }
                          call.reject("Job unduhan tidak ditemukan.");
                          return;
                      }
                      JSObject ret = new JSObject();
                      ret.put("jobId", state.jobId);
                      ret.put("title", state.title);
                      ret.put("createdAt", state.createdAt);
                      ret.put("status", state.status);
                      ret.put("progress", state.progress);
                      ret.put("loadedBytes", state.loadedBytes);
                      ret.put("totalBytes", state.totalBytes);
                      ret.put("stepLabel", state.stepLabel);
                      ret.put("cutAlreadyStarted", cutState != null);
                      if (state.fileUri != null) {
                          ret.put("fileUri", state.fileUri);
                      }
                      if (state.error != null) {
                          ret.put("error", state.error);
                      }
                      call.resolve(ret);
                  }

                  @PluginMethod
                  public void cleanupDownloadJob(PluginCall call) {
                      String jobId = call.getString("jobId");
                      if (jobId != null && !jobId.isEmpty()) {
                          DOWNLOAD_JOBS.remove(jobId);
                          Context ctx = appCtx();
                          File outFile = new File(ctx.getFilesDir(), "ReelsCutterDownloads/" + jobId + ".mp4");
                          if (outFile.exists()) {
                              outFile.delete();
                          }
                          File oldCacheFile = new File(ctx.getCacheDir(), "ReelsCutterDownloads/" + jobId + ".mp4");
                          if (oldCacheFile.exists()) {
                              oldCacheFile.delete();
                          }
                      }
                      JSObject ret = new JSObject();
                      ret.put("cleaned", true);
                      call.resolve(ret);
                  }

                  @PluginMethod
                  public void getActiveBackgroundJobs(PluginCall call) {
                      JSObject ret = new JSObject();
                      JSArray dlArr = new JSArray();
                      for (DownloadJobState st : DOWNLOAD_JOBS.values()) {
                          JSObject o = new JSObject();
                          o.put("jobId", st.jobId);
                          o.put("title", st.title);
                          o.put("createdAt", st.createdAt);
                          o.put("status", st.status);
                          o.put("progress", st.progress);
                          o.put("loadedBytes", st.loadedBytes);
                          o.put("totalBytes", st.totalBytes);
                          o.put("stepLabel", st.stepLabel);
                          if (st.fileUri != null) o.put("fileUri", st.fileUri);
                          if (st.error != null) o.put("error", st.error);
                          dlArr.put(o);
                      }

                      JSArray cutArr = new JSArray();
                      for (CutJobState st : CUT_JOBS.values()) {
                          JSObject o = new JSObject();
                          o.put("jobId", st.jobId);
                          o.put("title", st.title);
                          o.put("createdAt", st.createdAt);
                          o.put("status", st.status);
                          o.put("progress", st.progress);
                          o.put("stepLabel", st.stepLabel);
                          o.put("durationSec", st.durationSec);
                          o.put("width", st.width);
                          o.put("height", st.height);
                          o.put("estimatedSegments", st.estimatedSegments);
                          if (st.error != null) o.put("error", st.error);
                          JSArray segArr = new JSArray();
                          synchronized (st.segments) {
                              for (CutSegmentMeta m : st.segments) {
                                  JSObject sObj = new JSObject();
                                  sObj.put("index", m.index);
                                  sObj.put("filename", m.filename);
                                  sObj.put("startTime", m.startTime);
                                  sObj.put("endTime", m.endTime);
                                  sObj.put("duration", m.duration);
                                  sObj.put("sizeBytes", m.sizeBytes);
                                  sObj.put("fileUri", m.fileUri);
                                  segArr.put(sObj);
                              }
                          }
                          o.put("segments", segArr);
                          cutArr.put(o);
                      }

                      ret.put("downloads", dlArr);
                      ret.put("cuts", cutArr);
                      call.resolve(ret);
                  }

                  private String normalizeVideoMime(String rawMime, String filenameOrUri) {
                      String base = rawMime != null ? rawMime.split(";")[0].trim().toLowerCase(Locale.ROOT) : "";
                      if (base.equals("video/mp4") || base.equals("video/webm") || base.equals("video/quicktime") || base.equals("video/x-matroska")) {
                          return base;
                      }
                      String lower = filenameOrUri != null ? filenameOrUri.toLowerCase(Locale.ROOT) : "";
                      return lower.endsWith(".webm") ? "video/webm" : "video/mp4";
                  }

                  private int readAudioSampleSafe(MediaExtractor audioEx, ByteBuffer[] audioBufRef) {
                      audioBufRef[0].clear();
                      try {
                          return audioEx.readSampleData(audioBufRef[0], 0);
                      } catch (IllegalArgumentException smallBuf) {
                          audioBufRef[0] = ByteBuffer.allocateDirect(2 * 1024 * 1024);
                          audioBufRef[0].clear();
                          return audioEx.readSampleData(audioBufRef[0], 0);
                      }
                  }

                  private long drainInterleavedAudio(
                      MediaExtractor audioEx,
                      int muxAudioTrack,
                      MediaMuxer muxer,
                      ByteBuffer[] audioBufRef,
                      long partStartUs,
                      long endLimitUs,
                      long[] stateRefs
                  ) {
                      // stateRefs[0] = hasAudio (1 or 0), stateRefs[1] = lastAudioRelPtsUs, stateRefs[2] = lastAudioRawPtsUs
                      if (audioEx == null || muxAudioTrack < 0 || stateRefs[0] == 0L) return stateRefs[2];
                      MediaCodec.BufferInfo aInfo = new MediaCodec.BufferInfo();
                      while (true) {
                          int sampleTrack = audioEx.getSampleTrackIndex();
                          if (sampleTrack < 0) {
                              stateRefs[0] = 0L;
                              break;
                          }
                          long aPts = audioEx.getSampleTime();
                          if (aPts < 0L) {
                              stateRefs[0] = 0L;
                              break;
                          }
                          if (aPts < partStartUs) {
                              if (!audioEx.advance()) {
                                  stateRefs[0] = 0L;
                                  break;
                              }
                              continue;
                          }
                          if (endLimitUs >= 0L && aPts > endLimitUs) {
                              break;
                          }
                          int aSize = readAudioSampleSafe(audioEx, audioBufRef);
                          if (aSize < 0) {
                              stateRefs[0] = 0L;
                              break;
                          }
                          if (aSize == 0) {
                              if (!audioEx.advance()) {
                                  stateRefs[0] = 0L;
                                  break;
                              }
                              continue;
                          }
                          long aRelPts = Math.max(0L, aPts - partStartUs);
                          if (stateRefs[1] >= 0L && aRelPts <= stateRefs[1]) {
                              aRelPts = stateRefs[1] + 1L;
                          }
                          aInfo.offset = 0;
                          aInfo.size = aSize;
                          aInfo.presentationTimeUs = aRelPts;
                          aInfo.flags = (audioEx.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0
                              ? MediaCodec.BUFFER_FLAG_KEY_FRAME
                              : 0;
                          try {
                              muxer.writeSampleData(muxAudioTrack, audioBufRef[0], aInfo);
                          } catch (Exception ignoredAudioSampleErr) {}
                          stateRefs[1] = aRelPts;
                          if (aPts > stateRefs[2]) {
                              stateRefs[2] = aPts;
                          }
                          if (!audioEx.advance()) {
                              stateRefs[0] = 0L;
                              break;
                          }
                      }
                      return stateRefs[2];
                  }

                  @PluginMethod
                  public void probeVideo(PluginCall call) {
                      String uriStr = call.getString("uri");
                      if (uriStr == null || uriStr.isEmpty()) {
                          call.reject("URI video kosong.");
                          return;
                      }
                      final Context safeCtx = appCtx();
                      CUT_EXECUTOR.execute(() -> {
                          MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                          MediaExtractor ex = null;
                          try {
                              setRetrieverDataSource(safeCtx, mmr, uriStr);
                              long durationMs = parseLongSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION), 0L);
                              int width = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH), 720);
                              int height = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT), 1280);
                              int rotation = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION), 0);

                              if (durationMs <= 0) {
                                  ex = new MediaExtractor();
                                  setExtractorDataSource(safeCtx, ex, uriStr);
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
                      String title = call.getString("title", baseFilename);
                      String createdAt = call.getString("createdAt", "");

                      if (jobId == null || jobId.isEmpty() || uriStr == null || uriStr.isEmpty()) {
                          call.reject("Parameter jobId dan uri wajib diisi.");
                          return;
                      }

                      final Context safeCtx = appCtx();
                      CutJobState state = new CutJobState();
                      state.jobId = jobId;
                      state.title = title;
                      state.createdAt = createdAt;
                      CUT_JOBS.put(jobId, state);

                      acquireBgForeground(safeCtx, "Memotong Video Latar Belakang", "Mempersiapkan pemotongan video...", 0);

                      JSObject startedRet = new JSObject();
                      startedRet.put("started", true);
                      startedRet.put("jobId", jobId);
                      call.resolve(startedRet);

                      CUT_EXECUTOR.execute(() -> {
                          try {
                              runCutJobInternal(safeCtx, state, uriStr, intervalSecRaw, autoCut, baseFilename);
                          } finally {
                              releaseBgForeground(safeCtx);
                          }
                      });
                  }

                  private void runCutJobInternal(
                      Context safeCtx,
                      CutJobState state,
                      String uriStr,
                      double intervalSecRaw,
                      boolean autoCut,
                      String baseFilename
                  ) {
                      String jobId = state.jobId;
                      MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                      MediaExtractor videoEx = new MediaExtractor();
                      MediaExtractor audioEx = null;
                      MediaMuxer activeMuxer = null;
                      boolean muxerStarted = false;
                      boolean wroteVideoInPart = false;

                      try {
                          setRetrieverDataSource(safeCtx, mmr, uriStr);
                          long durationMs = parseLongSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION), 0L);
                          int rawW = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH), 720);
                          int rawH = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT), 1280);
                          int rotation = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION), 0);

                          setExtractorDataSource(safeCtx, videoEx, uriStr);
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

                          boolean isAv1 = videoMime.contains("av01");
                          boolean isVp8OrVp9 = videoMime.contains("vp8") || videoMime.contains("vp9");
                          boolean isAudioWebm = audioTrackIdx >= 0 && (audioMime.contains("opus") || audioMime.contains("vorbis"));
                          boolean isWebmVideo = isVp8OrVp9 || (isAv1 && isAudioWebm);
                          boolean isMp4CompatibleVideo = videoMime.contains("avc")
                              || videoMime.contains("hevc")
                              || videoMime.contains("mp4v")
                              || videoMime.contains("h264")
                              || (isAv1 && !isAudioWebm && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q);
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
                                  : (audioMime.contains("mp4a") || audioMime.contains("aac") || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioMime.contains("mpeg")));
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

                          File outDir = new File(safeCtx.getFilesDir(), "ReelsCutterJobs/" + jobId);
                          deleteRecursive(outDir);
                          outDir.mkdirs();

                          videoEx.selectTrack(videoTrackIdx);
                          if (audioTrackIdx >= 0) {
                              audioEx = new MediaExtractor();
                              setExtractorDataSource(safeCtx, audioEx, uriStr);
                              audioEx.selectTrack(audioTrackIdx);
                          }

                          int maxBuf = 2 * 1024 * 1024;
                          if (videoFormat.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                              maxBuf = Math.max(maxBuf, videoFormat.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE));
                          }
                          ByteBuffer videoBuf = ByteBuffer.allocateDirect(maxBuf);
                          ByteBuffer[] audioBufRef = new ByteBuffer[]{ ByteBuffer.allocateDirect(512 * 1024) };

                          int partIdx = 1;
                          long partStartUs = -1L;
                          long targetCutUs = Long.MAX_VALUE;
                          long lastVideoSampleUs = 0L;
                          long lastVideoRelPtsUs = -1L;
                          long[] audioStateRefs = new long[]{
                              (audioEx != null && audioFormat != null) ? 1L : 0L,
                              -1L,
                              -1L
                          };
                          int framesSinceTarget = 0;
                          int framesInPart = 0;

                          String partFilename = String.format(Locale.US, "%s_Part_%02d%s", baseFilename, partIdx, outExt);
                          File partFile = new File(outDir, partFilename);
                          activeMuxer = new MediaMuxer(partFile.getAbsolutePath(), muxerFormat);
                          if (rotation != 0) {
                              activeMuxer.setOrientationHint(rotation);
                          }
                          int muxVideoTrack = activeMuxer.addTrack(videoFormat);
                          int muxAudioTrack = -1;
                          if (audioEx != null && audioFormat != null && audioStateRefs[0] != 0L) {
                              try {
                                  muxAudioTrack = activeMuxer.addTrack(audioFormat);
                              } catch (Exception ignoredAudioAddErr) {
                                  muxAudioTrack = -1;
                                  audioStateRefs[0] = 0L;
                              }
                          }
                          activeMuxer.start();
                          muxerStarted = true;

                          MediaCodec.BufferInfo vInfo = new MediaCodec.BufferInfo();
                          long lastReportMs = 0L;

                          while (true) {
                              int sampleSize;
                              videoBuf.clear();
                              try {
                                  sampleSize = videoEx.readSampleData(videoBuf, 0);
                              } catch (IllegalArgumentException smallBufErr) {
                                  videoBuf = ByteBuffer.allocateDirect(8 * 1024 * 1024);
                                  videoBuf.clear();
                                  sampleSize = videoEx.readSampleData(videoBuf, 0);
                              }
                              if (sampleSize < 0) break;
                              if (sampleSize == 0) {
                                  if (!videoEx.advance()) break;
                                  continue;
                              }

                              long samplePtsUs = videoEx.getSampleTime();
                              if (samplePtsUs < 0L) {
                                  if (!videoEx.advance()) break;
                                  continue;
                              }
                              int exFlags = videoEx.getSampleFlags();
                              boolean isKey = (exFlags & MediaExtractor.SAMPLE_FLAG_SYNC) != 0;

                              if (partStartUs < 0L) {
                                  partStartUs = Math.max(0L, samplePtsUs);
                                  targetCutUs = (intervalUs == Long.MAX_VALUE) ? Long.MAX_VALUE : partStartUs + intervalUs;
                              }

                              if (autoCut && samplePtsUs >= targetCutUs && wroteVideoInPart && framesInPart >= 2) {
                                  framesSinceTarget++;
                                  boolean durationLooksValid = (totalDurationUs > 0L) && (samplePtsUs <= totalDurationUs);
                                  boolean remainingEnough = !durationLooksValid || (totalDurationUs - samplePtsUs > 2_000_000L);
                                  if (remainingEnough && (isKey || framesSinceTarget > 4500)) {
                                      drainInterleavedAudio(audioEx, muxAudioTrack, activeMuxer, audioBufRef, partStartUs, samplePtsUs - 1L, audioStateRefs);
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
                                      framesInPart = 0;
                                      wroteVideoInPart = false;
                                      lastVideoRelPtsUs = -1L;
                                      audioStateRefs[1] = -1L;

                                      partFilename = String.format(Locale.US, "%s_Part_%02d%s", baseFilename, partIdx, outExt);
                                      partFile = new File(outDir, partFilename);
                                      activeMuxer = new MediaMuxer(partFile.getAbsolutePath(), muxerFormat);
                                      if (rotation != 0) {
                                          activeMuxer.setOrientationHint(rotation);
                                      }
                                      muxVideoTrack = activeMuxer.addTrack(videoFormat);
                                      muxAudioTrack = -1;
                                      if (audioEx != null && audioFormat != null && audioStateRefs[0] != 0L) {
                                          try {
                                              muxAudioTrack = activeMuxer.addTrack(audioFormat);
                                          } catch (Exception ignoredAudioAddErr2) {
                                              muxAudioTrack = -1;
                                              audioStateRefs[0] = 0L;
                                          }
                                      }
                                      activeMuxer.start();
                                      muxerStarted = true;
                                  }
                              }

                              if (partIdx > 1 && samplePtsUs < partStartUs && !isKey) {
                                  if (!videoEx.advance()) break;
                                  continue;
                              }

                              drainInterleavedAudio(audioEx, muxAudioTrack, activeMuxer, audioBufRef, partStartUs, samplePtsUs, audioStateRefs);

                              long vRelPts = Math.max(0L, samplePtsUs - partStartUs);
                              if (lastVideoRelPtsUs >= 0L && vRelPts <= lastVideoRelPtsUs) {
                                  vRelPts = lastVideoRelPtsUs + 1L;
                              }
                              vInfo.offset = 0;
                              vInfo.size = sampleSize;
                              vInfo.presentationTimeUs = vRelPts;
                              vInfo.flags = isKey ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
                              activeMuxer.writeSampleData(muxVideoTrack, videoBuf, vInfo);
                              lastVideoRelPtsUs = vRelPts;
                              wroteVideoInPart = true;
                              framesInPart++;
                              if (samplePtsUs > lastVideoSampleUs) {
                                  lastVideoSampleUs = samplePtsUs;
                              }

                              long nowMs = System.currentTimeMillis();
                              if (nowMs - lastReportMs >= 350L) {
                                  lastReportMs = nowMs;
                                  long effectiveTotalUs = Math.max(totalDurationUs, samplePtsUs);
                                  int pct = effectiveTotalUs > 0L
                                      ? (int) Math.min(98L, Math.max(1L, (samplePtsUs * 100L) / effectiveTotalUs))
                                      : Math.min(95, partIdx * 10);
                                  state.progress = pct;
                                  long curSec = samplePtsUs / 1_000_000L;
                                  long totSec = effectiveTotalUs / 1_000_000L;
                                  state.stepLabel = String.format(
                                      Locale.US,
                                      "Memotong cepat Part %02d/%02d (%02d:%02d:%02d / %02d:%02d:%02d)...",
                                      partIdx,
                                      Math.max(partIdx, estParts),
                                      curSec / 3600L, (curSec % 3600L) / 60L, curSec % 60L,
                                      totSec / 3600L, (totSec % 3600L) / 60L, totSec % 60L
                                  );
                                  updateBgForeground(safeCtx, "Memotong Video Latar Belakang", state.stepLabel, pct);
                              }

                              if (!videoEx.advance()) break;
                          }

                          if (activeMuxer != null && muxerStarted) {
                              if (wroteVideoInPart) {
                                  long lastAudUs = drainInterleavedAudio(audioEx, muxAudioTrack, activeMuxer, audioBufRef, Math.max(0L, partStartUs), -1L, audioStateRefs);
                                  long rawEndUs = Math.max(lastVideoSampleUs, lastAudUs);
                                  long finalEndUs = rawEndUs > partStartUs ? rawEndUs : Math.max(lastVideoSampleUs, totalDurationUs);
                                  boolean tailStoppedOk = false;
                                  try {
                                      activeMuxer.stop();
                                      tailStoppedOk = true;
                                  } catch (Exception tailStopErr) {
                                      if (partIdx <= 1) {
                                          throw tailStopErr;
                                      }
                                  } finally {
                                      try { activeMuxer.release(); } catch (Exception ignored) {}
                                      muxerStarted = false;
                                      activeMuxer = null;
                                  }

                                  if (tailStoppedOk) {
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
                                      partFile.delete();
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
                      ret.put("jobId", state.jobId);
                      ret.put("title", state.title);
                      ret.put("createdAt", state.createdAt);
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
                          Context ctx = appCtx();
                          deleteRecursive(new File(ctx.getFilesDir(), "ReelsCutterJobs/" + jobId));
                          deleteRecursive(new File(ctx.getCacheDir(), "ReelsCutterJobs/" + jobId));
                          DOWNLOAD_JOBS.remove(jobId);
                          File dlFile = new File(ctx.getFilesDir(), "ReelsCutterDownloads/" + jobId + ".mp4");
                          if (dlFile.exists()) {
                              dlFile.delete();
                          }
                          File oldDlFile = new File(ctx.getCacheDir(), "ReelsCutterDownloads/" + jobId + ".mp4");
                          if (oldDlFile.exists()) {
                              oldDlFile.delete();
                          }
                      }
                      JSObject ret = new JSObject();
                      ret.put("cleaned", true);
                      call.resolve(ret);
                  }

                  @PluginMethod
                  public void deleteSegmentFile(PluginCall call) {
                      String jobId = call.getString("jobId", "");
                      String uriStr = call.getString("uri", "");
                      String filename = call.getString("filename", "");
                      boolean deleted = false;

                      try {
                          Context ctx = appCtx();
                          String filesBase = new File(ctx.getFilesDir(), "ReelsCutterJobs").getCanonicalPath() + File.separator;
                          String cacheBase = new File(ctx.getCacheDir(), "ReelsCutterJobs").getCanonicalPath() + File.separator;

                          if (uriStr != null && !uriStr.isEmpty()) {
                              Uri parsed = Uri.parse(uriStr);
                              if ("file".equals(parsed.getScheme()) && parsed.getPath() != null) {
                                  File target = new File(parsed.getPath());
                                  String canon = target.getCanonicalPath();
                                  if ((canon.startsWith(filesBase) || canon.startsWith(cacheBase)) && target.exists() && target.isFile()) {
                                      deleted = target.delete();
                                  }
                              }
                          }

                          if (!deleted && jobId != null && !jobId.isEmpty() && filename != null && !filename.isEmpty()) {
                              String safeName = new File(filename).getName();
                              File f1 = new File(new File(ctx.getFilesDir(), "ReelsCutterJobs/" + jobId), safeName);
                              if (f1.getCanonicalPath().startsWith(filesBase) && f1.exists() && f1.isFile()) {
                                  deleted = f1.delete();
                              }
                          }

                          if (jobId != null && !jobId.isEmpty()) {
                              CutJobState state = CUT_JOBS.get(jobId);
                              if (state != null) {
                                  synchronized (state.segments) {
                                      for (int i = state.segments.size() - 1; i >= 0; i--) {
                                          CutSegmentMeta m = state.segments.get(i);
                                          boolean matchUri = uriStr != null && !uriStr.isEmpty() && uriStr.equals(m.fileUri);
                                          boolean matchName = filename != null && !filename.isEmpty() && filename.equals(m.filename);
                                          if (matchUri || matchName) {
                                              state.segments.remove(i);
                                          }
                                      }
                                  }
                              }
                          }
                      } catch (Exception ignored) {}

                      JSObject ret = new JSObject();
                      ret.put("deleted", deleted);
                      call.resolve(ret);
                  }

                  @PluginMethod
                  public void saveVideoToGallery(PluginCall call) {
                      final String uriStr = call.getString("uri");
                      final String filename = call.getString("filename", "ReelsCutter_Video.mp4");
                      final String mimeType = call.getString("mimeType", "video/mp4");

                      if (uriStr == null || uriStr.isEmpty()) {
                          call.reject("URI video kosong.");
                          return;
                      }

                      final Context safeCtx = appCtx();
                      CUT_EXECUTOR.execute(() -> {
                          try {
                              Uri srcUri = Uri.parse(uriStr);
                              if ("file".equals(srcUri.getScheme()) && srcUri.getPath() != null) {
                                  File srcFile = new File(srcUri.getPath());
                                  if (!srcFile.exists() || srcFile.length() <= 0L) {
                                      call.reject("File video tidak ditemukan di perangkat. Silakan proses ulang video.");
                                      return;
                                  }
                              }
                              ContentResolver resolver = safeCtx.getContentResolver();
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
                                          safeCtx,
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
                      });
                  }

                  @PluginMethod
                  public void normalizeMp4(PluginCall call) {
                      String uriStr = call.getString("uri");
                      String desiredName = call.getString("filename", "ReelsCutter_Video.mp4");
                      String jobId = call.getString("jobId", "");
                      if (uriStr == null || uriStr.isEmpty()) {
                          call.reject("URI video kosong.");
                          return;
                      }
                      final Context safeCtx = appCtx();
                      CUT_EXECUTOR.execute(() -> {
                          MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                          MediaExtractor videoEx = new MediaExtractor();
                          MediaExtractor audioEx = null;
                          MediaMuxer muxer = null;
                          boolean muxerStarted = false;
                          try {
                              setRetrieverDataSource(safeCtx, mmr, uriStr);
                              int rotation = parseIntSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION), 0);
                              long durationMs = parseLongSafe(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION), 0L);

                              setExtractorDataSource(safeCtx, videoEx, uriStr);
                              int videoTrackIdx = -1;
                              int audioTrackIdx = -1;
                              MediaFormat videoFormat = null;
                              MediaFormat audioFormat = null;
                              String videoMime = "";
                              String audioMime = "";
                              for (int i = 0; i < videoEx.getTrackCount(); i++) {
                                  MediaFormat fmt = videoEx.getTrackFormat(i);
                                  String mime = fmt.getString(MediaFormat.KEY_MIME);
                                  if (mime == null) continue;
                                  if (videoTrackIdx < 0 && mime.startsWith("video/")) {
                                      videoTrackIdx = i;
                                      videoFormat = fmt;
                                      videoMime = mime.toLowerCase(Locale.ROOT);
                                  } else if (audioTrackIdx < 0 && mime.startsWith("audio/")) {
                                      audioTrackIdx = i;
                                      audioFormat = fmt;
                                      audioMime = mime.toLowerCase(Locale.ROOT);
                                  }
                              }
                              boolean videoOk = videoTrackIdx >= 0 && videoFormat != null &&
                                  (videoMime.contains("avc") || videoMime.contains("hevc") || videoMime.contains("mp4v"));
                              boolean audioOk = audioTrackIdx < 0 || (audioFormat != null &&
                                  (audioMime.contains("mp4a") || audioMime.contains("aac") || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioMime.contains("mpeg"))));

                              if (!videoOk || !audioOk) {
                                  JSObject passthrough = new JSObject();
                                  passthrough.put("uri", uriStr);
                                  passthrough.put("normalized", false);
                                  passthrough.put("durationSec", durationMs / 1000.0);
                                  Uri u = Uri.parse(uriStr);
                                  if ("file".equals(u.getScheme()) && u.getPath() != null) {
                                      passthrough.put("sizeBytes", new File(u.getPath()).length());
                                  }
                                  call.resolve(passthrough);
                                  return;
                              }

                              String dirSub = (jobId != null && !jobId.isEmpty()) ? jobId : ("norm_" + System.currentTimeMillis());
                              File outDir = new File(safeCtx.getFilesDir(), "ReelsCutterJobs/" + dirSub);
                              outDir.mkdirs();
                              String cleanBase = desiredName.replaceAll("[^a-zA-Z0-9._-]+", "_");
                              if (!cleanBase.toLowerCase(Locale.ROOT).endsWith(".mp4")) {
                                  cleanBase = cleanBase.replaceFirst("\\\\\\\\.[^.]+$", "") + ".mp4";
                              }
                              File outFile = new File(outDir, cleanBase);

                              videoEx.selectTrack(videoTrackIdx);
                              if (audioTrackIdx >= 0) {
                                  audioEx = new MediaExtractor();
                                  setExtractorDataSource(safeCtx, audioEx, uriStr);
                                  audioEx.selectTrack(audioTrackIdx);
                              }

                              muxer = new MediaMuxer(outFile.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
                              if (rotation != 0) muxer.setOrientationHint(rotation);
                              int muxV = muxer.addTrack(videoFormat);
                              int muxA = -1;
                              if (audioEx != null && audioFormat != null) {
                                  try {
                                      muxA = muxer.addTrack(audioFormat);
                                  } catch (Exception ignoredNormAudioErr) {
                                      muxA = -1;
                                  }
                              }
                              muxer.start();
                              muxerStarted = true;

                              ByteBuffer vBuf = ByteBuffer.allocateDirect(2 * 1024 * 1024);
                              ByteBuffer[] aBufRef = new ByteBuffer[]{ ByteBuffer.allocateDirect(512 * 1024) };
                              long[] audioStateRefs = new long[]{ (audioEx != null && muxA >= 0) ? 1L : 0L, -1L, -1L };
                              MediaCodec.BufferInfo vInfo = new MediaCodec.BufferInfo();
                              long basePtsUs = -1L;
                              long lastVRel = -1L;
                              long maxPtsUs = 0L;

                              while (true) {
                                  int vSize;
                                  vBuf.clear();
                                  try {
                                      vSize = videoEx.readSampleData(vBuf, 0);
                                  } catch (IllegalArgumentException small) {
                                      vBuf = ByteBuffer.allocateDirect(8 * 1024 * 1024);
                                      vBuf.clear();
                                      vSize = videoEx.readSampleData(vBuf, 0);
                                  }
                                  if (vSize < 0) break;
                                  if (vSize == 0) {
                                      if (!videoEx.advance()) break;
                                      continue;
                                  }
                                  long vPts = videoEx.getSampleTime();
                                  if (vPts < 0L) {
                                      if (!videoEx.advance()) break;
                                      continue;
                                  }
                                  if (basePtsUs < 0L) basePtsUs = Math.max(0L, vPts);

                                  drainInterleavedAudio(audioEx, muxA, muxer, aBufRef, basePtsUs, vPts, audioStateRefs);

                                  long vRel = Math.max(0L, vPts - basePtsUs);
                                  if (lastVRel >= 0L && vRel <= lastVRel) vRel = lastVRel + 1L;
                                  vInfo.offset = 0;
                                  vInfo.size = vSize;
                                  vInfo.presentationTimeUs = vRel;
                                  vInfo.flags = (videoEx.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0
                                      ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
                                  muxer.writeSampleData(muxV, vBuf, vInfo);
                                  lastVRel = vRel;
                                  if (vPts > maxPtsUs) maxPtsUs = vPts;
                                  if (!videoEx.advance()) break;
                              }

                              drainInterleavedAudio(audioEx, muxA, muxer, aBufRef, Math.max(0L, basePtsUs), -1L, audioStateRefs);
                              muxer.stop();
                              muxer.release();
                              muxerStarted = false;
                              muxer = null;

                              double realDur = basePtsUs >= 0L && maxPtsUs > basePtsUs
                                  ? (maxPtsUs - basePtsUs) / 1_000_000.0
                                  : durationMs / 1000.0;
                              JSObject ret = new JSObject();
                              ret.put("uri", Uri.fromFile(outFile).toString());
                              ret.put("sizeBytes", outFile.length());
                              ret.put("durationSec", realDur);
                              ret.put("normalized", true);
                              call.resolve(ret);
                          } catch (Exception e) {
                              JSObject fallback = new JSObject();
                              fallback.put("uri", uriStr);
                              fallback.put("normalized", false);
                              call.resolve(fallback);
                          } finally {
                              if (muxer != null) {
                                  if (muxerStarted) {
                                      try { muxer.stop(); } catch (Exception ignored) {}
                                  }
                                  try { muxer.release(); } catch (Exception ignored) {}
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
                  public void shareToFacebookReels(PluginCall call) {
                      String uriStr = call.getString("uri");
                      String rawMimeType = call.getString("mimeType", "video/mp4");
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

                          String mimeType = normalizeVideoMime(rawMimeType, uriStr);
                          Uri parsed = Uri.parse(uriStr);
                          Uri contentUri = parsed;
                          if ("file".equals(parsed.getScheme()) && parsed.getPath() != null) {
                              File srcFile = new File(parsed.getPath());
                              if (!srcFile.exists() || srcFile.length() <= 0L) {
                                  call.reject("File video tidak ditemukan di perangkat. Silakan proses ulang video.");
                                  return;
                              }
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
                                      if (actName.contains("reel") || actName.contains("fbshorts") || actName.contains("short") || label.contains("reel")) {
                                          reelsMatch = ri;
                                          break;
                                      }
                                  }

                                  Intent sendIntent = new Intent(Intent.ACTION_SEND);
                                  sendIntent.setType(mimeType);
                                  sendIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                                  sendIntent.setClipData(ClipData.newRawUri("ReelsCutter Video", contentUri));
                                  if (caption != null && !caption.isEmpty()) {
                                      sendIntent.putExtra(Intent.EXTRA_TEXT, caption);
                                  }
                                  sendIntent.setPackage(pkg);
                                  sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                                  try {
                                      getContext().grantUriPermission(pkg, contentUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                                  } catch (Exception ignored) {}

                                  if (reelsMatch != null && reelsMatch.activityInfo != null) {
                                      try {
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
                                      } catch (Exception directErr) {
                                          sendIntent.setComponent(null);
                                      }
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
                                  chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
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
                          sysIntent.setClipData(ClipData.newRawUri("ReelsCutter Video", contentUri));
                          if (caption != null && !caption.isEmpty()) {
                              sysIntent.putExtra(Intent.EXTRA_TEXT, caption);
                          }
                          sysIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                          Intent chooser = Intent.createChooser(sysIntent, "Pilih Facebook → Reels");
                          chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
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

              import android.Manifest;
              import android.content.pm.PackageManager;
              import android.os.Build;
              import android.os.Bundle;
              import android.os.Handler;
              import android.os.Looper;
              import android.webkit.WebSettings;
              import android.webkit.WebView;
              import androidx.core.app.ActivityCompat;
              import androidx.core.content.ContextCompat;
              import com.getcapacitor.BridgeActivity;

              public class MainActivity extends BridgeActivity {
                  private final Handler keepAliveHandler = new Handler(Looper.getMainLooper());
                  private boolean isActivityBackgrounded = false;

                  private final Runnable keepAliveTick = new Runnable() {
                      @Override
                      public void run() {
                          if (!isActivityBackgrounded || !ReelsCutterForegroundService.shouldKeepWebViewAlive()) {
                              return;
                          }
                          keepWebViewTimersAlive();
                          keepAliveHandler.postDelayed(this, 1500L);
                      }
                  };

                  private void configureWebViewPersistence() {
                      if (getBridge() != null && getBridge().getWebView() != null) {
                          try {
                              WebView wv = getBridge().getWebView();
                              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                  wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
                              }
                              WebSettings ws = wv.getSettings();
                              if (ws != null) {
                                  ws.setMediaPlaybackRequiresUserGesture(false);
                              }
                              wv.setNetworkAvailable(true);
                          } catch (Exception ignored) {}
                      }
                  }

                  private void keepWebViewTimersAlive() {
                      if (!ReelsCutterForegroundService.shouldKeepWebViewAlive()) return;
                      if (getBridge() != null && getBridge().getWebView() != null) {
                          try {
                              WebView wv = getBridge().getWebView();
                              wv.onResume();
                              wv.resumeTimers();
                          } catch (Exception ignored) {}
                      }
                  }

                  @Override
                  public void onCreate(Bundle savedInstanceState) {
                      registerPlugin(MediaSavePlugin.class);
                      super.onCreate(savedInstanceState);
                      configureWebViewPersistence();
                      if (ReelsCutterForegroundService.initDaemonFromPrefs(getApplicationContext())) {
                          ReelsCutterForegroundService.startOrUpdate(
                              getApplicationContext(),
                              "ReelsCutter · Mode Latar Belakang Aktif",
                              "Tetap berjalan seperti Termux · Aman buka aplikasi lain",
                              -1
                          );
                      }
                      if (Build.VERSION.SDK_INT >= 33) {
                          if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                              != PackageManager.PERMISSION_GRANTED) {
                              ActivityCompat.requestPermissions(
                                  this,
                                  new String[]{Manifest.permission.POST_NOTIFICATIONS},
                                  1042
                              );
                          }
                      }
                  }

                  @Override
                  public void onResume() {
                      isActivityBackgrounded = false;
                      keepAliveHandler.removeCallbacks(keepAliveTick);
                      configureWebViewPersistence();
                      super.onResume();
                  }

                  @Override
                  public void onWindowFocusChanged(boolean hasFocus) {
                      super.onWindowFocusChanged(hasFocus);
                      if (!hasFocus) {
                          keepWebViewTimersAlive();
                      }
                  }

                  @Override
                  public void onPause() {
                      super.onPause();
                      isActivityBackgrounded = true;
                      keepWebViewTimersAlive();
                      keepAliveHandler.removeCallbacks(keepAliveTick);
                      keepAliveHandler.postDelayed(keepAliveTick, 1500L);
                  }

                  @Override
                  public void onStop() {
                      super.onStop();
                      isActivityBackgrounded = true;
                      keepWebViewTimersAlive();
                      keepAliveHandler.removeCallbacks(keepAliveTick);
                      keepAliveHandler.postDelayed(keepAliveTick, 1500L);
                  }

                  @Override
                  public void onDestroy() {
                      isActivityBackgrounded = false;
                      keepAliveHandler.removeCallbacksAndMessages(null);
                      super.onDestroy();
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
  const [quotaModalLic, setQuotaModalLic] = useState<LicenseRecord | null>(null);
  const [quotaModalLimit, setQuotaModalLimit] = useState(20);
  const [quotaModalResetToday, setQuotaModalResetToday] = useState(false);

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
    type:
      | 'extend'
      | 'set-days'
      | 'reset-device'
      | 'suspend'
      | 'activate'
      | 'revoke'
      | 'edit'
      | 'reset-quota',
    opts?: number | { extraDays?: number; dailyLimit?: number; resetQuota?: boolean }
  ) => {
    if (!adminToken) return;
    setActionError(null);
    setActionBanner(null);
    const payload =
      typeof opts === 'number'
        ? { type, extraDays: opts }
        : {
            type,
            extraDays: opts?.extraDays,
            dailyLimit: opts?.dailyLimit,
            resetQuota: opts?.resetQuota,
          };
    const resp = await fetch(apiUrl(`/api/admin/licenses/${id}`), {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify(payload),
    });
    const data = (await resp.json().catch(() => ({}))) as { error?: string };
    if (resp.ok) {
      setActionBanner(
        type === 'reset-device'
          ? 'Kunci perangkat direset. User dapat mengaktifkan ulang di perangkat baru.'
          : type === 'extend'
            ? `Masa sewa diperpanjang +${payload.extraDays || 30} hari.`
            : type === 'set-days'
              ? `Batas waktu lisensi diatur menjadi ${payload.extraDays || 30} hari.`
              : type === 'edit'
                ? `Kuota harian lisensi diperbarui menjadi ${
                    payload.dailyLimit === 0 ? 'Unlimited' : `${payload.dailyLimit} video/hari`
                  }${payload.resetQuota ? ' dan pemakaian hari ini direset ke 0' : ''}.`
                : type === 'reset-quota'
                  ? 'Pemakaian kuota harian berhasil direset ke 0.'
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
      <div className="max-w-md mx-auto px-6 py-16 rc-animate-in">
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-8">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500">
                Panel Admin · limopancer.com/reels/
              </p>
              <h1 className="font-display text-xl font-bold text-slate-900 leading-tight">
                {authStatus?.needsSetup
                  ? 'Atur Password Admin Pertama Kali'
                  : 'Masuk Panel Admin Sewa Lisensi'}
              </h1>
            </div>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            {authStatus?.needsSetup
              ? 'Belum ada password admin tersimpan. Buat password baru (min. 6 karakter) untuk mengunci panel admin dan mengelola kunci lisensi.'
              : 'Masukkan password admin untuk mengelola penyewa, masa aktif kunci, kuota harian, reset perangkat (1 User 1 Key), dan integrasi limopancer.com/reels/.'}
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
                  className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 transition-colors focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                />
              </div>
            </div>

            {authError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2 rc-animate-in">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{authError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg transition-all cursor-pointer rc-btn-press"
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
              <li>1. rellscut.zip (Build → newfixapk.apk)</li>
              <li>2. newfixpanel.zip (Upload ke limopancer.com/reels/)</li>
              <li>3. ReelsCutter-Hosting-FullStack.zip (Opsional Node.js)</li>
            </ul>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1320px] mx-auto px-6 py-8 space-y-8 rc-animate-in">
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
            className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap rc-btn-press"
          >
            <FolderArchive className="w-3.5 h-3.5" />
            <span>Unduh ZIP Hosting &amp; APK</span>
          </button>
          <button
            type="button"
            onClick={onOpenStudioAsAdmin}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer transition-colors whitespace-nowrap rc-btn-press"
          >
            Buka Studio Video (Mode Admin)
          </button>
          <button
            type="button"
            onClick={() => void fetchOverview()}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap rc-btn-press"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
            <span>Segarkan</span>
          </button>
          <button
            type="button"
            onClick={onAdminLogout}
            className="px-3 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg cursor-pointer whitespace-nowrap rc-btn-press"
          >
            Keluar Admin
          </button>
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl shadow-xs divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5 flex items-start justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-slate-500">Total Kunci Lisensi</div>
            <div className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {stats.totalLicenses}
            </div>
          </div>
          <div className="p-2 rounded-lg bg-slate-100 text-slate-700">
            <KeyRound className="w-4 h-4" />
          </div>
        </div>
        <div className="p-5 flex items-start justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-slate-500">Lisensi Aktif</div>
            <div className="mt-1 font-display text-2xl font-bold text-emerald-700 tabular-nums">
              {stats.activeLicenses}
            </div>
          </div>
          <div className="p-2 rounded-lg bg-emerald-50 text-emerald-700">
            <ShieldCheck className="w-4 h-4" />
          </div>
        </div>
        <div className="p-5 flex items-start justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-slate-500">Perangkat Terikat</div>
            <div className="mt-1 font-display text-2xl font-bold text-blue-700 tabular-nums">
              {stats.boundDevices}
            </div>
          </div>
          <div className="p-2 rounded-lg bg-blue-50 text-blue-700">
            <Smartphone className="w-4 h-4" />
          </div>
        </div>
        <div className="p-5 flex items-start justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-slate-500">Video Hari Ini</div>
            <div className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {stats.jobsToday}
            </div>
          </div>
          <div className="p-2 rounded-lg bg-slate-100 text-slate-700">
            <Activity className="w-4 h-4" />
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
                                className="px-2 py-1 text-[11px] font-medium border border-blue-200 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 cursor-pointer rc-btn-press"
                              >
                                Atur Hari
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setQuotaModalLic(lic);
                                  setQuotaModalLimit(lic.dailyLimit ?? 20);
                                  setQuotaModalResetToday(false);
                                }}
                                className="px-2 py-1 text-[11px] font-medium border border-indigo-200 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 inline-flex items-center gap-1 cursor-pointer rc-btn-press"
                              >
                                <SlidersHorizontal className="w-3 h-3" />
                                <span>Atur Kuota</span>
                              </button>
                              {lic.boundDeviceId && (
                                <button
                                  type="button"
                                  onClick={() => void handleLicenseAction(lic.id, 'reset-device')}
                                  className="px-2 py-1 text-[11px] font-medium border border-blue-200 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 cursor-pointer rc-btn-press"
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
                  rellscut.zip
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
                    void handleDownloadExportZip('github-apk', 'rellscut.zip')
                  }
                  className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {exportingTarget === 'github-apk'
                      ? 'Menyiapkan rellscut.zip...'
                      : 'Unduh rellscut.zip'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(exportingTarget)}
                  onClick={() =>
                    void handleDirectBrowserDownload('github-apk', 'rellscut.zip')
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
        <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-xl p-6 space-y-4 rc-modal-in">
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
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {[7, 30, 90, 365].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDaysModalInput(d)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md border cursor-pointer transition-colors ${
                      daysModalInput === d
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {d} Hari
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDaysModalLic(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer rc-btn-press"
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
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer rc-btn-press"
              >
                Simpan Batas Waktu
              </button>
            </div>
          </div>
        </div>
      )}

      {quotaModalLic && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-xl p-6 space-y-4 rc-modal-in">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
                  <span>Atur Kuota Harian Key</span>
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Kunci: <strong className="font-mono">{quotaModalLic.key}</strong> ({quotaModalLic.customerName})
                </p>
              </div>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between text-xs">
              <span className="text-slate-600">Terpakai Hari Ini</span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {quotaModalLic.usageCountToday} /{' '}
                {quotaModalLic.dailyLimit === 0 ? '∞ Unlimited' : quotaModalLic.dailyLimit}
              </span>
            </div>

            <div>
              <label htmlFor="modal-quota-input" className="block text-xs font-medium text-slate-700 mb-1">
                Limit Video per Hari (0 = Unlimited)
              </label>
              <input
                id="modal-quota-input"
                type="number"
                min={0}
                max={1000}
                value={quotaModalLimit}
                onChange={(e) => setQuotaModalLimit(Math.max(0, Math.min(1000, Number(e.target.value))))}
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {[
                  { label: 'Unlimited (0)', value: 0 },
                  { label: '5/hr', value: 5 },
                  { label: '15/hr', value: 15 },
                  { label: '30/hr', value: 30 },
                  { label: '50/hr', value: 50 },
                  { label: '100/hr', value: 100 },
                ].map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setQuotaModalLimit(preset.value)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md border cursor-pointer transition-colors ${
                      quotaModalLimit === preset.value
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center gap-2.5 p-3 bg-indigo-50/70 border border-indigo-200 rounded-lg cursor-pointer text-xs text-indigo-950">
              <input
                type="checkbox"
                checked={quotaModalResetToday}
                onChange={(e) => setQuotaModalResetToday(e.target.checked)}
                className="w-4 h-4 accent-indigo-600 rounded"
              />
              <span>Reset pemakaian hari ini menjadi 0</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setQuotaModalLic(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer rc-btn-press"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = quotaModalLic.id;
                  const limit = Math.max(0, Math.min(1000, Math.round(quotaModalLimit || 0)));
                  const resetQuota = quotaModalResetToday;
                  setQuotaModalLic(null);
                  void handleLicenseAction(id, 'edit', {
                    dailyLimit: limit,
                    resetQuota,
                  });
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer rc-btn-press"
              >
                Simpan Kuota
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
