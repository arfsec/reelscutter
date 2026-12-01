PANDUAN UPLOAD KE GITHUB AGAR OTOMATIS MENJADI REELSCUTTER-NEW-APK
====================================================================
Paket ini sudah dilengkapi source code terbaru, Tailwind CSS (src/index.css + dist/assets/*.css),
konfigurasi Capacitor (capacitor.config.json), dan GitHub Actions (.github/workflows/build-apk.yml).

URL Server Backend sudah tertanam otomatis: https://ais-pre-w6uz7k5cr5dikp75dusrds-728879460721.asia-east1.run.app

LANGKAH MENJADI NEW APK:
1. Buat repository baru di GitHub.com (atau timpa/update repository lama Anda).
2. Ekstrak file ZIP ini, lalu upload semua isinya ke repository GitHub.
   CATATAN PENTING JIKA FOLDER ".github" TIDAK BISA DI-UPLOAD LEWAT WEB GITHUB:
   - Upload semua file/folder lain selain ".github" terlebih dahulu, lalu Commit.
   - Setelah itu di halaman repository GitHub klik "Add file" -> "Create new file".
   - Di kotak nama file, ketik persis: .github/workflows/build-apk.yml
   - Buka file build-apk.yml dari hasil ekstrak ZIP dengan Notepad, salin semua isinya,
     tempel ke GitHub, lalu klik "Commit changes".
3. Masuk ke tab "Actions" di repository GitHub Anda (bukan tab Pull requests).
   - Workflow "Build ReelsCutter New APK" akan berjalan otomatis saat push,
     atau klik "Run workflow" lalu pastikan "server_url" terisi URL hosting backend Anda.
4. Tunggu ±3-5 menit hingga selesai (centang hijau), lalu unduh artifact "ReelsCutter-New-APK".
5. Ekstrak ZIP artifact tersebut untuk mendapatkan file ReelsCutter-New-APK.apk siap pasang di Android.
