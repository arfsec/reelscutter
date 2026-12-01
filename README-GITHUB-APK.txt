PANDUAN UPLOAD KE GITHUB AGAR OTOMATIS MENJADI NEWFIXAPK.APK
==============================================================
Paket newfixapk-github.zip sudah dilengkapi source code terbaru, Tailwind CSS,
konfigurasi Capacitor lokal (tanpa server.url agar tidak 404 Page Not Found),
dan koneksi langsung ke Panel Admin Lisensi:
  https://limopancer.com/reels/api.php

LANGKAH MENJADI NEWFIXAPK.APK:
1. Buat repository baru di GitHub.com (atau timpa/update repository lama Anda).
2. Ekstrak newfixapk-github.zip, lalu upload semua isinya ke repository GitHub.
   CATATAN PENTING JIKA FOLDER ".github" TIDAK BISA DI-UPLOAD LEWAT WEB GITHUB:
   - Upload semua file/folder lain selain ".github" terlebih dahulu, lalu Commit.
   - Di halaman repository GitHub klik "Add file" -> "Create new file".
   - Ketik nama file persis: .github/workflows/build-apk.yml
   - Salin semua isi file .github/workflows/build-apk.yml dari folder ekstrak, tempel, lalu Commit.
3. Masuk ke tab "Actions" -> workflow "Build ReelsCutter newfixapk" berjalan otomatis.
4. Tunggu ±3-5 menit hingga centang hijau, lalu unduh artifact bernama:
   newfixapk
5. Ekstrak ZIP artifact tersebut untuk mendapatkan file newfixapk.apk siap install di Android.
