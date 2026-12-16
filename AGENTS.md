# Panduan kerja agen

Berlaku untuk seluruh repositori `fashfdhgacd/koleksi_dr_pinguinn`. Pemilik menentukan prioritas dan ruang lingkup. Grok memimpin pengembangan dan koordinasi. ChatGPT/Codex menjadi wakil untuk audit, pengujian, perbaikan yang ditugaskan, dan meneruskan pekerjaan saat diminta pemilik. Agen lain mengikuti pembagian tugas yang sama.

## Sebelum mengedit

1. Perbarui referensi `origin/main`, cek perubahan lokal, lalu periksa PR terbuka, branch terkait, dan commit terbaru pada file yang akan disentuh.
2. Jika pekerjaan sudah berjalan, baca diff dan hasil tesnya. Lanjutkan branch yang ada hanya bila ditugaskan mengambil alih. Jika tugas tumpang tindih, kerjakan bagian yang terpisah dan catat bagian yang perlu dikoordinasikan. Pertahankan perubahan lokal milik orang lain.
3. Untuk tugas baru, buat branch dari `main` terbaru. Batasi satu PR pada satu tujuan. Gunakan fungsi yang sudah ada dan hindari perapian di luar tugas.

## Batas perubahan

- Ubah perilaku player, URL atau atribut iframe, iklan, dan popunder hanya atas instruksi khusus pemilik. Jangan tambahkan `sandbox` pada iframe pemutar.
- Pertahankan pengaturan tiap domain, bahasa publik `ms` (default), `id`, dan `en`, serta bahasa Indonesia di `/pemilik`. Periksa dampak perubahan rute pada canonical, hreflang, dan sitemap.
- Hormati status tersembunyi, blokir, penghapusan, dan pengecualian publik saat membaca katalog. Saat menyelesaikan konflik data, cocokkan ID dengan versi terbaru agar entri baru dan riwayat tetap utuh.
- Jaga autentikasi panel dan API pemilik. Jangan tampilkan token, kunci, data pribadi, atau isi file rahasia di log, commit, maupun PR.
- Hindari penulisan KV per kunjungan. Minta persetujuan pemilik untuk variabel lingkungan baru. Evaluasi dampak biaya Worker terhadap batas US$20 per bulan bila mengubah penggunaan sumber daya.
- Untuk perubahan skema atau migrasi data, jelaskan kompatibilitas dengan data lama, cara menjalankan ulang dengan aman, dan langkah pemulihan.

## Pengujian dan serah terima

- Uji alur yang diubah dan risiko regresinya. Untuk perubahan kode, jalankan `npm test` dan `npm run typecheck`. Jika ada error bawaan, bandingkan dengan commit dasar dan laporkan selisihnya. Pertahankan pemeriksaan tipe dan tes yang ada.
- Periksa diff terhadap `main` terbaru sebelum mengajukan PR. Jangan push langsung ke `main` atau menimpa branch agen lain. Tunggu CI hijau sebelum merge dan ikuti keputusan pemilik tentang penggabungan.
- Di PR, tulis tujuan, file atau fitur yang disentuh, hasil tes, hal yang belum terverifikasi, serta langkah berikutnya. Jika berhenti di tengah pekerjaan, sertakan nama branch dan commit terakhir agar agen berikutnya bisa meneruskan.
- Laporkan status PR, merge, dan deploy secara terpisah sesuai bukti GitHub dan Cloudflare. Sebutkan jika panel produksi belum diperiksa.
