import { ZipArchive } from 'archiver';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { Response } from 'express';
import { promisify } from 'util';
import { getPublicLicenseInfo } from './licenseManager';

const execFileAsync = promisify(execFile);

export type ExportPackageTarget = 'hosting' | 'github-apk' | 'portal';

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

function addDirectoryFiltered(
  archive: ZipArchive,
  dirPath: string,
  zipPrefix: string,
  excludeNames: Set<string> = new Set()
): void {
  if (!fs.existsSync(dirPath)) return;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (excludeNames.has(entry.name)) continue;
    const fullPath = path.resolve(dirPath, entry.name);
    const zipPath = zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      addDirectoryFiltered(archive, fullPath, zipPath, excludeNames);
    } else if (entry.isFile()) {
      archive.file(fullPath, { name: zipPath });
    }
  }
}

function buildStandaloneAdminReelsFiles(): {
  html: string;
  css: string;
  js: string;
  readme: string;
} {
  const info = getPublicLicenseInfo();
  const defaultWa = info.contactWhatsapp || '';
  const defaultTiktok = info.contactTiktok || '';
  const defaultSite = info.portalUrl || 'https://limopancer.com';

  const html = `<!doctype html>
<html lang="id">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Panel Admin ReelsCutter — limopancer.com/reels/</title>
    <meta
      name="description"
      content="Panel Admin Sewa Lisensi ReelsCutter (1 User 1 Key) untuk limopancer.com/reels/"
    />
    <link rel="stylesheet" href="./style.css" />
  </head>
  <body>
    <header class="topbar">
      <div class="container topbar-inner">
        <div>
          <span class="brand">Panel Admin ReelsCutter</span>
          <span class="subbrand">limopancer.com/reels/</span>
        </div>
        <div id="topbar-actions" class="topbar-actions hidden">
          <button id="btn-refresh" type="button" class="btn btn-outline">Segarkan</button>
          <button id="btn-logout" type="button" class="btn btn-danger-outline">Keluar Admin</button>
        </div>
      </div>
    </header>

    <main class="container page-main">
      <!-- LOGIN CARD -->
      <section id="auth-section" class="auth-wrap">
        <div class="card auth-card">
          <p class="eyebrow">Panel Admin · limopancer.com/reels/</p>
          <h1 id="auth-heading">Masuk Panel Admin Sewa Lisensi</h1>
          <p id="auth-desc" class="muted">
            Hubungkan ke URL Server Aplikasi ReelsCutter Anda lalu masukkan password admin untuk mengelola kunci lisensi (1 User 1 Key).
          </p>

          <form id="auth-form" class="stack-form">
            <div class="field">
              <label for="api-base-url">URL Server Aplikasi ReelsCutter (HTTPS)</label>
              <input
                id="api-base-url"
                type="url"
                required
                placeholder="https://app.limopancer.com"
              />
            </div>

            <div class="field">
              <label id="passcode-label" for="admin-passcode">Password Admin</label>
              <input
                id="admin-passcode"
                type="password"
                required
                placeholder="Minimal 6 karakter"
              />
            </div>

            <div id="auth-error" class="alert alert-error hidden"></div>

            <button id="btn-login-submit" type="submit" class="btn btn-dark full">
              Masuk Panel Admin
            </button>
          </form>
        </div>
      </section>

      <!-- DASHBOARD -->
      <section id="dashboard-section" class="dashboard hidden">
        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">Total Kunci</div>
            <div id="kpi-total" class="kpi-value">0</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Lisensi Aktif</div>
            <div id="kpi-active" class="kpi-value text-green">0</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Perangkat Terikat</div>
            <div id="kpi-bound" class="kpi-value text-blue">0</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Video Hari Ini</div>
            <div id="kpi-jobs" class="kpi-value">0</div>
          </div>
        </div>

        <div id="banner-msg" class="alert alert-success hidden"></div>

        <div class="tabs">
          <button type="button" class="tab-btn active" data-tab="licenses">Kelola Lisensi (1 Key)</button>
          <button type="button" class="tab-btn" data-tab="settings">Kontak &amp; Integrasi API</button>
          <button type="button" class="tab-btn" data-tab="packages">Unduh ZIP App &amp; APK</button>
        </div>

        <!-- TAB: LICENSES -->
        <div id="tab-licenses" class="tab-panel">
          <div class="grid-main">
            <form id="create-license-form" class="card stack-form">
              <h2>Terbitkan Kunci Lisensi Baru</h2>
              <div class="field">
                <label for="cust-name">Nama Penyewa</label>
                <input id="cust-name" type="text" required placeholder="Contoh: Budi Santoso" />
              </div>
              <div class="field">
                <label for="cust-contact">WhatsApp / Email Penyewa</label>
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
                  <input id="daily-limit" type="number" min="0" max="1000" value="20" />
                </div>
                <div class="field">
                  <label for="batch-count">Jumlah</label>
                  <input id="batch-count" type="number" min="1" max="20" value="1" />
                </div>
              </div>
              <div class="field">
                <label for="lic-notes">Catatan (Opsional)</label>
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
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Kunci &amp; Penyewa</th>
                      <th>Masa Sewa</th>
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

        <!-- TAB: SETTINGS & API -->
        <div id="tab-settings" class="tab-panel hidden">
          <div class="grid-2">
            <form id="settings-form" class="card stack-form">
              <h2>Pengaturan Kontak &amp; Koneksi Server</h2>
              <div class="field">
                <label for="int-mode">Mode Verifikasi Lisensi</label>
                <select id="int-mode">
                  <option value="local">Mode Server Lokal (Mandiri)</option>
                  <option value="remote">Mode Pusat (Remote API)</option>
                </select>
              </div>
              <div class="field">
                <label for="remote-verify-url">Endpoint Verifikasi Pusat (HTTPS)</label>
                <input id="remote-verify-url" type="url" placeholder="https://limopancer.com/reels/api/integration/licenses/verify" />
              </div>
              <div class="field">
                <label for="webhook-url">Webhook Notifikasi (Opsional, HTTPS)</label>
                <input id="webhook-url" type="url" placeholder="https://limopancer.com/reels/api/webhook" />
              </div>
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
                <textarea id="set-announcement" rows="3" maxlength="400" placeholder="Tulis pengumuman untuk user aplikasi..."></textarea>
              </div>
              <button type="submit" class="btn btn-dark full">Simpan Pengaturan</button>
            </form>

            <div class="card stack-form">
              <h2>API Key Integrasi (X-Integration-Key)</h2>
              <p class="muted">
                Gunakan header <code>X-Integration-Key</code> untuk menerbitkan atau memverifikasi lisensi otomatis dari sistem order Anda.
              </p>
              <div class="code-box" id="int-key-preview">LP-INT-••••</div>
              <button id="btn-regen-key" type="button" class="btn btn-outline">Buat Ulang Key Integrasi</button>
              <div class="endpoint-list">
                <div><code>POST /api/integration/licenses/issue</code> — Terbitkan lisensi otomatis</div>
                <div><code>POST /api/integration/licenses/verify</code> — Verifikasi 1 User 1 Key</div>
                <div><code>POST /api/integration/licenses/action</code> — Extend / Reset HP / Suspend</div>
              </div>
            </div>
          </div>
        </div>

        <!-- TAB: EXPORT ZIPS -->
        <div id="tab-packages" class="tab-panel hidden">
          <div class="grid-2">
            <div class="card stack-form">
              <h2>1. Paket Hosting Aplikasi User (Full-Stack)</h2>
              <p class="muted">
                Berisi aplikasi user yang bersih (hanya form Kode Lisensi), compiled CSS, PWA, dan server Express + FFmpeg.
              </p>
              <button type="button" class="btn btn-dark full" data-export="hosting">
                Unduh ReelsCutter-Hosting-FullStack.zip
              </button>
            </div>
            <div class="card stack-form">
              <h2>2. Paket GitHub → Build Android APK</h2>
              <p class="muted">
                Upload ke GitHub dan jalankan GitHub Actions untuk menghasilkan file Android APK aplikasi user.
              </p>
              <button type="button" class="btn btn-primary full" data-export="github-apk">
                Unduh ReelsCutter-GitHub-APK.zip
              </button>
            </div>
          </div>
        </div>
      </section>
    </main>

    <script src="./app.js"></script>
  </body>
</html>
`;

  const css = `/* Panel Admin ReelsCutter — limopancer.com/reels/ */
:root {
  --bg: #f8fafc;
  --surface: #ffffff;
  --ink: #0f172a;
  --muted: #475569;
  --border: #e2e8f0;
  --blue: #2563eb;
  --blue-dark: #1d4ed8;
  --green: #059669;
  --red: #dc2626;
}

* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

body {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  background: var(--bg);
  color: var(--ink);
  line-height: 1.5;
  font-size: 14px;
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
  background: #ffffff;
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

.brand {
  font-size: 17px;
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
  max-width: 460px;
  margin: 40px auto;
}

.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 24px;
}

.eyebrow {
  font-size: 12px;
  font-weight: 700;
  color: var(--blue);
  margin-bottom: 6px;
}

h1 {
  font-size: 20px;
  font-weight: 800;
  margin-bottom: 6px;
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
}

.field input:focus,
.field select:focus,
.field textarea:focus {
  outline: 2px solid rgba(37, 99, 235, 0.2);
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
  grid-template-columns: 360px minmax(0, 1fr);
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
}

.kpi-card {
  padding: 18px 20px;
  border-right: 1px solid var(--border);
}

.kpi-card:last-child {
  border-right: none;
}

.kpi-label {
  font-size: 12px;
  color: var(--muted);
}

.kpi-value {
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
}

.tab-btn.active {
  background: #ffffff;
  color: var(--ink);
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 9px 14px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid transparent;
  cursor: pointer;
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

.btn-danger-outline {
  background: #ffffff;
  border-color: #fecaca;
  color: var(--red);
}

.alert {
  padding: 10px 14px;
  border-radius: 10px;
  font-size: 12px;
  margin-bottom: 16px;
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
}

.pill.active {
  background: #ffffff;
  color: var(--ink);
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
}

td {
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  vertical-align: middle;
}

.right {
  text-align: right;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.mini-btn {
  padding: 4px 8px;
  font-size: 11px;
  border-radius: 6px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  cursor: pointer;
  margin-left: 4px;
}

.mini-btn.blue {
  border-color: #bfdbfe;
  background: #eff6ff;
  color: #1d4ed8;
}

.mini-btn.red {
  border-color: #fecaca;
  background: #fef2f2;
  color: #b91c1c;
}

.code-box {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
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

@media (max-width: 960px) {
  .grid-main {
    grid-template-columns: 1fr;
  }
}
`;

  const js = `(function () {
  var state = {
    baseUrl: '',
    token: '',
    needsSetup: false,
    licenses: [],
    statusFilter: 'all',
    searchQuery: ''
  };

  function el(id) {
    return document.getElementById(id);
  }

  function showBanner(msg) {
    var b = el('banner-msg');
    if (!b) return;
    b.textContent = msg;
    b.classList.remove('hidden');
  }

  function apiFetch(path, options) {
    var opts = options || {};
    var headers = Object.assign({}, opts.headers || {});
    if (state.token) {
      headers['Authorization'] = 'Bearer ' + state.token;
    }
    return fetch(state.baseUrl + path, Object.assign({}, opts, { headers: headers }));
  }

  async function checkServerAuthStatus() {
    var inputUrl = (el('api-base-url').value || '').trim().replace(/\\/$/, '');
    if (!inputUrl) return;
    state.baseUrl = inputUrl;
    try {
      var resp = await fetch(state.baseUrl + '/api/admin/auth-status');
      if (resp.ok) {
        var data = await resp.json();
        state.needsSetup = Boolean(data.needsSetup);
        el('auth-heading').textContent = state.needsSetup
          ? 'Atur Password Admin Pertama Kali'
          : 'Masuk Panel Admin Sewa Lisensi';
        el('passcode-label').textContent = state.needsSetup
          ? 'Buat Password Admin Baru'
          : 'Password Admin';
        el('btn-login-submit').textContent = state.needsSetup
          ? 'Simpan Password & Masuk Panel'
          : 'Masuk Panel Admin';
      }
    } catch (_) {
      // ignore until submit
    }
  }

  async function loadOverview() {
    var resp = await apiFetch('/api/admin/overview');
    if (resp.status === 401) {
      logoutAdmin();
      return;
    }
    if (!resp.ok) return;
    var data = await resp.json();
    el('kpi-total').textContent = String(data.stats.totalLicenses || 0);
    el('kpi-active').textContent = String(data.stats.activeLicenses || 0);
    el('kpi-bound').textContent = String(data.stats.boundDevices || 0);
    el('kpi-jobs').textContent = String(data.stats.jobsToday || 0);
    state.licenses = Array.isArray(data.licenses) ? data.licenses : [];
    renderLicenses();

    if (data.integration) {
      el('int-mode').value = data.integration.mode || 'local';
      el('remote-verify-url').value = data.integration.remoteVerifyUrl || '';
      el('webhook-url').value = data.integration.webhookCallbackUrl || '';
      el('set-wa').value = data.integration.contactWhatsapp || '';
      el('set-tiktok').value = data.integration.contactTiktok || '';
      el('set-portal').value = data.integration.portalUrl || 'https://limopancer.com';
      el('set-announcement').value = data.integration.announcement || '';
      el('int-key-preview').textContent = data.integration.integrationKeyPreview || 'LP-INT-••••';
    }
  }

  function renderLicenses() {
    var tbody = el('licenses-tbody');
    tbody.textContent = '';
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
      emptyTd.textContent = 'Belum ada lisensi yang sesuai.';
      emptyTd.style.textAlign = 'center';
      emptyTd.style.color = '#64748b';
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);
      return;
    }

    filtered.forEach(function (lic) {
      var tr = document.createElement('tr');

      var tdKey = document.createElement('td');
      var keyLine = document.createElement('div');
      keyLine.className = 'mono';
      keyLine.style.fontWeight = '700';
      keyLine.textContent = lic.key;
      var custLine = document.createElement('div');
      custLine.textContent = lic.customerName + (lic.customerContact ? ' · ' + lic.customerContact : '');
      tdKey.appendChild(keyLine);
      tdKey.appendChild(custLine);

      var tdDur = document.createElement('td');
      tdDur.textContent = lic.expiresAt
        ? 's/d ' + new Date(lic.expiresAt).toLocaleDateString('id-ID')
        : lic.durationDays + ' hari';

      var tdDev = document.createElement('td');
      tdDev.textContent = lic.boundDeviceId ? (lic.boundDeviceLabel || 'Terkunci 1 Perangkat') : 'Belum terikat';

      var tdQuota = document.createElement('td');
      tdQuota.className = 'mono';
      tdQuota.textContent = String(lic.usageCountToday || 0) + '/' + (lic.dailyLimit === 0 ? '∞' : lic.dailyLimit);

      var tdStatus = document.createElement('td');
      tdStatus.textContent = lic.status;

      var tdAct = document.createElement('td');
      tdAct.className = 'right';

      function makeBtn(label, cls, fn) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'mini-btn ' + cls;
        b.textContent = label;
        b.addEventListener('click', fn);
        return b;
      }

      tdAct.appendChild(makeBtn('Salin Key', '', function () {
        if (navigator.clipboard) navigator.clipboard.writeText(lic.key);
        showBanner('Kode lisensi ' + lic.key + ' disalin.');
      }));
      tdAct.appendChild(makeBtn('+30h', '', function () {
        licenseAction(lic.id, 'extend', 30);
      }));
      if (lic.boundDeviceId) {
        tdAct.appendChild(makeBtn('Reset HP', 'blue', function () {
          licenseAction(lic.id, 'reset-device');
        }));
      }
      tdAct.appendChild(
        makeBtn(lic.status === 'active' ? 'Bekukan' : 'Aktifkan', '', function () {
          licenseAction(lic.id, lic.status === 'active' ? 'suspend' : 'activate');
        })
      );
      tdAct.appendChild(makeBtn('Hapus', 'red', function () {
        deleteLicense(lic.id);
      }));

      tr.appendChild(tdKey);
      tr.appendChild(tdDur);
      tr.appendChild(tdDev);
      tr.appendChild(tdQuota);
      tr.appendChild(tdStatus);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
  }

  async function licenseAction(id, type, extraDays) {
    var resp = await apiFetch('/api/admin/licenses/' + encodeURIComponent(id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: type, extraDays: extraDays })
    });
    if (resp.ok) {
      showBanner('Status lisensi berhasil diperbarui.');
      await loadOverview();
    }
  }

  async function deleteLicense(id) {
    var resp = await apiFetch('/api/admin/licenses/' + encodeURIComponent(id), {
      method: 'DELETE'
    });
    if (resp.ok) {
      showBanner('Lisensi dihapus.');
      await loadOverview();
    }
  }

  function logoutAdmin() {
    state.token = '';
    el('dashboard-section').classList.add('hidden');
    el('topbar-actions').classList.add('hidden');
    el('auth-section').classList.remove('hidden');
  }

  el('api-base-url').addEventListener('blur', checkServerAuthStatus);

  el('auth-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    el('auth-error').classList.add('hidden');
    await checkServerAuthStatus();
    var passcode = el('admin-passcode').value.trim();
    var endpoint = state.needsSetup ? '/api/admin/claim-setup' : '/api/admin/login';
    try {
      var resp = await fetch(state.baseUrl + endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcode })
      });
      var data = await resp.json();
      if (!resp.ok || !data.token) {
        el('auth-error').textContent = data.error || 'Login admin gagal.';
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
      el('auth-error').textContent = 'Gagal terhubung ke server. Pastikan URL HTTPS benar dan aktif.';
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

  el('create-license-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var resp = await apiFetch('/api/admin/licenses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: el('cust-name').value.trim(),
        customerContact: el('cust-contact').value.trim(),
        plan: el('plan-select').value,
        durationDays: Number(el('dur-days').value),
        dailyLimit: Number(el('daily-limit').value),
        count: Number(el('batch-count').value),
        notes: el('lic-notes').value.trim()
      })
    });
    var data = await resp.json();
    if (resp.ok && data.licenses && data.licenses.length) {
      el('cust-name').value = '';
      el('cust-contact').value = '';
      el('lic-notes').value = '';
      showBanner('Berhasil terbitkan lisensi: ' + data.licenses[0].key);
      await loadOverview();
    }
  });

  el('settings-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var resp = await apiFetch('/api/admin/integration', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: el('int-mode').value,
        remoteVerifyUrl: el('remote-verify-url').value.trim(),
        webhookCallbackUrl: el('webhook-url').value.trim(),
        contactWhatsapp: el('set-wa').value.trim(),
        contactTiktok: el('set-tiktok').value.trim(),
        portalUrl: el('set-portal').value.trim(),
        announcement: el('set-announcement').value.trim()
      })
    });
    if (resp.ok) {
      showBanner('Pengaturan kontak & integrasi disimpan.');
      await loadOverview();
    }
  });

  el('btn-regen-key').addEventListener('click', async function () {
    var resp = await apiFetch('/api/admin/integration', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ regenerateKey: true })
    });
    var data = await resp.json();
    if (resp.ok && data.newlyGeneratedKey) {
      el('int-key-preview').textContent = data.newlyGeneratedKey;
      showBanner('Key integrasi baru dibuat: ' + data.newlyGeneratedKey);
    }
  });

  document.querySelectorAll('[data-export]').forEach(function (btn) {
    btn.addEventListener('click', async function () {
      var target = btn.getAttribute('data-export');
      var resp = await apiFetch('/api/admin/export-package?target=' + encodeURIComponent(target));
      if (!resp.ok) return;
      var blob = await resp.blob();
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = target === 'github-apk' ? 'ReelsCutter-GitHub-APK.zip' : 'ReelsCutter-Hosting-FullStack.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    });
  });
})();
`;

  const readme = `PANDUAN UPLOAD PANEL ADMIN KE LIMOPANCER.COM/REELS/
======================================================
1. Ekstrak seluruh isi file ZIP ini ke folder public_html/reels/ pada hosting Anda.
2. Pastikan ketiga file berada sejajar di folder /reels/:
   - index.html
   - style.css
   - app.js
3. Buka https://limopancer.com/reels/ di browser Anda.
4. Masukkan URL Server Aplikasi ReelsCutter Anda (backend Node.js yang sudah di-hosting)
   dan login dengan Password Admin.
5. Dari limopancer.com/reels/, Anda dapat menerbitkan kode lisensi 1 User 1 Key,
   reset perangkat penyewa, mengatur WA/TikTok, serta mengunduh ZIP Hosting & GitHub APK.
`;

  return { html, css, js, readme };
}

