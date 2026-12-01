PANDUAN UPLOAD KE GITHUB AGAR OTOMATIS MENJADI APK ANDROID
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
