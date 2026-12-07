import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { Response } from 'express';
import { promisify } from 'util';
import zlib from 'zlib';
import { getPublicLicenseInfo } from './licenseManager';

const execFileAsync = promisify(execFile);

export type ExportPackageTarget = 'hosting' | 'github-apk' | 'portal';

export interface ExportPackageOptions {
  licensePanelUrl?: string;
  videoServerUrl?: string;
}

function getLatestMtimeMs(targetPath: string): number {
  if (!fs.existsSync(targetPath)) return 0;
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) return stat.mtimeMs;
  if (!stat.isDirectory()) return 0;
  let latest = stat.mtimeMs;
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    const childPath = path.resolve(targetPath, entry.name);
    const childMtime = getLatestMtimeMs(childPath);
    if (childMtime > latest) latest = childMtime;
  }
  return latest;
}

async function ensureProductionDistBuilt(): Promise<void> {
  const rootDir = process.cwd();
  const distIndex = path.resolve(rootDir, 'dist', 'index.html');
  const distAssetsDir = path.resolve(rootDir, 'dist', 'assets');
  const hasCss =
    fs.existsSync(distAssetsDir) &&
    fs.readdirSync(distAssetsDir).some((file) => file.endsWith('.css'));

  let needsRebuild = !fs.existsSync(distIndex) || !hasCss;
  if (!needsRebuild) {
    const distMtime = fs.statSync(distIndex).mtimeMs;
    const latestSrcMtime = Math.max(
      getLatestMtimeMs(path.resolve(rootDir, 'src')),
      getLatestMtimeMs(path.resolve(rootDir, 'index.html'))
    );
    if (latestSrcMtime > distMtime) {
      needsRebuild = true;
    }
  }

  if (needsRebuild) {
    await execFileAsync('npm', ['run', 'build'], {
      cwd: rootDir,
      timeout: 120000,
    });
  }
}

interface ZipEntryInput {
  name: string;
  data: Buffer;
}

function collectDirectoryEntries(
  dirPath: string,
  zipPrefix: string,
  out: ZipEntryInput[],
  excludeNames: Set<string> = new Set()
): void {
  if (!fs.existsSync(dirPath)) return;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (excludeNames.has(entry.name)) continue;
    const fullPath = path.resolve(dirPath, entry.name);
    const zipPath = zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      collectDirectoryEntries(fullPath, zipPath, out, excludeNames);
    } else if (entry.isFile()) {
      out.push({ name: zipPath, data: fs.readFileSync(fullPath) });
    }
  }
}

