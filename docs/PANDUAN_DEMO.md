# Panduan Demonstrasi 5 Menit di Depan Juri

Alur ini membangun cerita: **masalah → senyawa alam → prediksi → kejujuran ilmiah
→ dampak untuk Indonesia.** Setiap langkah memberi juri satu hal untuk ditanyakan,
dan jawabannya sudah ada di layar.

---

## Persiapan

1. Buka aplikasi, tunggu sampai termuat (RDKit perlu 1–2 detik).
2. Siapkan dua tab: satu URL produksi, satu `localhost` sebagai cadangan.
3. Pastikan tab **Tentang model** berbunyi "model asli".
4. Kalau ruangannya terang, pakai mode terang. Kalau proyektor redup, mode gelap.

---

## Menit 1 — Masalah dan senyawa pembuka jalan

Buka **Beranda**. Tunjuk diagram dua panel.

> "SGLT2 adalah pintu di ginjal yang menarik gula kembali ke darah. Kalau pintu
> itu ditutup, kelebihan gula ikut keluar bersama urine. Itu cara kerja obat
> diabetes modern. Yang menarik: seluruh golongan obat ini berawal dari satu
> senyawa alami — phlorizin, dari kulit akar apel."

Gulir ke molekul 3D. Seret salah satunya.

> "Molekul ini bukan gambar. Koordinat tiga dimensinya dihitung dengan RDKit
> memakai medan gaya MMFF94, lalu digambar ulang di browser. Bisa diputar."

---

## Menit 2 — Prediksi pertama

Klik **Phlorizin**.

Tunjuk angka besar.

> "IC₅₀ sekitar 59 nanomolar. Hasil percobaan laboratorium yang sebenarnya 47
> nanomolar — dan nilai itu ada di dalam rentang yang kami tampilkan."

Gulir ke Langkah 3.

> "Perhatikan: kami tidak pernah memberi angka telanjang. Setiap prediksi datang
> bersama nilai kemiripan terhadap senyawa yang pernah dipelajari model."

---

## Menit 3 — Kejujuran ilmiah (bagian paling kuat)

Klik chip **Kafeina**.

> "Kafeina jelas bukan obat diabetes. Model tidak mengarang angka tinggi —
> hasilnya 1,4 mikromolar, dan labelnya 'perlu hati-hati' karena bentuknya jauh
> berbeda dari apa pun yang pernah dipelajari model."

Klik chip **SMILES keliru**.

> "Kalau masukannya salah, aplikasi bilang salah. Kesalahan input tidak pernah
> kami samarkan menjadi 'senyawa tidak aktif'."

Buka **Tentang model**, tunjuk grafik sebar.

> "256 senyawa uji ini kerangka strukturnya dipisah total dari data latih. Kalau
> kami membagi data secara acak, angkanya akan terlihat jauh lebih bagus — tapi
> palsu."

Tunjuk grafik batang di sebelahnya.

> "Dan ini alasan label kepercayaan itu ada: galat model hampir dua kali lebih
> kecil untuk molekul yang mirip data latih."

---

## Menit 4 — Dari ratusan ribu senyawa menjadi daftar prioritas

Buka **Jelajah**.

> "Model yang sama kami pakai menyaring 243 ribu senyawa bahan alam. Hanya 277
> yang tembus ambang, dan tidak satu pun sekelas obat yang beredar. Kami laporkan
> apa adanya."

Tunjuk batang kepercayaan.

> "Dan kami tunjukkan sendiri bahwa 91% prediksi berada di luar wilayah yang
> dikuasai model. Ini daftar prioritas untuk diuji di laboratorium, bukan klaim
> penemuan obat."

Tunjuk tabel kandidat.

> "Pola kimianya konsisten: hampir semuanya glikosida fenolik dan flavonoid
> C-glikosida — golongan yang memang mirip phlorizin. Model menemukan kembali
> logika kimia yang benar."

---

## Menit 5 — Dampak untuk Indonesia

Kembali ke **Analisis**, klik chip **Mangiferin**.

Gulir ke Langkah 6.

> "Mangiferin, senyawa khas daun mangga. Aplikasi menelusuri kode identitas
> molekulnya dan menemukan tumbuhan Indonesia yang mengandungnya."

Coba juga **Kuersetin** → muncul Kelor, Bawang merah, Jambu biji, Teh.

Penutup:

> "Semuanya berjalan di dalam browser. Tidak ada server, tidak ada biaya, bisa
> dibuka siapa saja lewat satu tautan — dan tetap jalan walaupun internetnya mati."

---

## Pertanyaan yang kemungkinan ditanyakan

**"Apakah ini benar-benar memanggil SwissADME dan ProTox?"**
Buka **Tentang model**, tunjuk tabel "Yang BioMoleX tidak klaim".
> "Tidak, dan kami nyatakan terbuka. Keempat layanan itu tidak punya API publik
> tanpa kunci yang bisa dipanggil dari browser. Jadi kami menghitung sendiri
> parameter yang aturan publikasinya terbuka — Lipinski, Ghose, Veber, Egan,
> Muegge, ruang WLOGP–TPSA, dan 30 pola gugus bermasalah — lalu menyediakan
> tautan verifikasi satu klik. Kami tidak pernah mengarang nilai LD50."

**"Seberapa akurat modelnya?"**
> "R² 0,73 dan RMSE 0,61 satuan pIC₅₀ pada data uji dengan kerangka struktur yang
> terpisah penuh. RMSE 0,61 berarti ketidakpastian IC₅₀ sekitar empat kali lipat,
> karena pIC₅₀ memakai skala logaritma. Itu sebabnya kami selalu menampilkan
> rentang, bukan satu angka."

**"Kenapa scaffold split, bukan acak?"**
> "Pembagian acak membuat senyawa dengan kerangka yang sama bisa muncul di data
> latih dan data uji sekaligus, jadi akurasinya terlihat bagus secara palsu. Kami
> memisahkan 392 kerangka Bemis–Murcko dan memverifikasi tidak ada satu pun yang bocor."

**"Modelnya jalan di mana? Butuh server?"**
> "Tidak. Model SVR-nya kami ekspor jadi daftar senyawa penopang dan koefisiennya,
> lalu rumusnya dihitung ulang di JavaScript. Sudah kami verifikasi bahwa indeks
> bit fingerprint RDKit versi Python sama persis dengan versi WebAssembly, jadi
> hasilnya identik — selisihnya di orde 10 pangkat minus 14."

**"Apa kelemahan terbesarnya?"**
Buka daftar batasan di **Tentang model**.
> "Model hanya membaca struktur 2D — tidak ada bentuk 3D protein maupun cara
> molekul menempel. Data latihnya juga didominasi turunan C-aril glukosida, jadi
> untuk golongan kimia yang jauh berbeda prediksinya kurang bisa dipercaya. Itu
> sebabnya setiap hasil kami beri label kepercayaan."

**"Apa langkah selanjutnya?"**
> "Simulasi penambatan molekuler untuk kandidat teratas, lalu uji penghambatan
> penyerapan glukosa di laboratorium — dimulai dari senyawa yang bahan bakunya
> tersedia di Indonesia."
