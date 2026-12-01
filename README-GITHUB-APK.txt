PANDUAN UPLOAD KE GITHUB AGAR OTOMATIS MENJADI APK ANDROID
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