export function buildStandardZipBuffer(entries: ZipEntryInput[]): Buffer {
  const now = new Date();
  const dosTime =
    ((now.getUTCHours() & 0x1f) << 11) |
    ((now.getUTCMinutes() & 0x3f) << 5) |
    ((now.getUTCSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getUTCFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getUTCMonth() + 1) & 0x0f) << 5) |
    (now.getUTCDate() & 0x1f);

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const rawData = entry.data;
    const crc = zlib.crc32(rawData) >>> 0;

    let method = 0;
    let compData = rawData;
    if (rawData.length > 0) {
      const deflated = zlib.deflateRawSync(rawData, { level: 6 });
      if (deflated.length < rawData.length) {
        method = 8;
        compData = deflated;
      }
    }

    const flags = 0x0800; // UTF-8 filename, NO bit-3 data descriptor (classic PKZIP 2.0)

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(flags, 6);
    localHdr.writeUInt16LE(method, 8);
    localHdr.writeUInt16LE(dosTime, 10);
    localHdr.writeUInt16LE(dosDate, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(compData.length, 18);
    localHdr.writeUInt32LE(rawData.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    localParts.push(localHdr, nameBuf, compData);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE((3 << 8) | 20, 4); // Unix + PKZIP 2.0
    centralHdr.writeUInt16LE(20, 6);
    centralHdr.writeUInt16LE(flags, 8);
    centralHdr.writeUInt16LE(method, 10);
    centralHdr.writeUInt16LE(dosTime, 12);
    centralHdr.writeUInt16LE(dosDate, 14);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(compData.length, 20);
    centralHdr.writeUInt32LE(rawData.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt16LE(0, 30);
    centralHdr.writeUInt16LE(0, 32);
    centralHdr.writeUInt16LE(0, 34);
    centralHdr.writeUInt16LE(0, 36);
    centralHdr.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    centralHdr.writeUInt32LE(offset, 42);

    centralParts.push(centralHdr, nameBuf);
    offset += localHdr.length + nameBuf.length + compData.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function escapeHtmlAttr(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildStandaloneAdminReelsFiles(): {
  html: string;
  css: string;
  js: string;
  php: string;
  htaccess: string;
  readme: string;
} {
  const info = getPublicLicenseInfo();
  const defaultWa = escapeHtmlAttr(info.contactWhatsapp || '');
  const defaultTiktok = escapeHtmlAttr(info.contactTiktok || '');
  const defaultSite = escapeHtmlAttr(info.portalUrl || 'https://limopancer.com');
  const defaultAnnouncement = escapeHtmlAttr(info.announcement || '');

  const html = `<!doctype html>
<html lang="id">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>newfixpanel · Panel Admin ReelsCutter (limopancer.com/reels/)</title>
    <meta
      name="description"
      content="Panel Admin Sewa Lisensi ReelsCutter (1 User 1 Key) untuk limopancer.com/reels/"
    />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap"
      rel="stylesheet"
    />
    <link rel="stylesheet" href="./style.css" />
  </head>
  <body>
    <header class="topbar">
      <div class="container topbar-inner">
        <div class="brand-lockup">
          <div class="brand-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18"/><path d="M3 7.5h4"/><path d="M3 12h18"/><path d="M3 16.5h4"/><path d="M17 3v18"/><path d="M17 7.5h4"/><path d="M17 16.5h4"/></svg>
          </div>
          <div>
            <span class="brand">newfixpanel · Panel Admin ReelsCutter</span>
            <span class="subbrand">limopancer.com/reels/</span>
          </div>
        </div>
        <div id="topbar-actions" class="topbar-actions hidden">
          <button id="btn-refresh" type="button" class="btn btn-outline">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
            <span>Segarkan</span>
          </button>
          <button id="btn-logout" type="button" class="btn btn-danger-outline">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>
            <span>Keluar Admin</span>
          </button>
        </div>
      </div>
    </header>

    <main class="container page-main">
      <!-- ADMIN LOGIN (Hanya Sandi Admin, bersih & langsung pakai) -->
      <section id="auth-section" class="auth-wrap">
        <div class="card auth-card rc-fade-up">
          <div class="auth-head">
            <div class="auth-icon" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/></svg>
            </div>
            <div>
              <p class="eyebrow">Panel Admin · limopancer.com/reels/</p>
              <h1 id="auth-heading">Masuk Panel Admin Sewa Lisensi</h1>
            </div>
          </div>
          <p id="auth-desc" class="muted">
            Masukkan password admin untuk mengelola penyewa, masa aktif kunci, kuota harian, reset perangkat (1 User 1 Key), dan integrasi limopancer.com/reels/.
          </p>

          <form id="auth-form" class="stack-form auth-form">
            <div class="field">
              <label id="passcode-label" for="admin-passcode">Password Admin</label>
              <input
                id="admin-passcode"
                type="password"
                required
                minlength="6"
                autocomplete="current-password"
                placeholder="Masukkan password admin (min. 6 karakter)"
              />
            </div>

            <div id="auth-error" class="alert alert-error hidden"></div>

            <button id="btn-login-submit" type="submit" class="btn btn-dark full">
              Masuk Panel Admin
            </button>
          </form>

          <div class="auth-info-box">
            <div class="auth-info-title">File ZIP Hosting &amp; GitHub APK Tersedia Setelah Login Admin:</div>
            <ul class="mono auth-info-list">
              <li>1. rellscut.zip (Build → newfixapk.apk)</li>
              <li>2. newfixpanel.zip (Upload ke limopancer.com/reels/)</li>
              <li>3. ReelsCutter-Hosting-FullStack.zip (Opsional Node.js)</li>
            </ul>
          </div>
        </div>
      </section>

      <!-- DASHBOARD -->
      <section id="dashboard-section" class="dashboard hidden rc-fade-up">
        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-head">
              <div>
                <div class="kpi-label">Total Kunci</div>
                <div id="kpi-total" class="kpi-value">0</div>
              </div>
              <div class="kpi-icon kpi-icon-slate" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>
              </div>
            </div>
          </div>
          <div class="kpi-card">
            <div class="kpi-head">
              <div>
                <div class="kpi-label">Lisensi Aktif</div>
                <div id="kpi-active" class="kpi-value text-green">0</div>
              </div>
              <div class="kpi-icon kpi-icon-green" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></svg>
              </div>
            </div>
          </div>
          <div class="kpi-card">
            <div class="kpi-head">
              <div>
                <div class="kpi-label">Perangkat Terikat</div>
                <div id="kpi-bound" class="kpi-value text-blue">0</div>
              </div>
              <div class="kpi-icon kpi-icon-blue" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/></svg>
              </div>
            </div>
          </div>
          <div class="kpi-card">
            <div class="kpi-head">
              <div>
                <div class="kpi-label">Video Hari Ini</div>
                <div id="kpi-jobs" class="kpi-value">0</div>
              </div>
              <div class="kpi-icon kpi-icon-slate" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/></svg>
              </div>
            </div>
          </div>
        </div>

        <div id="banner-msg" class="alert alert-success hidden"></div>
        <div id="banner-err" class="alert alert-error hidden"></div>

        <div class="tabs">
          <button type="button" class="tab-btn active" data-tab="licenses">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/></svg>
            <span>Kelola Lisensi, Kuota &amp; Waktu</span>
          </button>
          <button type="button" class="tab-btn" data-tab="settings">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>
            <span>WA, TikTok, Pengumuman &amp; Sandi</span>
          </button>
          <button type="button" class="tab-btn" data-tab="packages">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/></svg>
            <span>Status Koneksi newfixapk</span>
          </button>
        </div>

        <!-- TAB: LICENSES -->
        <div id="tab-licenses" class="tab-panel">
          <div class="grid-main">
            <form id="create-license-form" class="card stack-form">
              <div class="form-head-row">
                <h2>Buat Kunci Lisensi Baru</h2>
                <button id="btn-preset-owner" type="button" class="preset-btn">Preset OWNER</button>
              </div>
              <div class="field">
                <label for="custom-key">Kode Lisensi (Manual / Acak)</label>
                <input
                  id="custom-key"
                  type="text"
                  maxlength="40"
                  placeholder="Kosongkan = acak · atau ketik misal: OWNER"
                  class="input-key-mono"
                />
                <span class="field-hint">Isi manual misalnya <strong>OWNER</strong> / <strong>VIP-01</strong>, atau kosongkan untuk kode acak RC-XXXX.</span>
              </div>
              <div class="field">
                <label for="cust-name">Nama / Catatan Penyewa</label>
                <input id="cust-name" type="text" placeholder="Contoh: Owner / Budi Santoso" />
              </div>
              <div class="field">
                <label for="cust-contact">WhatsApp / Email Penyewa (Opsional)</label>
                <input id="cust-contact" type="text" placeholder="0812xxxx / email" />
              </div>
              <div class="field">
                <label for="plan-select">Paket Sewa</label>
                <select id="plan-select">
                  <option value="trial">Trial (1 Hari)</option>
                  <option value="weekly">Mingguan (7 Hari)</option>
                  <option value="monthly" selected>Bulanan (30 Hari)</option>
                  <option value="yearly">Tahunan (365 Hari)</option>
                  <option value="custom">Custom Hari</option>
                </select>
              </div>
              <div class="grid-3">
                <div class="field">
                  <label for="dur-days">Durasi (Hr)</label>
                  <input id="dur-days" type="number" min="1" max="3650" value="30" />
                </div>
                <div class="field">
                  <label for="daily-limit">Kuota/Hr</label>
                  <input id="daily-limit" type="number" min="0" max="1000" value="20" title="0 = Unlimited" />
                </div>
                <div class="field">
                  <label for="batch-count">Jumlah</label>
                  <input id="batch-count" type="number" min="1" max="20" value="1" />
                </div>
              </div>
              <p class="muted">Kuota/Hr = 0 berarti unlimited. Kunci langsung berstatus <strong>Aktif</strong> dan siap login di APK.</p>
              <div class="field">
                <label for="lic-notes">Catatan Order (Opsional)</label>
                <input id="lic-notes" type="text" placeholder="Transfer BCA / Order #101" />
              </div>
              <button type="submit" class="btn btn-primary full">Buat Kunci Lisensi</button>
            </form>

            <div class="card table-card">
              <div class="table-toolbar">
                <div class="filter-pills">
                  <button type="button" class="pill active" data-status="all">Semua</button>
                  <button type="button" class="pill" data-status="active">Aktif</button>
                  <button type="button" class="pill" data-status="expired">Habis</button>
                  <button type="button" class="pill" data-status="suspended">Ditangguhkan</button>
                </div>
                <input id="search-input" type="search" placeholder="Cari key / nama / perangkat..." />
              </div>
              <div id="licenses-cards" class="mobile-cards"></div>
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Kunci &amp; Penyewa</th>
                      <th>Batas Waktu</th>
                      <th>Perangkat (1 Key)</th>
                      <th>Kuota</th>
                      <th>Status</th>
                      <th class="right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody id="licenses-tbody"></tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        <!-- TAB: SETTINGS & ADMIN PASSWORD -->
        <div id="tab-settings" class="tab-panel hidden">
          <div class="grid-2">
            <form id="settings-form" class="card stack-form">
              <h2>Pengaturan WA Admin, TikTok &amp; Pengumuman User</h2>
              <div class="field">
                <label for="set-wa">Nomor / Link WhatsApp Admin</label>
                <input id="set-wa" type="text" value="${defaultWa}" placeholder="6281234567890" />
              </div>
              <div class="field">
                <label for="set-tiktok">Username / Link TikTok Admin</label>
                <input id="set-tiktok" type="text" value="${defaultTiktok}" placeholder="@limopancer" />
              </div>
              <div class="field">
                <label for="set-portal">Website Utama</label>
                <input id="set-portal" type="url" value="${defaultSite}" placeholder="https://limopancer.com" />
              </div>
              <div class="field">
                <label for="set-announcement">Pengumuman ke User (Kosongkan untuk sembunyikan)</label>
                <textarea id="set-announcement" rows="3" maxlength="400" placeholder="Tulis pengumuman untuk user aplikasi...">${defaultAnnouncement}</textarea>
              </div>
              <button type="submit" class="btn btn-dark full">Simpan Kontak &amp; Pengumuman</button>
            </form>

            <div class="stack-form">
              <form id="password-form" class="card stack-form">
                <h2>Ganti Sandi Admin</h2>
                <div class="field">
                  <label for="old-pass">Sandi Admin Lama</label>
                  <input id="old-pass" type="password" required minlength="6" placeholder="Sandi saat ini" />
                </div>
                <div class="field">
                  <label for="new-pass">Sandi Admin Baru</label>
                  <input id="new-pass" type="password" required minlength="6" placeholder="Minimal 6 karakter" />
                </div>
                <button type="submit" class="btn btn-outline full">Perbarui Sandi Admin</button>
              </form>

              <div class="card stack-form">
                <h2>API Integrasi (Opsional)</h2>
                <div class="code-box mono" id="verify-endpoint-box"></div>
                <div class="code-box mono" id="int-key-preview">LP-INT-••••</div>
                <button id="btn-regen-key" type="button" class="btn btn-outline">Buat / Lihat Key Integrasi</button>
              </div>
            </div>
          </div>
        </div>

        <!-- TAB: CONNECTION INFO FOR NEWFIXAPK -->
        <div id="tab-packages" class="tab-panel hidden">
          <div class="grid-2">
            <div class="card stack-form">
              <h2>Koneksi Langsung newfixapk ↔ limopancer.com/reels/</h2>
              <p class="muted">
                Aplikasi Android <strong>newfixapk.apk</strong> sudah terhubung otomatis ke endpoint PHP di folder ini (<code>api.php</code>). Anda tidak perlu setup VPS/Node.js atau database MySQL.
              </p>
              <div class="endpoint-list">
                <div><code>GET ?route=/api/license/public-info</code> — WA, TikTok &amp; Pengumuman ke APK</div>
                <div><code>POST ?route=/api/license/activate</code> — Login &amp; kunci 1 User 1 Key di APK</div>
                <div><code>GET ?route=/api/license/me</code> — Cek status aktif, masa sewa &amp; hapus/blokir</div>
                <div><code>POST ?route=/api/license/consume</code> — Potong kuota harian saat proses video</div>
              </div>
            </div>
            <div class="card stack-form">
              <h2>Panduan Cepat Kelola Key</h2>
              <ol class="guide-steps">
                <li>Buat kunci baru di tab <strong>Kelola Lisensi, Kuota &amp; Waktu</strong>.</li>
                <li>Klik <strong>Salin Key</strong> lalu kirim ke penyewa.</li>
                <li>Penyewa cukup buka <strong>newfixapk</strong> dan memasukkan kunci tersebut.</li>
                <li>Jika penyewa ganti HP, klik <strong>Reset HP</strong>.</li>
                <li>Ubah masa sewa dengan <strong>+30h</strong> / <strong>Atur Hari</strong>, atur kuota dengan <strong>Atur Kuota</strong>, atau putuskan akses lewat <strong>Bekukan</strong> / <strong>Hapus</strong>.</li>
              </ol>
            </div>
          </div>
        </div>
      </section>
    </main>

    <!-- INLINE MODAL: ATUR BATAS WAKTU KEY -->
    <div id="days-modal" class="modal-backdrop hidden">
      <div class="card modal-card stack-form rc-modal-in">
        <h2>Atur Batas Waktu Key</h2>
        <p id="days-modal-label" class="muted"></p>
        <div class="field">
          <label for="days-modal-input">Masa Aktif Baru (Hari, dihitung mulai sekarang)</label>
          <input id="days-modal-input" type="number" min="1" max="3650" value="30" />
          <div class="preset-row">
            <button type="button" class="preset-btn days-preset" data-days="7">7 Hari</button>
            <button type="button" class="preset-btn days-preset" data-days="30">30 Hari</button>
            <button type="button" class="preset-btn days-preset" data-days="90">90 Hari</button>
            <button type="button" class="preset-btn days-preset" data-days="365">365 Hari</button>
          </div>
        </div>
        <div class="modal-actions">
          <button id="days-modal-cancel" type="button" class="btn btn-outline">Batal</button>
          <button id="days-modal-save" type="button" class="btn btn-primary">Simpan Batas Waktu</button>
        </div>
      </div>
    </div>

    <!-- INLINE MODAL: ATUR KUOTA HARIAN KEY -->
    <div id="quota-modal" class="modal-backdrop hidden">
      <div class="card modal-card stack-form rc-modal-in">
        <h2>Atur Kuota Harian Key</h2>
        <p id="quota-modal-label" class="muted"></p>
        <div class="modal-usage-row">
          <span class="muted">Terpakai Hari Ini</span>
          <strong id="quota-modal-usage" class="mono">0 / 20</strong>
        </div>
        <div class="field">
          <label for="quota-modal-input">Limit Video per Hari (0 = Unlimited)</label>
          <input id="quota-modal-input" type="number" min="0" max="1000" value="20" />
          <div class="preset-row">
            <button type="button" class="preset-btn quota-preset" data-limit="0">Unlimited (0)</button>
            <button type="button" class="preset-btn quota-preset" data-limit="5">5/hr</button>
            <button type="button" class="preset-btn quota-preset" data-limit="15">15/hr</button>
            <button type="button" class="preset-btn quota-preset" data-limit="30">30/hr</button>
            <button type="button" class="preset-btn quota-preset" data-limit="50">50/hr</button>
            <button type="button" class="preset-btn quota-preset" data-limit="100">100/hr</button>
          </div>
        </div>
        <label class="check-box-row">
          <input id="quota-modal-reset" type="checkbox" />
          <span>Reset pemakaian hari ini menjadi 0</span>
        </label>
        <div class="modal-actions">
          <button id="quota-modal-cancel" type="button" class="btn btn-outline">Batal</button>
          <button id="quota-modal-save" type="button" class="btn btn-indigo">Simpan Kuota</button>
        </div>
      </div>
    </div>

    <script src="./app.js"></script>
  </body>
</html>
`;

  const css = `/* newfixpanel · Panel Admin ReelsCutter (limopancer.com/reels/) */
:root {
  --bg: #f8fafc;
  --surface: #ffffff;
  --ink: #0f172a;
  --muted: #475569;
  --border: #e2e8f0;
  --blue: #2563eb;
  --blue-dark: #1d4ed8;
  --indigo: #4f46e5;
  --indigo-dark: #4338ca;
  --green: #059669;
  --red: #dc2626;
}

@keyframes rcFadeUp {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes rcModalIn {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.rc-fade-up {
  animation: rcFadeUp 0.24s cubic-bezier(0.16, 1, 0.3, 1) both;
}

.rc-modal-in {
  animation: rcModalIn 0.2s cubic-bezier(0.16, 1, 0.3, 1) both;
}

* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

body {
  font-family: "DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  background: var(--bg);
  color: var(--ink);
  line-height: 1.5;
  font-size: 14px;
  -webkit-font-smoothing: antialiased;
}

.hidden {
  display: none !important;
}

.container {
  max-width: 1280px;
  margin: 0 auto;
  padding: 0 24px;
}

.topbar {
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--border);
  position: sticky;
  top: 0;
  z-index: 20;
}

.topbar-inner {
  height: 64px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.brand-lockup {
  display: flex;
  align-items: center;
  gap: 12px;
}

.brand-icon {
  width: 36px;
  height: 36px;
  border-radius: 9px;
  background: var(--ink);
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.brand {
  font-family: "Plus Jakarta Sans", "DM Sans", sans-serif;
  font-size: 16px;
  font-weight: 800;
  letter-spacing: -0.02em;
}

.subbrand {
  margin-left: 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--blue);
}

.topbar-actions {
  display: flex;
  gap: 8px;
}

.page-main {
  padding: 32px 24px;
}

.auth-wrap {
  max-width: 440px;
  margin: 40px auto;
}

.auth-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.auth-icon {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: var(--ink);
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 24px;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
}

.eyebrow {
  font-size: 12px;
  font-weight: 700;
  color: var(--blue);
  margin-bottom: 2px;
}

h1, h2 {
  font-family: "Plus Jakarta Sans", "DM Sans", sans-serif;
}

h1 {
  font-size: 19px;
  font-weight: 800;
  line-height: 1.25;
}

h2 {
  font-size: 16px;
  font-weight: 700;
}

.muted {
  color: var(--muted);
  font-size: 12px;
}

.stack-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.field label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 5px;
  color: #334155;
}

.field input,
.field select,
.field textarea,
.table-toolbar input {
  width: 100%;
  padding: 9px 12px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  font-size: 13px;
  font-family: inherit;
  background: #ffffff;
  color: var(--ink);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.field input:focus,
.field select:focus,
.field textarea:focus,
.table-toolbar input:focus {
  outline: none;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.14);
  border-color: var(--blue);
}

.grid-3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}

.grid-2 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 24px;
}

.grid-main {
  display: grid;
  grid-template-columns: 350px minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  background: #ffffff;
  border: 1px solid var(--border);
  border-radius: 14px;
  margin-bottom: 24px;
  overflow: hidden;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
}

.kpi-card {
  padding: 18px 20px;
  border-right: 1px solid var(--border);
}

.kpi-card:last-child {
  border-right: none;
}

.kpi-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.kpi-icon {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.kpi-icon-slate {
  background: #f1f5f9;
  color: #334155;
}

.kpi-icon-green {
  background: #ecfdf5;
  color: var(--green);
}

.kpi-icon-blue {
  background: #eff6ff;
  color: var(--blue);
}

.kpi-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--muted);
}

.kpi-value {
  font-family: "Plus Jakarta Sans", "DM Sans", sans-serif;
  font-size: 24px;
  font-weight: 800;
  margin-top: 4px;
  font-variant-numeric: tabular-nums;
}

.text-green {
  color: var(--green);
}

.text-blue {
  color: var(--blue);
}

.tabs {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 4px;
  background: #e2e8f0;
  border-radius: 10px;
  margin-bottom: 20px;
}

.tab-btn {
  border: none;
  background: transparent;
  padding: 8px 14px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
  border-radius: 7px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}

.tab-btn.active {
  background: #ffffff;
  color: var(--ink);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 9px 14px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid transparent;
  cursor: pointer;
  transition: transform 0.14s cubic-bezier(0.16, 1, 0.3, 1), background-color 0.15s ease, border-color 0.15s ease;
}

.btn:active,
.mini-btn:active,
.preset-btn:active {
  transform: scale(0.97);
}

.btn.full {
  width: 100%;
}

.btn-primary {
  background: var(--blue);
  color: #ffffff;
}

.btn-primary:hover {
  background: var(--blue-dark);
}

.btn-indigo {
  background: var(--indigo);
  color: #ffffff;
}

.btn-indigo:hover {
  background: var(--indigo-dark);
}

.btn-dark {
  background: var(--ink);
  color: #ffffff;
}

.btn-dark:hover {
  background: #1e293b;
}

.btn-outline {
  background: #ffffff;
  border-color: #cbd5e1;
  color: var(--ink);
}

.btn-outline:hover {
  background: #f8fafc;
}

.btn-danger-outline {
  background: #ffffff;
  border-color: #fecaca;
  color: var(--red);
}

.btn-danger-outline:hover {
  background: #fef2f2;
}

.alert {
  padding: 10px 14px;
  border-radius: 10px;
  font-size: 12px;
  margin-bottom: 16px;
  animation: rcFadeUp 0.2s cubic-bezier(0.16, 1, 0.3, 1) both;
}

.alert-error {
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
}

.alert-success {
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  color: #065f46;
}

.table-card {
  padding: 0;
  overflow: hidden;
}

.table-toolbar {
  padding: 14px 18px;
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  justify-content: space-between;
  align-items: center;
}

.table-toolbar input {
  max-width: 240px;
}

.filter-pills {
  display: flex;
  gap: 4px;
  background: #f1f5f9;
  padding: 3px;
  border-radius: 8px;
}

.pill {
  border: none;
  background: transparent;
  padding: 5px 10px;
  font-size: 11px;
  font-weight: 600;
  border-radius: 6px;
  color: var(--muted);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.pill.active {
  background: #ffffff;
  color: var(--ink);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05);
}

.table-wrap {
  overflow-x: auto;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

th {
  background: #f8fafc;
  text-align: left;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  color: var(--muted);
  font-weight: 600;
}

td {
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  vertical-align: middle;
}

tbody tr {
  transition: background-color 0.12s ease;
}

tbody tr:hover {
  background: #f8fafc;
}

.right {
  text-align: right;
  white-space: nowrap;
}

.mono {
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
}

.mini-btn {
  padding: 4px 8px;
  font-size: 11px;
  font-weight: 500;
  border-radius: 6px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  cursor: pointer;
  margin-left: 4px;
  margin-bottom: 3px;
  transition: transform 0.12s ease, background-color 0.12s ease, border-color 0.12s ease;
}

.mini-btn:hover {
  background: #f1f5f9;
}

.mini-btn.blue {
  border-color: #bfdbfe;
  background: #eff6ff;
  color: #1d4ed8;
}

.mini-btn.blue:hover {
  background: #dbeafe;
}

.mini-btn.indigo {
  border-color: #c7d2fe;
  background: #eef2ff;
  color: #4338ca;
}

.mini-btn.indigo:hover {
  background: #e0e7ff;
}

.mini-btn.red {
  border-color: #fecaca;
  background: #fef2f2;
  color: #b91c1c;
}

.mini-btn.red:hover {
  background: #fee2e2;
}

.form-head-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.preset-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.preset-btn {
  padding: 5px 10px;
  font-size: 11px;
  font-weight: 700;
  border-radius: 6px;
  border: 1px solid #bfdbfe;
  background: #eff6ff;
  color: #1d4ed8;
  cursor: pointer;
  transition: background-color 0.14s ease, transform 0.14s ease;
}

.preset-btn:hover {
  background: #dbeafe;
}

.modal-usage-row {
  padding: 10px 12px;
  background: #f8fafc;
  border: 1px solid var(--border);
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
}

.check-box-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  background: #eef2ff;
  border: 1px solid #c7d2fe;
  border-radius: 8px;
  font-size: 12px;
  color: #1e1b4b;
  cursor: pointer;
}

.check-box-row input {
  width: 16px;
  height: 16px;
  accent-color: var(--indigo);
}

.field-hint {
  display: block;
  margin-top: 4px;
  font-size: 11px;
  color: var(--muted);
}

.status-badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 8px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 700;
  border: 1px solid transparent;
}

.status-active {
  background: #ecfdf5;
  border-color: #a7f3d0;
  color: #047857;
}

.status-suspended {
  background: #fffbeb;
  border-color: #fde68a;
  color: #b45309;
}

.status-expired {
  background: #f1f5f9;
  border-color: #cbd5e1;
  color: #475569;
}

.status-revoked {
  background: #fef2f2;
  border-color: #fecaca;
  color: #b91c1c;
}

.auth-info-box {
  margin-top: 18px;
  padding: 12px 14px;
  border-radius: 10px;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  font-size: 11px;
  color: #1e3a8a;
}

.auth-info-title {
  font-weight: 700;
  margin-bottom: 6px;
}

.auth-info-list {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 3px;
  color: #1e40af;
}

.code-box {
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  padding: 12px;
  background: #f8fafc;
  border: 1px solid var(--border);
  border-radius: 8px;
  word-break: break-all;
  font-size: 12px;
}

.endpoint-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
  color: var(--muted);
}

.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.55);
  backdrop-filter: blur(2px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  z-index: 50;
}

.modal-card {
  width: 100%;
  max-width: 400px;
  box-shadow: 0 20px 35px -10px rgba(15, 23, 42, 0.25);
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.auth-form {
  margin-top: 16px;
}

.input-key-mono {
  text-transform: uppercase;
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
}

.key-title {
  font-weight: 700;
  color: var(--ink);
}

.table-empty-cell {
  text-align: center;
  color: var(--muted);
  padding: 28px 16px;
}

.mobile-cards {
  display: none;
}

.mobile-lic-card {
  padding: 16px;
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.mobile-lic-card:last-child {
  border-bottom: none;
}

.mobile-lic-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.mobile-lic-meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  padding: 10px;
  background: #f8fafc;
  border: 1px solid var(--border);
  border-radius: 8px;
  font-size: 11px;
}

.mobile-lic-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.guide-steps {
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
  color: var(--muted);
  line-height: 1.55;
}

@media (max-width: 960px) {
  .grid-main {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 720px) {
  .container {
    padding: 0 16px;
  }
  .page-main {
    padding: 20px 16px;
  }
  .topbar-inner {
    height: auto;
    min-height: 60px;
    padding: 10px 0;
    flex-wrap: wrap;
  }
  .kpi-card {
    border-right: none;
    border-bottom: 1px solid var(--border);
  }
  .kpi-card:last-child {
    border-bottom: none;
  }
  .subbrand {
    display: block;
    margin-left: 0;
    margin-top: 2px;
  }
  .table-wrap {
    display: none;
  }
  .mobile-cards {
    display: block;
  }
  .mini-btn {
    min-height: 40px;
    padding: 6px 12px;
    margin-left: 0;
    margin-bottom: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .rc-fade-up,
  .rc-modal-in,
  .alert {
    animation: none !important;
  }
  *,
  *::before,
  *::after {
    transition-duration: 0.01ms !important;
  }
}
`;

  const js = `(function () {
  var state = {
    token: '',
    needsSetup: false,
    licenses: [],
    statusFilter: 'all',
    searchQuery: '',
    editingLicenseId: '',
    editingQuotaId: ''
  };

  function el(id) {
    return document.getElementById(id);
  }

  function showBanner(msg, isError) {
    var okBox = el('banner-msg');
    var errBox = el('banner-err');
    if (okBox) okBox.classList.add('hidden');
    if (errBox) errBox.classList.add('hidden');
    var target = isError ? errBox : okBox;
    if (!target) return;
    target.textContent = msg;
    target.classList.remove('hidden');
  }

  function buildApiUrl(route) {
    return './api.php?route=' + encodeURIComponent(route);
  }

  function apiFetch(route, options) {
    var opts = options || {};
    var headers = Object.assign({}, opts.headers || {});
    if (state.token) {
      headers['Authorization'] = 'Bearer ' + state.token;
      headers['X-Admin-Token'] = state.token;
    }
    return fetch(buildApiUrl(route), Object.assign({}, opts, { headers: headers }));
  }

  async function safeJson(resp) {
    try {
      var text = await resp.text();
      if (!text) return {};
      return JSON.parse(text);
    } catch (_) {
      return {
        error: 'Respons server bukan JSON valid (HTTP ' + String(resp && resp.status ? resp.status : 0) + ').'
      };
    }
  }

  async function checkServerAuthStatus() {
    try {
      var resp = await fetch(buildApiUrl('/api/admin/auth-status'));
      if (resp.ok) {
        var data = await safeJson(resp);
        state.needsSetup = Boolean(data.needsSetup);
        el('auth-heading').textContent = state.needsSetup
          ? 'Buat Password Admin Pertama Kali'
          : 'Masuk Panel Admin Sewa Lisensi';
        el('auth-desc').textContent = state.needsSetup
          ? 'Panel siap digunakan. Buat password admin baru (min. 6 karakter) untuk mengunci panel admin ini.'
          : 'Masukkan password admin untuk mengelola penyewa, masa aktif kunci, reset perangkat (1 User 1 Key), dan integrasi limopancer.com/reels/.';
        el('passcode-label').textContent = state.needsSetup
          ? 'Buat Password Admin Baru'
          : 'Password Admin';
        el('btn-login-submit').textContent = state.needsSetup
          ? 'Simpan Password & Masuk Panel'
          : 'Masuk Panel Admin';
      }
    } catch (_) {
      el('auth-error').textContent = 'Pastikan file api.php ter-upload sejajar dengan index.html dan hosting mendukung PHP.';
      el('auth-error').classList.remove('hidden');
    }
  }

  async function loadOverview() {
    var resp = await apiFetch('/api/admin/overview');
    if (resp.status === 401) {
      logoutAdmin();
      return;
    }
    if (!resp.ok) {
      var errData = await safeJson(resp);
      showBanner(errData.error || 'Gagal memuat data admin.', true);
      return;
    }
    var data = await safeJson(resp);
    el('kpi-total').textContent = String((data.stats && data.stats.totalLicenses) || 0);
    el('kpi-active').textContent = String((data.stats && data.stats.activeLicenses) || 0);
    el('kpi-bound').textContent = String((data.stats && data.stats.boundDevices) || 0);
    el('kpi-jobs').textContent = String((data.stats && data.stats.jobsToday) || 0);
    state.licenses = Array.isArray(data.licenses) ? data.licenses : [];
    renderLicenses();

    if (data.integration) {
      el('set-wa').value = data.integration.contactWhatsapp || '';
      el('set-tiktok').value = data.integration.contactTiktok || '';
      el('set-portal').value = data.integration.portalUrl || 'https://limopancer.com';
      el('set-announcement').value = data.integration.announcement || '';
      el('int-key-preview').textContent = data.integration.integrationKeyPreview || 'LP-INT-••••';
    }
    var basePage = window.location.href.split('?')[0].split('#')[0].replace(/index\\.html$/i, '');
    if (!basePage.endsWith('/')) basePage += '/';
    var verifyBox = el('verify-endpoint-box');
    if (verifyBox) {
      verifyBox.textContent = basePage + 'api.php';
    }
  }

  function renderLicenses() {
    var tbody = el('licenses-tbody');
    var cardsWrap = el('licenses-cards');
    tbody.textContent = '';
    if (cardsWrap) cardsWrap.textContent = '';
    var q = state.searchQuery.trim().toLowerCase();
    var filtered = state.licenses.filter(function (lic) {
      if (state.statusFilter !== 'all' && lic.status !== state.statusFilter) return false;
      if (!q) return true;
      return (
        lic.key.toLowerCase().includes(q) ||
        lic.customerName.toLowerCase().includes(q) ||
        (lic.customerContact || '').toLowerCase().includes(q) ||
        (lic.boundDeviceLabel || '').toLowerCase().includes(q)
      );
    });

    if (!filtered.length) {
      var emptyTr = document.createElement('tr');
      var emptyTd = document.createElement('td');
      emptyTd.colSpan = 6;
      emptyTd.className = 'table-empty-cell';
      emptyTd.textContent = 'Belum ada lisensi yang sesuai.';
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);

      if (cardsWrap) {
        var emptyCard = document.createElement('div');
        emptyCard.className = 'table-empty-cell';
        emptyCard.textContent = 'Belum ada lisensi yang sesuai.';
        cardsWrap.appendChild(emptyCard);
      }
      return;
    }

    var statusMap = {
      active: ['Aktif', 'status-active'],
      suspended: ['Ditangguhkan', 'status-suspended'],
      expired: ['Kedaluwarsa', 'status-expired'],
      revoked: ['Dicabut', 'status-revoked']
    };

    function makeBtn(label, cls, fn) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'mini-btn ' + cls;
      b.textContent = label;
      b.addEventListener('click', fn);
      return b;
    }

    function appendLicenseActionButtons(container, lic) {
      container.appendChild(makeBtn('Salin Key', '', function () {
        if (navigator.clipboard) navigator.clipboard.writeText(lic.key);
        showBanner('Kode lisensi ' + lic.key + ' disalin.');
      }));
      container.appendChild(makeBtn('Info WA', '', function () {
        var waMsg = 'Halo ' + lic.customerName + ', berikut lisensi ReelsCutter (limopancer.com/reels/) Anda:\\nKode Lisensi: ' + lic.key + '\\nMasa Aktif: ' + lic.durationDays + ' Hari (1 User 1 Key)';
        if (navigator.clipboard) navigator.clipboard.writeText(waMsg);
        showBanner('Pesan info WA untuk ' + lic.key + ' disalin.');
      }));
      container.appendChild(makeBtn('+30h', '', function () {
        void licenseAction(lic.id, 'extend', 30);
      }));
      container.appendChild(makeBtn('Atur Hari', 'blue', function () {
        openDaysModal(lic);
      }));
      container.appendChild(makeBtn('Atur Kuota', 'indigo', function () {
        openQuotaModal(lic);
      }));
      if (lic.boundDeviceId) {
        container.appendChild(makeBtn('Reset HP', 'blue', function () {
          void licenseAction(lic.id, 'reset-device');
        }));
      }
      container.appendChild(
        makeBtn(lic.status === 'active' ? 'Bekukan' : 'Aktifkan', '', function () {
          void licenseAction(lic.id, lic.status === 'active' ? 'suspend' : 'activate');
        })
      );
      container.appendChild(makeBtn('Hapus', 'red', function () {
        void deleteLicense(lic.id, lic.key);
      }));
    }

    filtered.forEach(function (lic) {
      var durText = lic.expiresAt
        ? Math.max(0, Math.ceil((new Date(lic.expiresAt).getTime() - Date.now()) / 86400000)) + 'h lagi (s/d ' + new Date(lic.expiresAt).toLocaleDateString('id-ID') + ')'
        : 'Siap dipakai · ' + lic.durationDays + ' hari';
      var devText = lic.boundDeviceId ? (lic.boundDeviceLabel || 'Terkunci 1 Perangkat') : 'Belum terikat';
      var quotaText = String(lic.usageCountToday || 0) + '/' + (lic.dailyLimit === 0 ? '∞' : lic.dailyLimit);
      var infoStatus = statusMap[lic.status] || [lic.status, 'status-expired'];

      var tr = document.createElement('tr');

      var tdKey = document.createElement('td');
      var keyLine = document.createElement('div');
      keyLine.className = 'mono key-title';
      keyLine.textContent = lic.key;
      var custLine = document.createElement('div');
      custLine.textContent = lic.customerName + (lic.customerContact ? ' · ' + lic.customerContact : '');
      tdKey.appendChild(keyLine);
      tdKey.appendChild(custLine);

      var tdDur = document.createElement('td');
      tdDur.textContent = durText;

      var tdDev = document.createElement('td');
      tdDev.textContent = devText;

      var tdQuota = document.createElement('td');
      tdQuota.className = 'mono';
      tdQuota.textContent = quotaText;

      var tdStatus = document.createElement('td');
      var badge = document.createElement('span');
      badge.className = 'status-badge ' + infoStatus[1];
      badge.textContent = infoStatus[0];
      tdStatus.appendChild(badge);

      var tdAct = document.createElement('td');
      tdAct.className = 'right';
      appendLicenseActionButtons(tdAct, lic);

      tr.appendChild(tdKey);
      tr.appendChild(tdDur);
      tr.appendChild(tdDev);
      tr.appendChild(tdQuota);
      tr.appendChild(tdStatus);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);

      if (cardsWrap) {
        var card = document.createElement('div');
        card.className = 'mobile-lic-card';

        var top = document.createElement('div');
        top.className = 'mobile-lic-top';
        var topLeft = document.createElement('div');
        var cKeyEl = document.createElement('div');
        cKeyEl.className = 'mono key-title';
        cKeyEl.textContent = lic.key;
        var cNameEl = document.createElement('div');
        cNameEl.className = 'muted';
        cNameEl.textContent = lic.customerName + (lic.customerContact ? ' · ' + lic.customerContact : '');
        topLeft.appendChild(cKeyEl);
        topLeft.appendChild(cNameEl);

        var cBadge = document.createElement('span');
        cBadge.className = 'status-badge ' + infoStatus[1];
        cBadge.textContent = infoStatus[0];
        top.appendChild(topLeft);
        top.appendChild(cBadge);

        var metaGrid = document.createElement('div');
        metaGrid.className = 'mobile-lic-meta';
        var mDur = document.createElement('div');
        mDur.textContent = 'Masa: ' + durText;
        var mQuota = document.createElement('div');
        mQuota.className = 'mono';
        mQuota.textContent = 'Kuota: ' + quotaText;
        var mDev = document.createElement('div');
        mDev.textContent = 'HP: ' + devText;
        metaGrid.appendChild(mDur);
        metaGrid.appendChild(mQuota);
        metaGrid.appendChild(mDev);

        var actionsRow = document.createElement('div');
        actionsRow.className = 'mobile-lic-actions';
        appendLicenseActionButtons(actionsRow, lic);

        card.appendChild(top);
        card.appendChild(metaGrid);
        card.appendChild(actionsRow);
        cardsWrap.appendChild(card);
      }
    });
  }

  function openDaysModal(lic) {
    state.editingLicenseId = lic.id;
    el('days-modal-label').textContent = 'Kunci: ' + lic.key + ' (' + lic.customerName + ')';
    el('days-modal-input').value = String(lic.durationDays || 30);
    el('days-modal').classList.remove('hidden');
  }

  function closeDaysModal() {
    state.editingLicenseId = '';
    el('days-modal').classList.add('hidden');
  }

  el('days-modal-cancel').addEventListener('click', closeDaysModal);
  el('days-modal-save').addEventListener('click', async function () {
    if (!state.editingLicenseId) return;
    var days = Math.max(1, Math.min(3650, Number(el('days-modal-input').value) || 30));
    var id = state.editingLicenseId;
    closeDaysModal();
    await licenseAction(id, 'set-days', { extraDays: days });
  });

  document.querySelectorAll('.days-preset').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var d = btn.getAttribute('data-days');
      if (d) el('days-modal-input').value = d;
    });
  });

  function openQuotaModal(lic) {
    state.editingQuotaId = lic.id;
    el('quota-modal-label').textContent = 'Kunci: ' + lic.key + ' (' + lic.customerName + ')';
    el('quota-modal-usage').textContent = String(lic.usageCountToday || 0) + ' / ' + (lic.dailyLimit === 0 ? '∞ Unlimited' : lic.dailyLimit);
    el('quota-modal-input').value = String(typeof lic.dailyLimit === 'number' ? lic.dailyLimit : 20);
    el('quota-modal-reset').checked = false;
    el('quota-modal').classList.remove('hidden');
  }

  function closeQuotaModal() {
    state.editingQuotaId = '';
    el('quota-modal').classList.add('hidden');
  }

  el('quota-modal-cancel').addEventListener('click', closeQuotaModal);
  el('quota-modal-save').addEventListener('click', async function () {
    if (!state.editingQuotaId) return;
    var raw = Number(el('quota-modal-input').value);
    var limit = Math.max(0, Math.min(1000, Number.isFinite(raw) ? Math.round(raw) : 20));
    var resetQuota = Boolean(el('quota-modal-reset').checked);
    var id = state.editingQuotaId;
    closeQuotaModal();
    await licenseAction(id, 'edit', { dailyLimit: limit, resetQuota: resetQuota });
  });

  document.querySelectorAll('.quota-preset').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var lim = btn.getAttribute('data-limit');
      if (lim !== null) el('quota-modal-input').value = lim;
    });
  });

  async function licenseAction(id, type, opts) {
    var payload = { id: id, type: type };
    if (typeof opts === 'number') {
      payload.extraDays = opts;
    } else if (opts && typeof opts === 'object') {
      if (typeof opts.extraDays === 'number') payload.extraDays = opts.extraDays;
      if (typeof opts.dailyLimit === 'number') payload.dailyLimit = opts.dailyLimit;
      if (typeof opts.resetQuota === 'boolean') payload.resetQuota = opts.resetQuota;
    }
    try {
      var resp = await apiFetch('/api/admin/licenses/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      var data = await safeJson(resp);
      if (resp.ok) {
        if (type === 'edit') {
          showBanner('Kuota harian lisensi diperbarui (' + (payload.dailyLimit === 0 ? 'Unlimited' : payload.dailyLimit + ' video/hari') + (payload.resetQuota ? ', pemakaian hari ini direset' : '') + ').');
        } else if (type === 'reset-quota') {
          showBanner('Pemakaian kuota harian berhasil direset ke 0.');
        } else {
          showBanner('Status & batas waktu lisensi berhasil diperbarui.');
        }
        await loadOverview();
      } else {
        showBanner(data.error || 'Gagal memperbarui lisensi.', true);
      }
    } catch (_) {
      showBanner('Gagal menghubungi server api.php saat memperbarui lisensi.', true);
    }
  }

  async function deleteLicense(id, keyLabel) {
    try {
      var resp = await apiFetch('/api/admin/licenses/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id })
      });
      var data = await safeJson(resp);
      if (resp.ok) {
        showBanner('Lisensi ' + (keyLabel || '') + ' dihapus.');
        await loadOverview();
      } else {
        showBanner(data.error || 'Gagal menghapus lisensi.', true);
      }
    } catch (_) {
      showBanner('Gagal menghubungi server api.php saat menghapus lisensi.', true);
    }
  }

  function logoutAdmin() {
    state.token = '';
    el('dashboard-section').classList.add('hidden');
    el('topbar-actions').classList.add('hidden');
    el('auth-section').classList.remove('hidden');
  }

  el('auth-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    el('auth-error').classList.add('hidden');
    await checkServerAuthStatus();
    var passcode = el('admin-passcode').value.trim();
    var route = state.needsSetup ? '/api/admin/claim-setup' : '/api/admin/login';
    try {
      var resp = await fetch(buildApiUrl(route), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcode })
      });
      var data = await safeJson(resp);
      if (!resp.ok || !data.token) {
        el('auth-error').textContent = data.error || 'Sandi admin salah.';
        el('auth-error').classList.remove('hidden');
        return;
      }
      state.token = data.token;
      el('admin-passcode').value = '';
      el('auth-section').classList.add('hidden');
      el('dashboard-section').classList.remove('hidden');
      el('topbar-actions').classList.remove('hidden');
      await loadOverview();
    } catch (_) {
      el('auth-error').textContent = 'Gagal memanggil api.php. Pastikan folder /reels/ berisi file api.php.';
      el('auth-error').classList.remove('hidden');
    }
  });

  el('btn-refresh').addEventListener('click', loadOverview);
  el('btn-logout').addEventListener('click', logoutAdmin);

  document.querySelectorAll('.tab-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var target = btn.getAttribute('data-tab');
      document.querySelectorAll('.tab-btn').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      el('tab-licenses').classList.toggle('hidden', target !== 'licenses');
      el('tab-settings').classList.toggle('hidden', target !== 'settings');
      el('tab-packages').classList.toggle('hidden', target !== 'packages');
    });
  });

  document.querySelectorAll('.pill').forEach(function (pill) {
    pill.addEventListener('click', function () {
      state.statusFilter = pill.getAttribute('data-status') || 'all';
      document.querySelectorAll('.pill').forEach(function (p) { p.classList.remove('active'); });
      pill.classList.add('active');
      renderLicenses();
    });
  });

  el('search-input').addEventListener('input', function (e) {
    state.searchQuery = e.target.value || '';
    renderLicenses();
  });

  el('plan-select').addEventListener('change', function (e) {
    var map = { trial: 1, weekly: 7, monthly: 30, yearly: 365, custom: 14 };
    el('dur-days').value = String(map[e.target.value] || 30);
  });

  el('custom-key').addEventListener('input', function (e) {
    var cleaned = (e.target.value || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    e.target.value = cleaned;
    el('batch-count').disabled = Boolean(cleaned);
    if (cleaned) el('batch-count').value = '1';
  });

  el('btn-preset-owner').addEventListener('click', function () {
    el('custom-key').value = 'OWNER';
    el('cust-name').value = 'Owner ReelsCutter';
    el('plan-select').value = 'yearly';
    el('dur-days').value = '3650';
    el('daily-limit').value = '0';
    el('batch-count').value = '1';
    el('batch-count').disabled = true;
    el('lic-notes').value = 'Akses Penuh Owner';
  });

  el('create-license-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      var cKey = el('custom-key').value.trim().toUpperCase();
      var cName = el('cust-name').value.trim() || (cKey ? ('Pemilik ' + cKey) : 'Penyewa ReelsCutter');
      var resp = await apiFetch('/api/admin/licenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customKey: cKey || undefined,
          customerName: cName,
          customerContact: el('cust-contact').value.trim(),
          plan: el('plan-select').value,
          durationDays: Number(el('dur-days').value),
          dailyLimit: Number(el('daily-limit').value),
          count: cKey ? 1 : Number(el('batch-count').value),
          notes: el('lic-notes').value.trim()
        })
      });
      var data = await safeJson(resp);
      if (resp.ok && data.licenses && data.licenses.length) {
        el('custom-key').value = '';
        el('batch-count').disabled = false;
        el('cust-name').value = '';
        el('cust-contact').value = '';
        el('lic-notes').value = '';
        showBanner('Berhasil buat kunci lisensi aktif: ' + data.licenses[0].key);
        await loadOverview();
      } else {
        showBanner(data.error || 'Gagal membuat lisensi.', true);
      }
    } catch (_) {
      showBanner('Gagal menghubungi server api.php saat membuat lisensi.', true);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  el('settings-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      var resp = await apiFetch('/api/admin/integration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contactWhatsapp: el('set-wa').value.trim(),
          contactTiktok: el('set-tiktok').value.trim(),
          portalUrl: el('set-portal').value.trim(),
          announcement: el('set-announcement').value.trim()
        })
      });
      var data = await safeJson(resp);
      if (resp.ok) {
        showBanner('Nomor WA Admin, TikTok Admin, dan Pengumuman ke User berhasil disimpan.');
        await loadOverview();
      } else {
        showBanner(data.error || 'Gagal menyimpan pengaturan.', true);
      }
    } catch (_) {
      showBanner('Gagal menghubungi server api.php saat menyimpan pengaturan.', true);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  el('password-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      var resp = await apiFetch('/api/admin/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          oldPasscode: el('old-pass').value.trim(),
          newPasscode: el('new-pass').value.trim()
        })
      });
      var data = await safeJson(resp);
      if (resp.ok) {
        el('old-pass').value = '';
        el('new-pass').value = '';
        showBanner('Sandi admin berhasil diperbarui.');
      } else {
        showBanner(data.error || 'Gagal mengganti sandi admin.', true);
      }
    } catch (_) {
      showBanner('Gagal menghubungi server api.php saat memperbarui sandi.', true);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  el('btn-regen-key').addEventListener('click', async function () {
    var btn = el('btn-regen-key');
    if (btn) btn.disabled = true;
    try {
      var resp = await apiFetch('/api/admin/integration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ regenerateKey: true })
      });
      var data = await safeJson(resp);
      if (resp.ok && data.newlyGeneratedKey) {
        el('int-key-preview').textContent = data.newlyGeneratedKey;
        showBanner('Key integrasi baru dibuat (salin sekarang): ' + data.newlyGeneratedKey);
      } else {
        showBanner(data.error || 'Gagal membuat ulang key integrasi.', true);
      }
    } catch (_) {
      showBanner('Gagal menghubungi server api.php.', true);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  void checkServerAuthStatus();
})();
`;

  const php = `<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PATCH, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Admin-Token, X-License-Token, X-Integration-Key, Range');
header('Access-Control-Expose-Headers: Content-Length, Content-Range, Content-Type');

if (strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET')) === 'OPTIONS') {
  http_response_code(204);
  exit;
}

$dataDir = __DIR__ . '/data';
$storePath = $dataDir . '/licenses.json';

if (!is_dir($dataDir)) {
  @mkdir($dataDir, 0755, true);
}
if (!file_exists($dataDir . '/.htaccess')) {
  @file_put_contents($dataDir . '/.htaccess', "Order allow,deny\\nDeny from all\\n<IfModule mod_authz_core.c>\\nRequire all denied\\n</IfModule>\\n");
}
if (!file_exists($dataDir . '/index.php')) {
  @file_put_contents($dataDir . '/index.php', "<?php http_response_code(403); exit;\\n");
}

function sendJson(int $status, array $payload): void {
  http_response_code($status);
  echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
  exit;
}

function getHeaderValue(string $name): string {
  $upper = 'HTTP_' . strtoupper(str_replace('-', '_', $name));
  if (isset($_SERVER[$upper])) {
    return trim((string)$_SERVER[$upper]);
  }
  if ($name === 'Authorization' && isset($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
    return trim((string)$_SERVER['REDIRECT_HTTP_AUTHORIZATION']);
  }
  if (function_exists('getallheaders')) {
    foreach (getallheaders() as $k => $v) {
      if (strcasecmp((string)$k, $name) === 0) {
        return trim((string)$v);
      }
    }
  }
  return '';
}

function extractBearerOrCustomToken(string $customHeaderName): string {
  $custom = getHeaderValue($customHeaderName);
  if ($custom !== '') {
    return $custom;
  }
  $auth = getHeaderValue('Authorization');
  if (stripos($auth, 'Bearer ') === 0) {
    return trim(substr($auth, 7));
  }
  return '';
}

function base64UrlEncode(string $data): string {
  return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function base64UrlDecode(string $data): string {
  $pad = strlen($data) % 4;
  if ($pad > 0) {
    $data .= str_repeat('=', 4 - $pad);
  }
  $decoded = base64_decode(strtr($data, '-_', '+/'), true);
  return $decoded === false ? '' : $decoded;
}

function generateIntegrationKey(): array {
  $raw = 'LP-INT-' . strtoupper(bin2hex(random_bytes(16)));
  return [
    'rawKey' => $raw,
    'hash' => hash('sha256', $raw),
    'preview' => substr($raw, 0, 10) . '••••' . substr($raw, -4),
  ];
}

function generateLicenseKey(): string {
  $chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  $len = strlen($chars);
  $blocks = [];
  for ($b = 0; $b < 3; $b++) {
    $part = '';
    for ($i = 0; $i < 4; $i++) {
      $part .= $chars[random_int(0, $len - 1)];
    }
    $blocks[] = $part;
  }
  return 'RC-' . implode('-', $blocks);
}

function generateUuid(): string {
  $data = random_bytes(16);
  $data[6] = chr((ord($data[6]) & 0x0f) | 0x40);
  $data[8] = chr((ord($data[8]) & 0x3f) | 0x80);
  return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($data), 4));
}

function sanitizePublicHttpUrl(string $raw, string $fallback): string {
  $trimmed = trim($raw);
  if ($trimmed === '') return '';
  $parsed = @parse_url($trimmed);
  if (is_array($parsed) && isset($parsed['scheme'])) {
    $scheme = strtolower((string)$parsed['scheme']);
    if ($scheme === 'https' || $scheme === 'http') {
      return $trimmed;
    }
  }
  if (preg_match('/^[0-9+]{8,18}$/', $trimmed)) {
    $digits = preg_replace('/\\D/', '', $trimmed);
    return 'https://wa.me/' . $digits . '?text=Halo%20Admin%2C%20saya%20ingin%20sewa%20lisensi%20ReelsCutter';
  }
  if (preg_match('/^@[a-zA-Z0-9._]{2,32}$/', $trimmed)) {
    return 'https://www.tiktok.com/' . $trimmed;
  }
  return $fallback;
}

function defaultStore(): array {
  $initKey = generateIntegrationKey();
  return [
    'sessionSecret' => bin2hex(random_bytes(32)),
    'adminPassHash' => '',
    'integrationApiKeyHash' => $initKey['hash'],
    'integrationKeyPreview' => $initKey['preview'],
    'integrationConfig' => [
      'mode' => 'local',
      'remoteVerifyUrl' => '',
      'webhookCallbackUrl' => '',
      'portalUrl' => 'https://limopancer.com',
      'contactWhatsapp' => 'https://wa.me/6281234567890?text=Halo%20Admin%2C%20saya%20ingin%20sewa%20lisensi%20ReelsCutter',
      'contactTiktok' => 'https://www.tiktok.com/@limopancer',
      'announcement' => '',
    ],
    'licenses' => [],
  ];
}

function saveStore(string $path, array $store): void {
  $fp = @fopen($path, 'c+');
  if ($fp === false) {
    sendJson(500, ['error' => 'Gagal menulis file data/licenses.json. Periksa izin tulis folder /reels/data/.']);
  }
  flock($fp, LOCK_EX);
  ftruncate($fp, 0);
  rewind($fp);
  fwrite($fp, json_encode($store, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
  fflush($fp);
  flock($fp, LOCK_UN);
  fclose($fp);
}

function loadStore(string $path): array {
  if (!file_exists($path)) {
    $init = defaultStore();
    saveStore($path, $init);
    return $init;
  }
  $raw = @file_get_contents($path);
  if (!is_string($raw) || trim($raw) === '') {
    $init = defaultStore();
    saveStore($path, $init);
    return $init;
  }
  $decoded = json_decode($raw, true);
  if (!is_array($decoded) || !isset($decoded['licenses']) || !is_array($decoded['licenses'])) {
    $init = defaultStore();
    saveStore($path, $init);
    return $init;
  }
  if (empty($decoded['sessionSecret'])) {
    $decoded['sessionSecret'] = bin2hex(random_bytes(32));
    saveStore($path, $decoded);
  }
  return $decoded;
}

function signToken(array $payload, int $ttlSeconds, string $secret): string {
  $payload['exp'] = time() + $ttlSeconds;
  $encoded = base64UrlEncode((string)json_encode($payload));
  $sig = base64UrlEncode(hash_hmac('sha256', $encoded, $secret, true));
  return $encoded . '.' . $sig;
}

function verifyToken(string $token, string $secret): ?array {
  $parts = explode('.', $token);
  if (count($parts) !== 2) return null;
  $encoded = $parts[0];
  $sig = $parts[1];
  $expected = base64UrlEncode(hash_hmac('sha256', $encoded, $secret, true));
  if (!hash_equals($expected, $sig)) return null;
  $decoded = json_decode(base64UrlDecode($encoded), true);
  if (!is_array($decoded) || !isset($decoded['exp']) || (int)$decoded['exp'] < time()) {
    return null;
  }
  return $decoded;
}

function requireAdmin(array $store): void {
  $token = extractBearerOrCustomToken('X-Admin-Token');
  if ($token === '') {
    sendJson(401, ['error' => 'Sesi admin berakhir. Silakan login kembali.']);
  }
  $payload = verifyToken($token, (string)$store['sessionSecret']);
  if ($payload === null || ($payload['role'] ?? '') !== 'admin') {
    sendJson(401, ['error' => 'Token admin tidak valid.']);
  }
}

function requireIntegrationKey(array $store): void {
  $raw = getHeaderValue('X-Integration-Key');
  if ($raw === '') {
    sendJson(401, ['error' => 'Header X-Integration-Key wajib diisi.']);
  }
  $candidate = hash('sha256', $raw);
  if (!hash_equals((string)$store['integrationApiKeyHash'], $candidate)) {
    sendJson(401, ['error' => 'X-Integration-Key tidak valid.']);
  }
}

function refreshLicenseFields(array &$lic): bool {
  $dirty = false;
  $today = gmdate('Y-m-d');
  if (($lic['usageDate'] ?? '') !== $today) {
    $lic['usageDate'] = $today;
    $lic['usageCountToday'] = 0;
    $dirty = true;
  }
  if (($lic['status'] ?? '') === 'active' && !empty($lic['expiresAt'])) {
    $expTs = strtotime((string)$lic['expiresAt']);
    if ($expTs !== false && $expTs <= time()) {
      $lic['status'] = 'expired';
      $dirty = true;
    }
  }
  return $dirty;
}

function buildLicenseSessionPayload(array $lic): array {
  $expiresAt = !empty($lic['expiresAt']) ? (string)$lic['expiresAt'] : gmdate('c', time() + 86400);
  $expTs = strtotime($expiresAt);
  $daysRemaining = $expTs !== false ? max(0, (int)ceil(($expTs - time()) / 86400)) : (int)($lic['durationDays'] ?? 30);
  return [
    'id' => (string)$lic['id'],
    'key' => (string)$lic['key'],
    'customerName' => (string)($lic['customerName'] ?? 'Penyewa ReelsCutter'),
    'plan' => (string)($lic['plan'] ?? 'monthly'),
    'durationDays' => (int)($lic['durationDays'] ?? 30),
    'expiresAt' => $expiresAt,
    'daysRemaining' => $daysRemaining,
    'dailyLimit' => (int)($lic['dailyLimit'] ?? 0),
    'usageCountToday' => (int)($lic['usageCountToday'] ?? 0),
    'boundDeviceLabel' => (string)($lic['boundDeviceLabel'] ?? 'Perangkat Aktif'),
  ];
}

function getJsonBody(): array {
  $raw = file_get_contents('php://input');
  if (!is_string($raw) || trim($raw) === '') return [];
  $decoded = json_decode($raw, true);
  return is_array($decoded) ? $decoded : [];
}

function applyLicenseMutation(array &$lic, string $type, int $daysInput, array $body = []): void {
  if ($type === 'extend') {
    $extra = max(1, min(3650, $daysInput > 0 ? $daysInput : 30));
    $baseTs = time();
    if (!empty($lic['expiresAt'])) {
      $parsed = strtotime((string)$lic['expiresAt']);
      if ($parsed !== false && $parsed > $baseTs) {
        $baseTs = $parsed;
      }
    }
    $lic['expiresAt'] = gmdate('c', $baseTs + ($extra * 86400));
    $lic['durationDays'] = (int)($lic['durationDays'] ?? 30) + $extra;
    if (($lic['status'] ?? '') === 'expired') {
      $lic['status'] = 'active';
    }
  } elseif ($type === 'set-days') {
    $exactDays = max(1, min(3650, $daysInput > 0 ? $daysInput : 30));
    $lic['durationDays'] = $exactDays;
    if (!empty($lic['activatedAt'])) {
      $lic['expiresAt'] = gmdate('c', time() + ($exactDays * 86400));
    }
    if (($lic['status'] ?? '') === 'expired') {
      $lic['status'] = 'active';
    }
  } elseif ($type === 'edit') {
    if (array_key_exists('dailyLimit', $body)) {
      $lic['dailyLimit'] = max(0, min(1000, (int)$body['dailyLimit']));
    }
    if (array_key_exists('durationDays', $body)) {
      $exactDays = max(1, min(3650, (int)$body['durationDays']));
      $lic['durationDays'] = $exactDays;
      if (!empty($lic['activatedAt'])) {
        $lic['expiresAt'] = gmdate('c', time() + ($exactDays * 86400));
      }
      if (($lic['status'] ?? '') === 'expired') {
        $lic['status'] = 'active';
      }
    }
    if (!empty($body['resetQuota'])) {
      $lic['usageCountToday'] = 0;
      $lic['usageDate'] = gmdate('Y-m-d');
    }
    if (isset($body['customerName']) && trim((string)$body['customerName']) !== '') {
      $lic['customerName'] = substr(trim((string)$body['customerName']), 0, 80);
    }
    if (array_key_exists('notes', $body)) {
      $trimmedNotes = substr(trim((string)$body['notes']), 0, 200);
      $lic['notes'] = $trimmedNotes !== '' ? $trimmedNotes : null;
    }
  } elseif ($type === 'reset-quota') {
    $lic['usageCountToday'] = 0;
    $lic['usageDate'] = gmdate('Y-m-d');
  } elseif ($type === 'reset-device') {
    unset($lic['boundDeviceId'], $lic['boundDeviceLabel']);
  } elseif ($type === 'suspend') {
    $lic['status'] = 'suspended';
  } elseif ($type === 'revoke') {
    $lic['status'] = 'revoked';
  } elseif ($type === 'activate') {
    $lic['status'] = 'active';
    if (!empty($lic['expiresAt'])) {
      $expTs = strtotime((string)$lic['expiresAt']);
      if ($expTs !== false && $expTs <= time()) {
        $lic['expiresAt'] = gmdate('c', time() + (max(1, (int)($lic['durationDays'] ?? 30)) * 86400));
      }
    }
  }
}

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$route = isset($_GET['route']) ? (string)$_GET['route'] : '';
if ($route === '' && isset($_SERVER['PATH_INFO'])) {
  $route = (string)$_SERVER['PATH_INFO'];
}
$route = '/' . ltrim($route, '/');

$store = loadStore($storePath);

if ($method === 'GET' && ($route === '/api/health' || $route === '/')) {
  sendJson(200, ['ok' => true, 'panel' => 'newfixpanel']);
}

if ($method === 'GET' && $route === '/api/license/public-info') {
  $cfg = $store['integrationConfig'];
  sendJson(200, [
    'brand' => 'ReelsCutter',
    'poweredBy' => 'limopancer.com',
    'mode' => 'local',
    'portalUrl' => $cfg['portalUrl'] ?? 'https://limopancer.com',
    'contactWhatsapp' => $cfg['contactWhatsapp'] ?? '',
    'contactTiktok' => $cfg['contactTiktok'] ?? '',
    'announcement' => $cfg['announcement'] ?? '',
  ]);
}

if ($method === 'POST' && $route === '/api/license/activate') {
  $body = getJsonBody();
  $key = strtoupper(trim((string)($body['licenseKey'] ?? '')));
  $deviceId = substr(trim((string)($body['deviceId'] ?? '')), 0, 128);
  $deviceLabel = substr(trim((string)($body['deviceLabel'] ?? 'Perangkat Aktif')), 0, 80);

  if ($key === '') {
    sendJson(400, ['error' => 'Masukkan kode lisensi sewa Anda terlebih dahulu.']);
  }
  if (strlen($deviceId) < 8) {
    sendJson(400, ['error' => 'Identitas perangkat tidak valid.']);
  }

  $foundIdx = -1;
  foreach ($store['licenses'] as $idx => $lic) {
    if (strtoupper((string)($lic['key'] ?? '')) === $key) {
      $foundIdx = $idx;
      break;
    }
  }
  if ($foundIdx === -1) {
    sendJson(403, ['error' => 'Kode lisensi tidak ditemukan. Hubungi admin untuk menyewa lisensi resmi.']);
  }

  $lic = &$store['licenses'][$foundIdx];
  refreshLicenseFields($lic);

  if (($lic['status'] ?? '') === 'revoked') {
    saveStore($storePath, $store);
    sendJson(403, ['error' => 'Lisensi ini telah dicabut oleh admin.']);
  }
  if (($lic['status'] ?? '') === 'suspended') {
    saveStore($storePath, $store);
    sendJson(403, ['error' => 'Lisensi sedang ditangguhkan sementara oleh admin.']);
  }
  if (($lic['status'] ?? '') === 'expired') {
    saveStore($storePath, $store);
    sendJson(403, ['error' => 'Masa sewa lisensi telah berakhir. Silakan perpanjang melalui admin.']);
  }

  if (!empty($lic['boundDeviceId']) && $lic['boundDeviceId'] !== $deviceId) {
    sendJson(403, ['error' => 'Lisensi ini sudah terkunci pada perangkat lain (' . ($lic['boundDeviceLabel'] ?? 'Perangkat Terdaftar') . '). Hubungi admin untuk Reset HP.']);
  }

  if (empty($lic['activatedAt'])) {
    $lic['activatedAt'] = gmdate('c');
    $days = max(1, (int)($lic['durationDays'] ?? 30));
    $lic['expiresAt'] = gmdate('c', time() + ($days * 86400));
  }
  $lic['boundDeviceId'] = $deviceId;
  $lic['boundDeviceLabel'] = $deviceLabel !== '' ? $deviceLabel : 'Perangkat Pengguna';
  $lic['lastUsedAt'] = gmdate('c');
  saveStore($storePath, $store);

  $session = buildLicenseSessionPayload($lic);
  $token = signToken([
    'role' => 'license',
    'licenseId' => (string)$lic['id'],
    'key' => (string)$lic['key'],
    'deviceId' => $deviceId,
  ], 2592000, (string)$store['sessionSecret']);

  sendJson(200, [
    'token' => $token,
    'license' => $session,
  ]);
}

if (($method === 'GET' || $method === 'POST') && $route === '/api/license/me') {
  $token = extractBearerOrCustomToken('X-License-Token');
  if ($token === '') {
    sendJson(401, ['error' => 'Token lisensi tidak ditemukan.']);
  }
  $payload = verifyToken($token, (string)$store['sessionSecret']);
  if ($payload === null || ($payload['role'] ?? '') !== 'license') {
    sendJson(401, ['error' => 'Sesi lisensi tidak valid atau kedaluwarsa.']);
  }

  $foundIdx = -1;
  foreach ($store['licenses'] as $idx => $lic) {
    if (($lic['id'] ?? '') === ($payload['licenseId'] ?? '')) {
      $foundIdx = $idx;
      break;
    }
  }
  if ($foundIdx === -1) {
    sendJson(401, ['error' => 'Kunci lisensi telah dihapus oleh admin.']);
  }

  $lic = &$store['licenses'][$foundIdx];
  if (refreshLicenseFields($lic)) {
    saveStore($storePath, $store);
  }
  if (($lic['status'] ?? '') !== 'active') {
    sendJson(401, ['error' => 'Status lisensi saat ini: ' . ($lic['status'] ?? 'nonaktif') . '.']);
  }
  if (empty($lic['boundDeviceId']) || $lic['boundDeviceId'] !== ($payload['deviceId'] ?? '')) {
    sendJson(401, ['error' => 'Perangkat telah direset admin. Silakan masukkan ulang kode lisensi Anda.']);
  }

  sendJson(200, ['license' => buildLicenseSessionPayload($lic)]);
}

if ($method === 'POST' && $route === '/api/license/consume') {
  $token = extractBearerOrCustomToken('X-License-Token');
  if ($token === '') {
    sendJson(401, ['error' => 'Token lisensi tidak ditemukan. Silakan masuk ulang.']);
  }
  $payload = verifyToken($token, (string)$store['sessionSecret']);
  if ($payload === null || ($payload['role'] ?? '') !== 'license') {
    sendJson(401, ['error' => 'Sesi lisensi berakhir. Silakan masukkan kode lisensi lagi.']);
  }

  $foundIdx = -1;
  foreach ($store['licenses'] as $idx => $lic) {
    if (($lic['id'] ?? '') === ($payload['licenseId'] ?? '')) {
      $foundIdx = $idx;
      break;
    }
  }
  if ($foundIdx === -1) {
    sendJson(401, ['error' => 'Lisensi telah dihapus oleh admin.']);
  }

  $lic = &$store['licenses'][$foundIdx];
  refreshLicenseFields($lic);

  if (($lic['status'] ?? '') !== 'active') {
    saveStore($storePath, $store);
    sendJson(401, ['error' => 'Lisensi tidak aktif (' . ($lic['status'] ?? 'expired') . '). Hubungi admin.']);
  }
  if (empty($lic['boundDeviceId']) || $lic['boundDeviceId'] !== ($payload['deviceId'] ?? '')) {
    sendJson(401, ['error' => 'Perangkat direset atau dipindahkan admin. Silakan aktifkan ulang kode lisensi.']);
  }

  $dailyLimit = (int)($lic['dailyLimit'] ?? 0);
  $usedToday = (int)($lic['usageCountToday'] ?? 0);
  if ($dailyLimit > 0 && $usedToday >= $dailyLimit) {
    sendJson(403, ['error' => 'Kuota harian tercapai (' . $dailyLimit . ' video/hari). Tunggu besok atau hubungi admin.']);
  }

  $lic['usageCountToday'] = $usedToday + 1;
  $lic['totalJobsRun'] = (int)($lic['totalJobsRun'] ?? 0) + 1;
  $lic['lastUsedAt'] = gmdate('c');
  saveStore($storePath, $store);

  sendJson(200, [
    'ok' => true,
    'license' => buildLicenseSessionPayload($lic),
  ]);
}

if ($method === 'GET' && $route === '/api/admin/auth-status') {
  sendJson(200, [
    'needsSetup' => empty($store['adminPassHash']),
    'envOverride' => false,
  ]);
}

if ($method === 'POST' && $route === '/api/admin/claim-setup') {
  if (!empty($store['adminPassHash'])) {
    sendJson(400, ['error' => 'Sandi admin sudah dibuat sebelumnya.']);
  }
  $body = getJsonBody();
  $pass = trim((string)($body['passcode'] ?? ''));
  if (strlen($pass) < 6) {
    sendJson(400, ['error' => 'Sandi admin minimal 6 karakter.']);
  }
  $store['adminPassHash'] = password_hash($pass, PASSWORD_DEFAULT);
  saveStore($storePath, $store);
  $token = signToken(['role' => 'admin'], 43200, (string)$store['sessionSecret']);
  sendJson(200, ['token' => $token]);
}

if ($method === 'POST' && $route === '/api/admin/login') {
  if (empty($store['adminPassHash'])) {
    sendJson(400, ['error' => 'Sandi admin belum diatur.']);
  }
  $body = getJsonBody();
  $pass = trim((string)($body['passcode'] ?? ''));
  if (!password_verify($pass, (string)$store['adminPassHash'])) {
    sendJson(401, ['error' => 'Sandi admin salah.']);
  }
  $token = signToken(['role' => 'admin'], 43200, (string)$store['sessionSecret']);
  sendJson(200, ['token' => $token]);
}

if ($method === 'POST' && $route === '/api/admin/change-password') {
  requireAdmin($store);
  $body = getJsonBody();
  $oldPass = trim((string)($body['oldPasscode'] ?? ''));
  $newPass = trim((string)($body['newPasscode'] ?? ''));
  if (!password_verify($oldPass, (string)$store['adminPassHash'])) {
    sendJson(400, ['error' => 'Sandi admin lama salah.']);
  }
  if (strlen($newPass) < 6) {
    sendJson(400, ['error' => 'Sandi admin baru minimal 6 karakter.']);
  }
  $store['adminPassHash'] = password_hash($newPass, PASSWORD_DEFAULT);
  saveStore($storePath, $store);
  sendJson(200, ['ok' => true]);
}

if ($method === 'GET' && $route === '/api/admin/overview') {
  requireAdmin($store);
  $dirty = false;
  $today = gmdate('Y-m-d');
  $activeCount = 0;
  $boundCount = 0;
  $jobsToday = 0;

  foreach ($store['licenses'] as &$lic) {
    if (refreshLicenseFields($lic)) {
      $dirty = true;
    }
    if (($lic['status'] ?? '') === 'active') $activeCount++;
    if (!empty($lic['boundDeviceId'])) $boundCount++;
    if (($lic['usageDate'] ?? '') === $today) {
      $jobsToday += (int)($lic['usageCountToday'] ?? 0);
    }
  }
  unset($lic);

  if ($dirty) {
    saveStore($storePath, $store);
  }

  $cfg = $store['integrationConfig'];
  sendJson(200, [
    'stats' => [
      'totalLicenses' => count($store['licenses']),
      'activeLicenses' => $activeCount,
      'boundDevices' => $boundCount,
      'jobsToday' => $jobsToday,
    ],
    'licenses' => $store['licenses'],
    'integration' => [
      'mode' => $cfg['mode'] ?? 'local',
      'remoteVerifyUrl' => $cfg['remoteVerifyUrl'] ?? '',
      'remoteApiKeyConfigured' => false,
      'integrationKeyPreview' => $store['integrationKeyPreview'] ?? 'LP-INT-••••',
      'webhookCallbackUrl' => $cfg['webhookCallbackUrl'] ?? '',
      'portalUrl' => $cfg['portalUrl'] ?? 'https://limopancer.com',
      'contactWhatsapp' => $cfg['contactWhatsapp'] ?? '',
      'contactTiktok' => $cfg['contactTiktok'] ?? '',
      'announcement' => $cfg['announcement'] ?? '',
    ],
  ]);
}

if ($method === 'POST' && $route === '/api/admin/licenses') {
  requireAdmin($store);
  $body = getJsonBody();
  $customKey = strtoupper(trim((string)($body['customKey'] ?? '')));
  if ($customKey !== '') {
    if (!preg_match('/^[A-Z0-9_-]{3,40}$/', $customKey)) {
      sendJson(400, ['error' => 'Kode lisensi manual minimal 3 karakter dan hanya boleh huruf, angka, "-" atau "_".']);
    }
    foreach ($store['licenses'] as $existing) {
      if (strtoupper((string)($existing['key'] ?? '')) === $customKey) {
        sendJson(400, ['error' => 'Kode lisensi "' . $customKey . '" sudah terdaftar. Gunakan kode lain.']);
      }
    }
  }
  $count = $customKey !== '' ? 1 : max(1, min(20, (int)($body['count'] ?? 1)));
  $days = max(1, min(3650, (int)($body['durationDays'] ?? 30)));
  $limit = max(0, min(1000, (int)($body['dailyLimit'] ?? 20)));
  $plan = (string)($body['plan'] ?? 'monthly');
  $custName = substr(trim((string)($body['customerName'] ?? ($customKey !== '' ? 'Pemilik ' . $customKey : 'Penyewa ReelsCutter'))), 0, 80);
  $custContact = substr(trim((string)($body['customerContact'] ?? '')), 0, 80);
  $notes = substr(trim((string)($body['notes'] ?? '')), 0, 200);

  $created = [];
  for ($i = 0; $i < $count; $i++) {
    $genKey = $customKey !== '' ? $customKey : generateLicenseKey();
    $rec = [
      'id' => generateUuid(),
      'key' => $genKey,
      'customerName' => $count > 1 ? ($custName . ' #' . ($i + 1)) : ($custName !== '' ? $custName : 'Penyewa ReelsCutter'),
      'customerContact' => $custContact !== '' ? $custContact : null,
      'plan' => $plan,
      'durationDays' => $days,
      'dailyLimit' => $limit,
      'status' => 'active',
      'createdAt' => gmdate('c'),
      'usageDate' => gmdate('Y-m-d'),
      'usageCountToday' => 0,
      'totalJobsRun' => 0,
      'notes' => $notes !== '' ? $notes : null,
    ];
    array_unshift($store['licenses'], $rec);
    $created[] = $rec;
  }
  saveStore($storePath, $store);
  sendJson(201, ['licenses' => $created]);
}

if ($method === 'POST' && $route === '/api/admin/licenses/action') {
  requireAdmin($store);
  $body = getJsonBody();
  $id = trim((string)($body['id'] ?? ''));
  $type = (string)($body['type'] ?? '');
  $daysInput = (int)($body['extraDays'] ?? ($body['durationDays'] ?? 30));

  $foundIdx = -1;
  foreach ($store['licenses'] as $idx => $lic) {
    if (($lic['id'] ?? '') === $id) {
      $foundIdx = $idx;
      break;
    }
  }
  if ($foundIdx === -1) {
    sendJson(404, ['error' => 'Lisensi tidak ditemukan.']);
  }
  $lic = &$store['licenses'][$foundIdx];
  refreshLicenseFields($lic);
  applyLicenseMutation($lic, $type, $daysInput, $body);
  unset($lic);

  saveStore($storePath, $store);
  sendJson(200, ['license' => $store['licenses'][$foundIdx]]);
}

if ($method === 'POST' && $route === '/api/admin/licenses/delete') {
  requireAdmin($store);
  $body = getJsonBody();
  $id = trim((string)($body['id'] ?? ''));
  $before = count($store['licenses']);
  $store['licenses'] = array_values(array_filter($store['licenses'], function ($lic) use ($id) {
    return ($lic['id'] ?? '') !== $id;
  }));
  if (count($store['licenses']) === $before) {
    sendJson(404, ['error' => 'Lisensi tidak ditemukan.']);
  }
  saveStore($storePath, $store);
  sendJson(200, ['deleted' => true]);
}

if ($method === 'PATCH' && strpos($route, '/api/admin/licenses/') === 0) {
  requireAdmin($store);
  $id = urldecode(substr($route, strlen('/api/admin/licenses/')));
  $body = getJsonBody();
  $type = (string)($body['type'] ?? '');
  $daysInput = (int)($body['extraDays'] ?? ($body['durationDays'] ?? 30));

  $foundIdx = -1;
  foreach ($store['licenses'] as $idx => $lic) {
    if (($lic['id'] ?? '') === $id) {
      $foundIdx = $idx;
      break;
    }
  }
  if ($foundIdx === -1) {
    sendJson(404, ['error' => 'Lisensi tidak ditemukan.']);
  }
  $lic = &$store['licenses'][$foundIdx];
  refreshLicenseFields($lic);
  applyLicenseMutation($lic, $type, $daysInput, $body);
  unset($lic);

  saveStore($storePath, $store);
  sendJson(200, ['license' => $store['licenses'][$foundIdx]]);
}

if ($method === 'DELETE' && strpos($route, '/api/admin/licenses/') === 0) {
  requireAdmin($store);
  $id = urldecode(substr($route, strlen('/api/admin/licenses/')));
  $before = count($store['licenses']);
  $store['licenses'] = array_values(array_filter($store['licenses'], function ($lic) use ($id) {
    return ($lic['id'] ?? '') !== $id;
  }));
  if (count($store['licenses']) === $before) {
    sendJson(404, ['error' => 'Lisensi tidak ditemukan.']);
  }
  saveStore($storePath, $store);
  sendJson(200, ['deleted' => true]);
}

if ($method === 'POST' && $route === '/api/admin/integration') {
  requireAdmin($store);
  $body = getJsonBody();
  if (isset($body['webhookCallbackUrl'])) {
    $store['integrationConfig']['webhookCallbackUrl'] = trim((string)$body['webhookCallbackUrl']);
  }
  if (isset($body['portalUrl'])) {
    $store['integrationConfig']['portalUrl'] = sanitizePublicHttpUrl((string)$body['portalUrl'], 'https://limopancer.com');
  }
  if (isset($body['contactWhatsapp'])) {
    $store['integrationConfig']['contactWhatsapp'] = sanitizePublicHttpUrl((string)$body['contactWhatsapp'], '');
  }
  if (isset($body['contactTiktok'])) {
    $store['integrationConfig']['contactTiktok'] = sanitizePublicHttpUrl((string)$body['contactTiktok'], '');
  }
  if (isset($body['announcement'])) {
    $store['integrationConfig']['announcement'] = substr(trim((string)$body['announcement']), 0, 400);
  }

  $newlyGeneratedKey = null;
  if (!empty($body['regenerateKey'])) {
    $next = generateIntegrationKey();
    $store['integrationApiKeyHash'] = $next['hash'];
    $store['integrationKeyPreview'] = $next['preview'];
    $newlyGeneratedKey = $next['rawKey'];
  }

  saveStore($storePath, $store);
  $cfg = $store['integrationConfig'];
  $resp = [
    'config' => [
      'mode' => 'local',
      'remoteVerifyUrl' => '',
      'remoteApiKeyConfigured' => false,
      'integrationKeyPreview' => $store['integrationKeyPreview'],
      'webhookCallbackUrl' => $cfg['webhookCallbackUrl'] ?? '',
      'portalUrl' => $cfg['portalUrl'] ?? 'https://limopancer.com',
      'contactWhatsapp' => $cfg['contactWhatsapp'] ?? '',
      'contactTiktok' => $cfg['contactTiktok'] ?? '',
      'announcement' => $cfg['announcement'] ?? '',
    ],
  ];
  if ($newlyGeneratedKey !== null) {
    $resp['newlyGeneratedKey'] = $newlyGeneratedKey;
  }
  sendJson(200, $resp);
}

if ($method === 'POST' && $route === '/api/integration/licenses/verify') {
  requireIntegrationKey($store);
  $body = getJsonBody();
  $key = strtoupper(trim((string)($body['licenseKey'] ?? '')));
  $deviceId = substr(trim((string)($body['deviceId'] ?? '')), 0, 128);
  $deviceLabel = substr(trim((string)($body['deviceLabel'] ?? 'Perangkat Aktif')), 0, 80);

  if ($key === '' || strlen($deviceId) < 8) {
    sendJson(400, ['valid' => false, 'error' => 'Kode lisensi atau ID perangkat tidak valid.']);
  }

  $foundIdx = -1;
  foreach ($store['licenses'] as $idx => $lic) {
    if (strtoupper((string)($lic['key'] ?? '')) === $key) {
      $foundIdx = $idx;
      break;
    }
  }
  if ($foundIdx === -1) {
    sendJson(403, ['valid' => false, 'error' => 'Kode lisensi tidak terdaftar. Hubungi admin limopancer.com untuk menyewa lisensi resmi.']);
  }

  $lic = &$store['licenses'][$foundIdx];
  refreshLicenseFields($lic);
  if (($lic['status'] ?? '') !== 'active') {
    saveStore($storePath, $store);
    sendJson(403, ['valid' => false, 'error' => 'Status lisensi tidak aktif: ' . ($lic['status'] ?? 'expired')]);
  }
  if (!empty($lic['boundDeviceId']) && $lic['boundDeviceId'] !== $deviceId) {
    sendJson(403, ['valid' => false, 'error' => 'Lisensi ini sudah terkunci pada perangkat lain (' . ($lic['boundDeviceLabel'] ?? 'Perangkat Terdaftar') . '). Hubungi admin limopancer.com untuk Reset Perangkat.']);
  }

  if (empty($lic['activatedAt'])) {
    $lic['activatedAt'] = gmdate('c');
    $lic['expiresAt'] = gmdate('c', time() + ((int)($lic['durationDays'] ?? 30) * 86400));
  }
  $lic['boundDeviceId'] = $deviceId;
  $lic['boundDeviceLabel'] = $deviceLabel;
  $lic['lastUsedAt'] = gmdate('c');
  saveStore($storePath, $store);

  sendJson(200, [
    'valid' => true,
    'session' => buildLicenseSessionPayload($lic),
  ]);
}

if ($method === 'POST' && $route === '/api/integration/licenses/issue') {
  requireIntegrationKey($store);
  $body = getJsonBody();
  $days = max(1, min(3650, (int)($body['durationDays'] ?? 30)));
  $limit = max(0, min(1000, (int)($body['dailyLimit'] ?? 20)));
  $rec = [
    'id' => generateUuid(),
    'key' => generateLicenseKey(),
    'customerName' => substr(trim((string)($body['customerName'] ?? 'Penyewa Order')), 0, 80),
    'customerContact' => trim((string)($body['customerContact'] ?? '')) ?: null,
    'plan' => (string)($body['plan'] ?? 'monthly'),
    'durationDays' => $days,
    'dailyLimit' => $limit,
    'status' => 'active',
    'createdAt' => gmdate('c'),
    'usageDate' => gmdate('Y-m-d'),
    'usageCountToday' => 0,
    'totalJobsRun' => 0,
  ];
  array_unshift($store['licenses'], $rec);
  saveStore($storePath, $store);
  sendJson(201, ['license' => $rec]);
}

function requireStudioUserOrAdminPhp(array $store, string $queryToken = ''): void {
  $token = $queryToken !== '' ? trim($queryToken) : extractBearerOrCustomToken('X-License-Token');
  if ($token === '') {
    $token = extractBearerOrCustomToken('X-Admin-Token');
  }
  if ($token === '') {
    sendJson(401, ['error' => 'Sesi lisensi tidak ditemukan. Silakan masuk ulang.']);
  }
  $payload = verifyToken($token, (string)$store['sessionSecret']);
  if ($payload === null) {
    sendJson(401, ['error' => 'Sesi berakhir atau tidak valid. Silakan masuk ulang.']);
  }
  $role = (string)($payload['role'] ?? '');
  if ($role === 'admin') {
    return;
  }
  if ($role === 'license') {
    $licId = (string)($payload['licenseId'] ?? '');
    foreach ($store['licenses'] as $lic) {
      if (($lic['id'] ?? '') === $licId) {
        if (($lic['status'] ?? '') !== 'active') {
          sendJson(401, ['error' => 'Lisensi tidak aktif: ' . ($lic['status'] ?? 'expired')]);
        }
        if (!empty($lic['expiresAt'])) {
          $expTs = strtotime((string)$lic['expiresAt']);
          if ($expTs !== false && $expTs <= time()) {
            sendJson(401, ['error' => 'Lisensi telah berakhir (expired).']);
          }
        }
        if (empty($lic['boundDeviceId']) || $lic['boundDeviceId'] !== ($payload['deviceId'] ?? '')) {
          sendJson(401, ['error' => 'Perangkat telah direset admin. Silakan aktifkan ulang key.']);
        }
        return;
      }
    }
    sendJson(401, ['error' => 'Kunci lisensi tidak ditemukan atau sudah dihapus admin.']);
  }
  sendJson(401, ['error' => 'Token akses tidak sah.']);
}

function validateSafeFbUrlPhp(string $rawUrl): string {
  $trimmed = trim($rawUrl);
  $parsed = @parse_url($trimmed);
  if (!is_array($parsed) || empty($parsed['scheme']) || empty($parsed['host'])) {
    sendJson(400, ['error' => 'Format tautan Facebook tidak valid.']);
  }
  $scheme = strtolower((string)$parsed['scheme']);
  if ($scheme !== 'https' && $scheme !== 'http') {
    sendJson(400, ['error' => 'Protokol tautan harus HTTP atau HTTPS.']);
  }
  $host = strtolower((string)$parsed['host']);
  if ($host === 'localhost' || filter_var($host, FILTER_VALIDATE_IP) !== false) {
    sendJson(400, ['error' => 'Host URL tidak diizinkan. Gunakan tautan resmi Facebook.']);
  }
  $allowed = ['facebook.com', 'fb.watch', 'fb.com', 'fbcdn.net', 'fbsbx.com'];
  $okHost = false;
  foreach ($allowed as $suffix) {
    if ($host === $suffix || substr($host, -strlen('.' . $suffix)) === '.' . $suffix) {
      $okHost = true;
      break;
    }
  }
  if (!$okHost) {
    sendJson(400, ['error' => 'Hanya tautan resmi Facebook (facebook.com, fb.watch, fbcdn.net) yang didukung.']);
  }
  $resolvedIps = [];
  $v4 = @gethostbynamel($host);
  if (is_array($v4)) {
    foreach ($v4 as $ip) {
      $resolvedIps[] = (string)$ip;
    }
  }
  if (count($resolvedIps) === 0 && function_exists('dns_get_record')) {
    $recs = @dns_get_record($host, DNS_A | DNS_AAAA);
    if (is_array($recs)) {
      foreach ($recs as $r) {
        if (!empty($r['ip'])) $resolvedIps[] = (string)$r['ip'];
        if (!empty($r['ipv6'])) $resolvedIps[] = (string)$r['ipv6'];
      }
    }
  }
  if (count($resolvedIps) === 0) {
    sendJson(400, ['error' => 'Domain Facebook tidak dapat dijangkau dari server saat ini.']);
  }
  foreach ($resolvedIps as $ip) {
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
      sendJson(400, ['error' => 'Tujuan jaringan terblokir demi keamanan.']);
    }
  }
  return $trimmed;
}

function resolveRelativeUrlPhp(string $location, string $base): string {
  if (preg_match('/^https?:\\/\\//i', $location)) {
    return $location;
  }
  $p = @parse_url($base);
  $scheme = $p['scheme'] ?? 'https';
  $host = $p['host'] ?? 'www.facebook.com';
  $port = isset($p['port']) ? ':' . $p['port'] : '';
  if (strpos($location, '//') === 0) {
    return $scheme . ':' . $location;
  }
  if (strpos($location, '/') === 0) {
    return $scheme . '://' . $host . $port . $location;
  }
  $path = $p['path'] ?? '/';
  $dir = preg_replace('#/[^/]*$#', '/', $path);
  return $scheme . '://' . $host . $port . $dir . $location;
}

function httpGetFbPhp(string $initialUrl, int $maxRedirects = 6): array {
  $currentUrl = $initialUrl;
  $ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  for ($i = 0; $i <= $maxRedirects; $i++) {
    validateSafeFbUrlPhp($currentUrl);
    if (function_exists('curl_init')) {
      $ch = curl_init($currentUrl);
      $respHeaders = [];
      curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
      curl_setopt($ch, CURLOPT_HEADER, false);
      curl_setopt($ch, CURLOPT_FOLLOWLOCATION, false);
      curl_setopt($ch, CURLOPT_TIMEOUT, 20);
      curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 10);
      curl_setopt($ch, CURLOPT_ENCODING, '');
      curl_setopt($ch, CURLOPT_HTTPHEADER, [
        'User-Agent: ' . $ua,
        'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language: en-US,en;q=0.9,id;q=0.8',
        'Sec-Fetch-Dest: document',
        'Sec-Fetch-Mode: navigate',
        'Sec-Fetch-Site: none',
        'Sec-Fetch-User: ?1',
        'Upgrade-Insecure-Requests: 1',
      ]);
      curl_setopt($ch, CURLOPT_HEADERFUNCTION, function ($chHandle, $headerLine) use (&$respHeaders) {
        $parts = explode(':', $headerLine, 2);
        if (count($parts) === 2) {
          $respHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
        }
        return strlen($headerLine);
      });
      $body = curl_exec($ch);
      $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
      curl_close($ch);
      if ($status >= 300 && $status < 400 && !empty($respHeaders['location'])) {
        $currentUrl = resolveRelativeUrlPhp($respHeaders['location'], $currentUrl);
        continue;
      }
      return [
        'status' => $status,
        'body' => is_string($body) ? $body : '',
        'finalUrl' => $currentUrl,
      ];
    }

    $ctx = stream_context_create([
      'http' => [
        'method' => 'GET',
        'timeout' => 20,
        'follow_location' => 0,
        'ignore_errors' => true,
        'header' => "User-Agent: $ua\\r\\nAccept: text/html,application/xhtml+xml\\r\\nAccept-Language: en-US,en;q=0.9,id;q=0.8\\r\\n",
      ],
    ]);
    $body = @file_get_contents($currentUrl, false, $ctx);
    $status = 0;
    $location = '';
    if (isset($http_response_header) && is_array($http_response_header)) {
      foreach ($http_response_header as $line) {
        if (preg_match('/^HTTP\\/[0-9.]+\\s+(\\d+)/i', $line, $m)) {
          $status = (int)$m[1];
        }
        if (stripos($line, 'Location:') === 0) {
          $location = trim(substr($line, 9));
        }
      }
    }
    if ($status >= 300 && $status < 400 && $location !== '') {
      $currentUrl = resolveRelativeUrlPhp($location, $currentUrl);
      continue;
    }
    return [
      'status' => $status,
      'body' => is_string($body) ? $body : '',
      'finalUrl' => $currentUrl,
    ];
  }
  return ['status' => 0, 'body' => '', 'finalUrl' => $currentUrl];
}

function unescapeFbStringPhp(string $raw): string {
  $bs = chr(92);
  $replaced = str_replace(
    [$bs . 'u0025', $bs . 'u0026', $bs . 'u003C', $bs . 'u003E', $bs . 'u002F', $bs . '/', '&amp;', '&quot;'],
    ['%', '&', '<', '>', '/', '/', '&', '"'],
    $raw
  );
  return html_entity_decode($replaced, ENT_QUOTES | ENT_HTML5, 'UTF-8');
}

function extractMediaUrlFromHtmlPhp(string $html): string {
  $patterns = [
    '/"browser_native_hd_url"\\s*:\\s*"([^"]+)"/',
    '/"playable_url_quality_hd"\\s*:\\s*"([^"]+)"/',
    '/"hd_src_no_ratelimit"\\s*:\\s*"([^"]+)"/',
    '/"hd_src"\\s*:\\s*"([^"]+)"/',
    '/"browser_native_sd_url"\\s*:\\s*"([^"]+)"/',
    '/"playable_url"\\s*:\\s*"([^"]+)"/',
    '/"sd_src_no_ratelimit"\\s*:\\s*"([^"]+)"/',
    '/"sd_src"\\s*:\\s*"([^"]+)"/',
    '/<meta[^>]+property=["\\x27]og:video(?::url)?["\\x27][^>]+content=["\\x27]([^"\\x27]+)["\\x27]/i',
    '/<meta[^>]+content=["\\x27]([^"\\x27]+)["\\x27][^>]+property=["\\x27]og:video(?::url)?["\\x27]/i',
    '/<BaseURL>([^<]+\\.mp4[^<]*)<\\/BaseURL>/i',
  ];
  foreach ($patterns as $pat) {
    if (preg_match($pat, $html, $m) && !empty($m[1])) {
      $candidate = trim(unescapeFbStringPhp($m[1]));
      if (stripos($candidate, 'http://') === 0 || stripos($candidate, 'https://') === 0) {
        return $candidate;
      }
    }
  }
  return '';
}

function replaceUrlHostPhp(string $url, string $newHost): string {
  $p = @parse_url($url);
  if (!is_array($p) || empty($p['host'])) return $url;
  $scheme = $p['scheme'] ?? 'https';
  $path = $p['path'] ?? '/';
  $query = isset($p['query']) ? '?' . $p['query'] : '';
  return $scheme . '://' . $newHost . $path . $query;
}

if ($method === 'POST' && $route === '/api/probe-facebook') {
  requireStudioUserOrAdminPhp($store);
  $body = getJsonBody();
  $rawUrl = trim((string)($body['url'] ?? ''));
  if ($rawUrl === '') {
    sendJson(400, ['error' => 'Masukkan tautan Facebook Reels atau Video terlebih dahulu.']);
  }
  $safeUrl = validateSafeFbUrlPhp($rawUrl);
  $candidates = [
    $safeUrl,
    'https://www.facebook.com/plugins/video.php?href=' . urlencode($safeUrl),
    replaceUrlHostPhp($safeUrl, 'm.facebook.com'),
    replaceUrlHostPhp($safeUrl, 'mbasic.facebook.com'),
  ];

  $bestHtml = '';
  $videoUrl = '';
  for ($idx = 0; $idx < count($candidates); $idx++) {
    $target = $candidates[$idx];
    $res = httpGetFbPhp($target);
    if ($idx === 0 && !empty($res['finalUrl']) && $res['finalUrl'] !== $safeUrl) {
      array_splice($candidates, 1, 0, ['https://www.facebook.com/plugins/video.php?href=' . urlencode($res['finalUrl'])]);
    }
    if ($res['status'] >= 200 && $res['status'] < 400 && strlen($res['body']) > 400) {
      if ($bestHtml === '') $bestHtml = $res['body'];
      $found = extractMediaUrlFromHtmlPhp($res['body']);
      if ($found !== '') {
        $bestHtml = $res['body'];
        $videoUrl = $found;
        break;
      }
    }
  }

  if ($bestHtml === '') {
    sendJson(400, ['error' => 'Gagal mengambil halaman Facebook. Pastikan video bersifat publik atau gunakan Upload Lokal.']);
  }
  if ($videoUrl === '') {
    sendJson(400, ['error' => 'Stream video tidak ditemukan pada tautan tersebut (kemungkinan video privat atau perlu login Facebook). Gunakan tab Upload Lokal jika video privat.']);
  }

  validateSafeFbUrlPhp($videoUrl);

  $title = 'Facebook Reels Video';
  if (
    preg_match('/<meta[^>]+property=["\\x27]og:title["\\x27][^>]+content=["\\x27]([^"\\x27]+)["\\x27]/i', $bestHtml, $tm) ||
    preg_match('/<title[^>]*>([^<]+)<\\/title>/i', $bestHtml, $tm)
  ) {
    $cleaned = trim((string)preg_replace('/\\s*\\|\\s*Facebook\\s*$/i', '', html_entity_decode($tm[1], ENT_QUOTES | ENT_HTML5, 'UTF-8')));
    if ($cleaned !== '' && strtolower($cleaned) !== 'facebook' && stripos($cleaned, 'log in') === false) {
      $title = substr($cleaned, 0, 120);
    }
  }

  $thumbnailUrl = null;
  if (preg_match('/<meta[^>]+property=["\\x27]og:image["\\x27][^>]+content=["\\x27]([^"\\x27]+)["\\x27]/i', $bestHtml, $im)) {
    $thumbnailUrl = html_entity_decode($im[1], ENT_QUOTES | ENT_HTML5, 'UTF-8');
  }

  sendJson(200, [
    'title' => $title,
    'thumbnailUrl' => $thumbnailUrl,
    'videoUrl' => $videoUrl,
    'ready' => true,
  ]);
}

if ($method === 'GET' && $route === '/api/fb-proxy') {
  $qToken = isset($_GET['token']) ? (string)$_GET['token'] : '';
  requireStudioUserOrAdminPhp($store, $qToken);
  $mediaUrl = isset($_GET['url']) ? (string)$_GET['url'] : '';
  if ($mediaUrl === '') {
    sendJson(400, ['error' => 'Parameter url video wajib diisi.']);
  }
  $safeMediaUrl = validateSafeFbUrlPhp($mediaUrl);
  @set_time_limit(0);

  if (function_exists('curl_init')) {
    if (function_exists('header_remove')) {
      @header_remove('Content-Type');
    }
    $upstreamStatus = 200;
    $fbProxyFailed = false;
    $sentVideoHeader = false;
    $hopHeaders = [];

    $ch = curl_init($safeMediaUrl);
    curl_setopt($ch, CURLOPT_FOLLOWLOCATION, true);
    curl_setopt($ch, CURLOPT_MAXREDIRS, 5);
    curl_setopt($ch, CURLOPT_TIMEOUT, 0);
    curl_setopt($ch, CURLOPT_LOW_SPEED_LIMIT, 1024);
    curl_setopt($ch, CURLOPT_LOW_SPEED_TIME, 60);
    curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 15);
    $reqHeaders = [
      'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    ];
    $range = getHeaderValue('Range');
    if ($range !== '') {
      $reqHeaders[] = 'Range: ' . $range;
    }
    curl_setopt($ch, CURLOPT_HTTPHEADER, $reqHeaders);
    curl_setopt($ch, CURLOPT_HEADERFUNCTION, function ($chHandle, $line) use (&$upstreamStatus, &$fbProxyFailed, &$sentVideoHeader, &$hopHeaders) {
      $trimmedLine = trim($line);
      if (preg_match('/^HTTP\\/[0-9.]+\\s+(\\d+)/i', $trimmedLine, $m)) {
        $code = (int)$m[1];
        $upstreamStatus = $code;
        $hopHeaders = [];
        $fbProxyFailed = ($code >= 400);
        return strlen($line);
      }
      if ($trimmedLine === '') {
        if ($upstreamStatus >= 200 && $upstreamStatus < 300) {
          http_response_code($upstreamStatus === 206 ? 206 : 200);
          foreach ($hopHeaders as $hLine) {
            if (stripos($hLine, 'content-type:') === 0) {
              $sentVideoHeader = true;
            }
            header($hLine, true);
          }
        }
        return strlen($line);
      }
      if (!$fbProxyFailed && $upstreamStatus >= 200 && $upstreamStatus < 300) {
        foreach (['content-type:', 'content-length:', 'content-range:', 'accept-ranges:'] as $prefix) {
          if (stripos($trimmedLine, $prefix) === 0) {
            $hopHeaders[] = $trimmedLine;
          }
        }
      }
      return strlen($line);
    });
    curl_setopt($ch, CURLOPT_WRITEFUNCTION, function ($chHandle, $chunk) use (&$fbProxyFailed, &$sentVideoHeader) {
      if ($fbProxyFailed) {
        return strlen($chunk);
      }
      if (!$sentVideoHeader) {
        header('Content-Type: video/mp4');
        header('Cache-Control: no-store');
        $sentVideoHeader = true;
      }
      echo $chunk;
      if (function_exists('ob_get_level') && ob_get_level() > 0) {
        @ob_flush();
      }
      flush();
      return strlen($chunk);
    });
    $ok = curl_exec($ch);
    $curlErr = curl_error($ch);
    curl_close($ch);
    if ($fbProxyFailed || $ok === false) {
      if (!headers_sent()) {
        header('Content-Type: application/json; charset=utf-8');
        sendJson(502, ['error' => $fbProxyFailed ? ('CDN Facebook menolak unduhan video (HTTP ' . $upstreamStatus . ').') : ('Gagal mengunduh stream Facebook: ' . $curlErr)]);
      }
    }
    exit;
  }

  sendJson(500, ['error' => 'Hosting PHP membutuhkan ekstensi cURL untuk mengunduh stream Facebook.']);
}

sendJson(404, ['error' => 'Endpoint tidak ditemukan.']);
`;

  const htaccess = `Options -Indexes
DirectoryIndex index.html

<IfModule mod_setenvif.c>
  SetEnvIf Authorization "(.*)" HTTP_AUTHORIZATION=$1
</IfModule>

<IfModule mod_rewrite.c>
RewriteEngine On
RewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]
RewriteRule ^data(/.*)?$ - [F,L]
RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule ^api/(.*)$ api.php?route=/api/$1 [QSA,L]
</IfModule>
`;

  const readme = `PANDUAN UPLOAD newfixpanel.zip KE LIMOPANCER.COM/REELS/ (TANPA SETTING APAPUN)
=============================================================================
1. Upload file newfixpanel.zip ini ke folder public_html/reels/ di hosting Anda.
2. Klik Extract / Ekstrak agar file berikut berada sejajar di /reels/:
   - index.html
   - style.css
   - app.js
   - api.php
   - .htaccess
3. Selesai! Tidak perlu setting database MySQL, Node.js, atau konfigurasi apapun.
4. Buka https://limopancer.com/reels/ di browser Anda:
   - Pertama kali: buat Sandi Admin baru (min. 6 karakter).
   - Selanjutnya: masukkan Sandi Admin untuk membuat key, mengubah batas waktu key (+30h / Atur Hari),
     Reset HP (1 User 1 Key), bekukan/aktifkan, hapus key, serta setting WA Admin, TikTok, & Pengumuman User.
5. Aplikasi Android (newfixapk.apk) otomatis terhubung ke https://limopancer.com/reels/api.php.
`;

  return { html, css, js, php, htaccess, readme };
}

export async function streamExportZipPackage(
  target: ExportPackageTarget,
  res: Response,
  options: ExportPackageOptions = {}
): Promise<void> {
  const rootDir = process.cwd();
  const licensePanelUrl = (
    options.licensePanelUrl || 'https://limopancer.com/reels/api.php'
  ).trim();
  const videoServerUrl = (options.videoServerUrl || '').trim();

  if (target === 'hosting' || target === 'github-apk') {
    await ensureProductionDistBuilt();
  }

  const filenameMap: Record<ExportPackageTarget, string> = {
    hosting: 'ReelsCutter-Hosting-FullStack.zip',
    'github-apk': 'rellscut.zip',
    portal: 'newfixpanel.zip',
  };

  const entries: ZipEntryInput[] = [];

  if (target === 'portal') {
    const adminPortal = buildStandaloneAdminReelsFiles();
    entries.push(
      { name: 'index.html', data: Buffer.from(adminPortal.html, 'utf-8') },
      { name: 'style.css', data: Buffer.from(adminPortal.css, 'utf-8') },
      { name: 'app.js', data: Buffer.from(adminPortal.js, 'utf-8') },
      { name: 'api.php', data: Buffer.from(adminPortal.php, 'utf-8') },
      { name: '.htaccess', data: Buffer.from(adminPortal.htaccess, 'utf-8') },
      { name: 'README-NEWFIXPANEL.txt', data: Buffer.from(adminPortal.readme, 'utf-8') }
    );
  } else {
    const rootFiles = [
      'package.json',
      'tsconfig.json',
      'vite.config.ts',
      'index.html',
      '.env.example',
    ];
    for (const f of rootFiles) {
      const p = path.resolve(rootDir, f);
      if (fs.existsSync(p)) {
        entries.push({ name: f, data: fs.readFileSync(p) });
      }
    }

    // NEVER inject server.url into capacitor.config.json so APK always loads bundled dist/ (prevents 404 Page Not Found)
    const capPath = path.resolve(rootDir, 'capacitor.config.json');
    if (fs.existsSync(capPath)) {
      try {
        const capCfg = JSON.parse(fs.readFileSync(capPath, 'utf-8')) as Record<string, unknown>;
        delete capCfg.server;
        entries.push({
          name: 'capacitor.config.json',
          data: Buffer.from(JSON.stringify(capCfg, null, 2) + '\n', 'utf-8'),
        });
      } catch {
        entries.push({ name: 'capacitor.config.json', data: fs.readFileSync(capPath) });
      }
    }

    collectDirectoryEntries(path.resolve(rootDir, 'dist'), 'dist', entries);
    collectDirectoryEntries(path.resolve(rootDir, 'public'), 'public', entries);
    collectDirectoryEntries(path.resolve(rootDir, 'server'), 'server', entries);
    if (fs.existsSync(path.resolve(rootDir, 'server.ts'))) {
      entries.push({
        name: 'server.ts',
        data: fs.readFileSync(path.resolve(rootDir, 'server.ts')),
      });
    }

    if (target === 'hosting') {
      const hostingReadme = `PANDUAN DEPLOY REELSCUTTER KE HOSTING (NODE.JS / VPS / CPANEL)
=================================================================
Paket ini sudah berisi hasil compile CSS & JS di folder dist/ serta backend Express di server.ts.

1. Ekstrak semua isi ZIP ini ke folder aplikasi di hosting / VPS Anda.
2. Pastikan Node.js v20+ dan FFmpeg (ffmpeg & ffprobe) sudah terpasang di server.
   - Ubuntu/Debian: sudo apt update && sudo apt install -y ffmpeg
3. Jalankan instalasi dependensi:
   npm install --omit=dev --legacy-peer-deps
4. Atur Environment Variables (atau salin .env.example ke .env):
   - NODE_ENV=production
   - ADMIN_PASSCODE=password_admin_anda
   - LICENSE_SESSION_SECRET=acak_32_karakter_rahasia
5. Jalankan aplikasi:
   npm start
   (Server berjalan di port 3000; arahkan Nginx/Apache/cPanel Proxy ke http://127.0.0.1:3000)
   Catatan: Panel Admin terpisah tersedia di newfixpanel.zip untuk limopancer.com/reels/.
`;
      entries.push({
        name: 'README-HOSTING.txt',
        data: Buffer.from(hostingReadme, 'utf-8'),
      });
    } else {
      collectDirectoryEntries(path.resolve(rootDir, 'src'), 'src', entries);
      const envLines = [`VITE_LICENSE_API_URL=${licensePanelUrl}`];
      if (videoServerUrl) {
        envLines.push(`VITE_API_BASE_URL=${videoServerUrl}`);
      }
      entries.push({
        name: '.env.production',
        data: Buffer.from(envLines.join('\n') + '\n', 'utf-8'),
      });

      const wfPath = path.resolve(rootDir, '.github', 'workflows', 'build-apk.yml');
      if (fs.existsSync(wfPath)) {
        let wfRaw = fs.readFileSync(wfPath, 'utf-8');
        wfRaw = wfRaw.replace(
          "default: 'https://limopancer.com/reels/api.php'",
          `default: '${licensePanelUrl.replace(/'/g, '')}'`
        );
        if (videoServerUrl) {
          wfRaw = wfRaw.replace(
            "        default: ''",
            `        default: '${videoServerUrl.replace(/'/g, '')}'`
          );
        }
        entries.push({
          name: '.github/workflows/build-apk.yml',
          data: Buffer.from(wfRaw, 'utf-8'),
        });
      } else {
        collectDirectoryEntries(path.resolve(rootDir, '.github'), '.github', entries);
      }

      if (fs.existsSync(path.resolve(rootDir, '.gitignore'))) {
        entries.push({
          name: '.gitignore',
          data: fs.readFileSync(path.resolve(rootDir, '.gitignore')),
        });
      }

      const apkReadme = `PANDUAN UPLOAD KE GITHUB AGAR OTOMATIS MENJADI NEWFIXAPK.APK
==============================================================
Paket rellscut.zip sudah dilengkapi source code terbaru, Tailwind CSS,
konfigurasi Capacitor lokal (tanpa server.url agar tidak 404 Page Not Found),
dan koneksi langsung ke Panel Admin Lisensi:
  ${licensePanelUrl}
${videoServerUrl ? `Server Video Node.js Tambahan: ${videoServerUrl}\n` : ''}
LANGKAH MENJADI NEWFIXAPK.APK:
1. Buat repository baru di GitHub.com (atau timpa/update repository lama Anda).
2. Ekstrak rellscut.zip, lalu upload semua isinya ke repository GitHub.
   CATATAN PENTING JIKA FOLDER ".github" TIDAK BISA DI-UPLOAD LEWAT WEB GITHUB:
   - Upload semua file/folder lain selain ".github" terlebih dahulu, lalu Commit.
   - Di halaman repository GitHub klik "Add file" -> "Create new file".
   - Ketik nama file persis: .github/workflows/build-apk.yml
   - Salin semua isi file .github/workflows/build-apk.yml dari folder ekstrak, tempel, lalu Commit.
3. Masuk ke tab "Actions" -> workflow "Build ReelsCutter newfixapk" berjalan otomatis.
4. Tunggu ±3-5 menit hingga centang hijau, lalu unduh artifact bernama:
   newfixapk
5. Ekstrak ZIP artifact tersebut untuk mendapatkan file newfixapk.apk siap install di Android.
`;
      entries.push({
        name: 'README-GITHUB-APK.txt',
        data: Buffer.from(apkReadme, 'utf-8'),
      });
    }
  }

  const zipBuffer = buildStandardZipBuffer(entries);
  if (
    zipBuffer.length < 22 ||
    zipBuffer.readUInt32LE(0) !== 0x04034b50 ||
    zipBuffer.readUInt32LE(zipBuffer.length - 22) !== 0x06054b50
  ) {
    throw new Error('Verifikasi struktur ZIP gagal sebelum dikirim.');
  }

  res.status(200);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${filenameMap[target]}"`);
  res.setHeader('Content-Length', String(zipBuffer.length));
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, no-transform');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length, Content-Type');
  res.end(zipBuffer);
}
