# Antrean Videy · X

Pakai Chrome desktop 112 atau lebih baru. Ekstrak ZIP ke folder tetap, buka `chrome://extensions`, aktifkan **Mode developer** dan pilih **Muat ekstensi yang belum dipaketkan**. Pilih folder berisi `manifest.json`. Sematkan ekstensi bila perlu.

1. Pilih kueri, klik **Cari di X**, lalu buka ekstensi dari tab hasil. Klik **Mulai** dan tutup popup. Gulir hasil publik sendiri. Angka di ikon menunjukkan jumlah link unik yang lolos pemeriksaan lokal. Satu sesi pengamatan berjalan maksimal 30 menit per tab.
2. Klik **Berhenti**. Ulangi untuk kueri lain. Daftar tetap ada selama sesi Chrome. Hanya postingan tujuh hari terakhir yang bisa dikirim. Buka **Periksa pilihan**, lepas centang pada materi yang meragukan, lalu konfirmasi izin dan klik **Unduh**. Simpan berkas sampai PR berhasil. Jika penuh, unduh bagian pertama dan keluarkan pilihan yang telah disimpan.
3. Di situs utama buka **/pemilik → Antrean Videy → Impor X**. Pilih JSON dan baca konfirmasi. Setiap berkas berisi maksimal 1.500 link dan 1.500.000 byte. Panel mengecek ulang isi, sumber, ID katalog, riwayat antrean, dan seed di GitHub.
4. **GitHub bersifat publik.** Data yang lolos akan tercatat saat branch dibuat, bahkan bila PR belum digabung. Hanya kirim materi yang boleh dibagikan, dengan usia dewasa dan persetujuan semua pihak sudah diverifikasi. Filter teks tidak bisa memastikan isi video.
5. Klik **Lihat di GitHub**. Bila izin membuat PR tidak tersedia, gunakan tautan perbandingan branch. Tinjau diff, tunggu CI hijau, lalu gabungkan. Buka **Actions → Videy collector** untuk melihat jumlah yang benar-benar masuk. Perubahan seed di main memicu satu proses khusus ID baru. Jika bot harian dijeda, cek setelan di panel. Semua video tetap memerlukan review pemilik.

Ekstensi hanya mengamati metadata di tab hasil pencarian yang diaktifkan. Tidak ada akses cookie, API rahasia, pengunduhan video, gulir otomatis, atau kiriman ketika Chrome ditutup. Tautan pendek perlu tujuan lengkap yang ditampilkan oleh X. Post terkunci, ambigu, terpotong, kedaluwarsa, berisiko, atau berisi tautan eksternal yang tidak dikenali dilewati. Bila struktur halaman X berubah, pengambilan bisa berhenti. Periksa hasil sebelum dikirim.

## Pengembangan

Dari root repo setelah instalasi dependensi, jalankan `node scripts/build-videy-x.mjs`. Hasilnya ada di `artifacts/videy-x` dan `artifacts/Antrean-Videy-X.zip`. Uji terarah dengan `node --experimental-strip-types --test scripts/videy-x.test.mjs`. Pembuatan PR memakai kredensial GitHub yang sudah dipakai Worker. Ekstensi tidak memerlukan kunci apa pun.
