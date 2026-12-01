import { ZipArchive } from 'archiver';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { Response } from 'express';
import { promisify } from 'util';
import { getPublicLicenseInfo } from './licenseManager';

const execFileAsync = promisify(execFile);

export type ExportPackageTarget = 'hosting' | 'github-apk' | 'portal';

async function ensureProductionDistBuilt(): Promise<void> {
  const distIndex = path.resolve(process.cwd(), 'dist', 'index.html');
  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  const hasCss =
    fs.existsSync(distAssetsDir) &&
    fs.readdirSync(distAssetsDir).some((file) => file.endsWith('.css'));

  if (!fs.existsSync(distIndex) || !hasCss) {
    await execFileAsync('npm', ['run', 'build'], {
      cwd: process.cwd(),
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

function buildStandalonePortalFiles(): {
  html: string;
  css: string;
  js: string;
  readme: string;
} {
  const info = getPublicLicenseInfo();
  const safeWa = info.contactWhatsapp || 'https://wa.me/6281234567890';
  const safeTiktok = info.contactTiktok || 'https://www.tiktok.com/@limopancer';
  const safePortal = info.portalUrl || 'https://limopancer.com/reels/';

  const html = `<!doctype html>
<html lang="id">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>ReelsCutter — Sewa Lisensi Resmi · Powered by limopancer.com</title>
    <meta
      name="description"
      content="Sewa lisensi resmi ReelsCutter (1 User 1 Key) — Download Reels Facebook, Auto Cut 15 Menit, Auto Mute Backsound, Penanda Part, dan Watermark Hak Cipta."
    />
    <link rel="stylesheet" href="./style.css" />
  </head>
  <body>
    <header class="topbar">
      <div class="container topbar-inner">
        <a href="#top" class="brand">ReelsCutter</a>
        <nav class="nav-links">
          <a href="#fitur">Fitur</a>
          <a href="#paket">Paket Sewa</a>
          <a href="#kontak">Hubungi Admin</a>
        </nav>
        <a href="${safeWa}" target="_blank" rel="noopener noreferrer" class="btn btn-primary">
          Sewa via WhatsApp
        </a>
      </div>
    </header>

    <main id="top" class="container page-main">
      <section class="hero">
        <p class="eyebrow">ReelsCutter · Powered by limopancer.com</p>
        <h1>Download &amp; Potong Video Reels Facebook per 15 Menit Secara Otomatis</h1>
        <p class="lead">
          Dilengkapi Auto Mute Backsound untuk suara percakapan jernih, penanda Part otomatis di layar
          video, watermark hak cipta, dan Auto Judul SEO siap upload. Sistem lisensi resmi
          <strong>1 User 1 Key</strong>.
        </p>

        <div class="cta-row">
          <a href="${safeWa}" target="_blank" rel="noopener noreferrer" class="btn btn-wa">
            Chat WhatsApp Admin
          </a>
          <a href="${safeTiktok}" target="_blank" rel="noopener noreferrer" class="btn btn-tiktok">
            TikTok @limopancer
          </a>
          <a href="${safePortal}" target="_blank" rel="noopener noreferrer" class="btn btn-outline">
            limopancer.com/reels/
          </a>
        </div>
      </section>

      <section id="fitur" class="grid-4">
        <article class="card">
          <h3>Auto Cut 15 Menit</h3>
          <p>Memecah video panjang menjadi Part 01, Part 02, hingga Tamat berformat MP4 universal.</p>
        </article>
        <article class="card">
          <h3>Auto Mute Backsound</h3>
          <p>Meredam musik latar stereo dan mengutamakan kejernihan suara percakapan.</p>
        </article>
        <article class="card">
          <h3>Penanda Part &amp; Watermark</h3>
          <p>Label PART dan judul cerita tampil di atas video plus watermark teks/logo hak cipta.</p>
        </article>
        <article class="card">
          <h3>Auto Judul SEO &amp; Upload</h3>
          <p>Judul &amp; hashtag otomatis disalin dan langsung membuka composer Facebook Reels.</p>
        </article>
      </section>

      <section id="paket" class="pricing-section">
        <h2>Pilihan Paket Sewa Lisensi (1 User 1 Key)</h2>
        <div class="grid-3">
          <article class="price-card">
            <div class="plan-name">Paket Mingguan</div>
            <div class="plan-days">7 Hari Aktif</div>
            <ul>
              <li>Terkunci 1 perangkat terdaftar</li>
              <li>Auto Cut, Mute Backsound &amp; Watermark</li>
              <li>Support reset perangkat oleh admin</li>
            </ul>
            <a href="${safeWa}" target="_blank" rel="noopener noreferrer" class="btn btn-primary full">
              Pesan Paket 7 Hari
            </a>
          </article>

          <article class="price-card featured">
            <div class="plan-name">Paket Bulanan (Populer)</div>
            <div class="plan-days">30 Hari Aktif</div>
            <ul>
              <li>Terkunci 1 perangkat terdaftar</li>
              <li>Semua fitur Auto Judul SEO &amp; Penanda Part</li>
              <li>Prioritas perpanjangan &amp; reset perangkat</li>
            </ul>
            <a href="${safeWa}" target="_blank" rel="noopener noreferrer" class="btn btn-wa full">
              Pesan Paket 30 Hari
            </a>
          </article>

          <article class="price-card">
            <div class="plan-name">Paket Tahunan</div>
            <div class="plan-days">365 Hari Aktif</div>
            <ul>
              <li>Hemat untuk kreator &amp; tim konten rutin</li>
              <li>Pembaruan fitur penuh limopancer.com</li>
              <li>Dukungan integrasi server mandiri</li>
            </ul>
            <a href="${safeWa}" target="_blank" rel="noopener noreferrer" class="btn btn-primary full">
              Pesan Paket 365 Hari
            </a>
          </article>
        </div>
      </section>

      <section id="kontak" class="contact-box">
        <div>
          <h2>Butuh Bantuan atau Sudah Punya Kode Lisensi?</h2>
          <p>
            Masukkan URL server aplikasi ReelsCutter Anda untuk memverifikasi kode lisensi atau hubungi
            kami melalui WhatsApp, TikTok, dan portal resmi limopancer.com.
          </p>
        </div>
        <form id="verify-form" class="verify-form">
          <input
            id="server-url"
            type="url"
            placeholder="URL Server App (misal: https://app.limopancer.com)"
            required
          />
          <input
            id="license-code"
            type="text"
            placeholder="Kode Lisensi (RC-XXXX-XXXX-XXXX)"
            required
          />
          <button type="submit" class="btn btn-primary">Cek / Hubungkan Server</button>
          <p id="verify-status" class="status-text"></p>
        </form>
      </section>
    </main>

    <footer class="footer">
      <div class="container footer-inner">
        <span>ReelsCutter · Powered by limopancer.com</span>
        <div class="footer-links">
          <a href="${safeWa}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
          <a href="${safeTiktok}" target="_blank" rel="noopener noreferrer">TikTok</a>
          <a href="${safePortal}" target="_blank" rel="noopener noreferrer">limopancer.com/reels/</a>
        </div>
      </div>
    </footer>

    <script src="./app.js"></script>
  </body>
</html>
`;

  const css = `/* ReelsCutter Portal Stylesheet — Powered by limopancer.com */
:root {
  --bg: #f8fafc;
  --surface: #ffffff;
  --ink: #0f172a;
  --muted: #475569;
  --border: #e2e8f0;
  --blue: #2563eb;
  --blue-dark: #1d4ed8;
  --wa: #059669;
  --wa-dark: #047857;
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
  line-height: 1.6;
}

a {
  color: inherit;
  text-decoration: none;
}

.container {
  max-width: 1120px;
  margin: 0 auto;
  padding: 0 24px;
}

.topbar {
  background: rgba(255, 255, 255, 0.96);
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
  gap: 24px;
}

.brand {
  font-size: 18px;
  font-weight: 800;
  letter-spacing: -0.02em;
}

.nav-links {
  display: flex;
  gap: 24px;
  font-size: 14px;
  font-weight: 500;
  color: var(--muted);
}

.nav-links a:hover {
  color: var(--ink);
}

.page-main {
  padding: 48px 24px;
  display: flex;
  flex-direction: column;
  gap: 48px;
}

.hero {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 40px;
}

.eyebrow {
  font-size: 12px;
  font-weight: 700;
  color: var(--blue);
  margin-bottom: 10px;
}

.hero h1 {
  font-size: clamp(24px, 4vw, 36px);
  line-height: 1.2;
  max-width: 720px;
  margin-bottom: 14px;
}

.lead {
  color: var(--muted);
  font-size: 15px;
  max-width: 680px;
  margin-bottom: 24px;
}

.cta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 10px 18px;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 600;
  border: 1px solid transparent;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.btn.full {
  width: 100%;
  margin-top: 18px;
}

.btn-primary {
  background: var(--blue);
  color: #ffffff;
}

.btn-primary:hover {
  background: var(--blue-dark);
}

.btn-wa {
  background: var(--wa);
  color: #ffffff;
}

.btn-wa:hover {
  background: var(--wa-dark);
}

.btn-tiktok {
  background: #0f172a;
  color: #ffffff;
}

.btn-tiktok:hover {
  background: #1e293b;
}

.btn-outline {
  background: #ffffff;
  border-color: #cbd5e1;
  color: var(--ink);
}

.btn-outline:hover {
  background: #f1f5f9;
}

.grid-4 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 18px;
}

.grid-3 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 20px;
}

.card,
.price-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 24px;
}

.card h3 {
  font-size: 15px;
  margin-bottom: 8px;
}

.card p {
  font-size: 13px;
  color: var(--muted);
}

.pricing-section h2 {
  font-size: 22px;
  margin-bottom: 18px;
}

.price-card.featured {
  border-color: var(--blue);
  box-shadow: 0 10px 24px -12px rgba(37, 99, 235, 0.28);
}

.plan-name {
  font-size: 14px;
  font-weight: 700;
  color: var(--blue);
}

.plan-days {
  font-size: 24px;
  font-weight: 800;
  margin: 6px 0 14px;
}

.price-card ul {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
  color: var(--muted);
}

.price-card li::before {
  content: "✓ ";
  color: var(--wa);
  font-weight: 700;
}

.contact-box {
  background: #0f172a;
  color: #ffffff;
  border-radius: 16px;
  padding: 32px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 24px;
  align-items: center;
}

.contact-box p {
  font-size: 13px;
  color: #cbd5e1;
  margin-top: 8px;
}

.verify-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.verify-form input {
  width: 100%;
  padding: 10px 14px;
  border-radius: 8px;
  border: 1px solid #334155;
  background: #1e293b;
  color: #ffffff;
  font-size: 13px;
}

.status-text {
  font-size: 12px;
  color: #93c5fd;
  min-height: 18px;
}

.footer {
  border-top: 1px solid var(--border);
  background: #ffffff;
  padding: 20px 0;
  font-size: 13px;
  color: var(--muted);
}

.footer-inner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.footer-links {
  display: flex;
  gap: 16px;
  font-weight: 600;
}

@media (max-width: 720px) {
  .nav-links {
    display: none;
  }
  .hero {
    padding: 24px;
  }
}
`;

  const js = `document.getElementById('verify-form')?.addEventListener('submit', async function (e) {
  e.preventDefault();
  var serverInput = document.getElementById('server-url');
  var codeInput = document.getElementById('license-code');
  var statusEl = document.getElementById('verify-status');
  if (!serverInput || !codeInput || !statusEl) return;

  var baseUrl = serverInput.value.trim().replace(/\\/$/, '');
  var key = codeInput.value.trim().toUpperCase();
  statusEl.textContent = 'Menghubungi server...';

  try {
    var resp = await fetch(baseUrl + '/api/license/public-info');
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    statusEl.textContent =
      'Server aktif! Silakan buka ' + baseUrl + ' dan masukkan kode ' + key + '.';
  } catch (err) {
    statusEl.textContent = 'Tidak dapat terhubung ke server aplikasi. Pastikan URL HTTPS aktif.';
  }
});
`;

  const readme = `PANDUAN UPLOAD PORTAL LIMOPANCER.COM/REELS/ (HTML + CSS)
======================================================
1. Ekstrak file ZIP ini ke folder public_html/reels/ pada hosting cPanel/DirectAdmin Anda.
2. Pastikan file berikut berada sejajar di folder /reels/:
   - index.html
   - style.css  (Stylesheet lengkap untuk tampilan web portal)
   - app.js
3. Buka https://limopancer.com/reels/ di browser — halaman sewa lisensi WhatsApp, TikTok, dan portal siap digunakan.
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
    portal: 'Portal-Limopancer-Reels-HTML-CSS.zip',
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
    const portal = buildStandalonePortalFiles();
    archive.append(portal.html, { name: 'index.html' });
    archive.append(portal.css, { name: 'style.css' });
    archive.append(portal.js, { name: 'app.js' });
    archive.append(portal.readme, { name: 'README-PORTAL.txt' });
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
   npm install --omit=dev
4. Atur Environment Variables (atau salin .env.example ke .env):
   - NODE_ENV=production
   - ADMIN_PASSCODE=password_admin_anda
   - LICENSE_SESSION_SECRET=acak_32_karakter_rahasia
5. Jalankan aplikasi:
   npm start
   (Server berjalan di port 3000; arahkan Nginx/Apache/cPanel Proxy ke http://127.0.0.1:3000)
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
2. Ekstrak file ZIP ini di komputer/HP Anda, lalu upload semua isinya ke repository GitHub
   (termasuk folder tersembunyi .github/workflows/build-apk.yml).
3. Masuk ke tab "Actions" di repository GitHub Anda.
   - Workflow "Build ReelsCutter Android APK" akan berjalan otomatis saat push,
     atau klik "Run workflow" lalu isi "server_url" dengan URL hosting backend Anda
     (misal: https://reels.limopancer.com).
4. Tunggu ±3 menit hingga selesai, lalu unduh file "ReelsCutter-Android-APK" di bagian Artifacts.
5. Ekstrak ZIP artifact tersebut untuk mendapatkan file app-debug.apk siap pasang di Android.
`;
    archive.append(apkReadme, { name: 'README-GITHUB-APK.txt' });
  }

  await archive.finalize();
}