export async function streamExportZipPackage(
  target: ExportPackageTarget,
  res: Response
): Promise<void> {
  const rootDir = process.cwd();

  if (target === 'hosting' || target === 'github-apk') {
    await ensureProductionDistBuilt();
  }

  const filenameMap: Record<ExportPackageTarget, string> = {
    hosting: 'ReelsCutter-Hosting-FullStack.zip',
    'github-apk': 'ReelsCutter-GitHub-APK.zip',
    portal: 'AdminPanel-Limopancer-Reels-HTML-CSS.zip',
  };

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${filenameMap[target]}"`);

  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.on('error', () => {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Gagal membuat arsip ZIP.' });
    }
  });
  archive.pipe(res);

  if (target === 'portal') {
    const adminPortal = buildStandaloneAdminReelsFiles();
    archive.append(adminPortal.html, { name: 'index.html' });
    archive.append(adminPortal.css, { name: 'style.css' });
    archive.append(adminPortal.js, { name: 'app.js' });
    archive.append(adminPortal.readme, { name: 'README-ADMIN-REELS.txt' });
    await archive.finalize();
    return;
  }

  // Common files for hosting & github-apk
  const rootFiles = [
    'package.json',
    'tsconfig.json',
    'vite.config.ts',
    'index.html',
    '.env.example',
    'capacitor.config.json',
  ];
  for (const f of rootFiles) {
    const p = path.resolve(rootDir, f);
    if (fs.existsSync(p)) {
      archive.file(p, { name: f });
    }
  }

  // Include compiled dist/ (HTML + compiled Tailwind CSS + JS + PWA service worker)
  addDirectoryFiltered(archive, path.resolve(rootDir, 'dist'), 'dist');
  addDirectoryFiltered(archive, path.resolve(rootDir, 'public'), 'public');
  addDirectoryFiltered(archive, path.resolve(rootDir, 'server'), 'server');
  if (fs.existsSync(path.resolve(rootDir, 'server.ts'))) {
    archive.file(path.resolve(rootDir, 'server.ts'), { name: 'server.ts' });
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
   Catatan: Panel Admin dapat diakses terpisah melalui URL /admin atau upload paket AdminPanel ke limopancer.com/reels/.
`;
    archive.append(hostingReadme, { name: 'README-HOSTING.txt' });
  } else {
    // github-apk includes full src/ (including src/index.css) + .github/workflows/build-apk.yml
    addDirectoryFiltered(archive, path.resolve(rootDir, 'src'), 'src');
    addDirectoryFiltered(archive, path.resolve(rootDir, '.github'), '.github');
    if (fs.existsSync(path.resolve(rootDir, '.gitignore'))) {
      archive.file(path.resolve(rootDir, '.gitignore'), { name: '.gitignore' });
    }
    const apkReadme = `PANDUAN UPLOAD KE GITHUB AGAR OTOMATIS MENJADI APK ANDROID
==============================================================
Paket ini sudah dilengkapi source code, Tailwind CSS (src/index.css + dist/assets/*.css),
konfigurasi Capacitor (capacitor.config.json), dan GitHub Actions (.github/workflows/build-apk.yml).

LANGKAH MENJADI APK:
1. Buat repository baru di GitHub.com (Public atau Private).
2. Ekstrak file ZIP ini di komputer/HP Anda, lalu upload semua isinya ke repository GitHub.
   CATATAN PENTING JIKA FOLDER ".github" TIDAK BISA DI-UPLOAD LEWAT WEB GITHUB:
   - Upload semua file/folder lain selain ".github" terlebih dahulu, lalu Commit.
   - Setelah itu di halaman repository GitHub klik "Add file" -> "Create new file".
   - Di kotak nama file, ketik persis: .github/workflows/build-apk.yml
   - Buka file build-apk.yml dari hasil ekstrak ZIP dengan Notepad, salin semua isinya,
     tempel ke GitHub, lalu klik "Commit changes".
3. Masuk ke tab "Actions" di repository GitHub Anda (bukan tab Pull requests).
   - Workflow "Build ReelsCutter Android APK" akan berjalan otomatis saat push,
     atau klik "Run workflow" lalu isi "server_url" dengan URL hosting backend Anda
     (misal: https://app.limopancer.com).
4. Tunggu ±3-5 menit hingga selesai (centang hijau), lalu unduh file "ReelsCutter-Android-APK"
   di bagian Artifacts.
5. Ekstrak ZIP artifact tersebut untuk mendapatkan file app-debug.apk siap pasang di Android.
`;
    archive.append(apkReadme, { name: 'README-GITHUB-APK.txt' });
  }

  await archive.finalize();
}
