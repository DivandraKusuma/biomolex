# Panduan Melatih Ulang Model di Laptop Sendiri

Model yang ada di dalam paket ini **sudah jadi dan sudah terlatih** dari berkas
`IC50s_ChEMBL.csv` milikmu. Aplikasi langsung bisa dipakai tanpa melakukan apa pun.

Panduan ini untuk kalau kamu ingin:

* melatih ulang dari nol (misalnya setelah mengunduh data ChEMBL yang lebih baru),
* mengganti target protein,
* atau menjalankan penyaringan database senyawa alam COCONUT.

---

## 0. Persiapan sekali saja

```bash
cd biomolex
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

Cek pemasangan berhasil:

```bash
python -c "from rdkit import Chem; print('RDKit siap')"
```

---

## 1. Di mana data disimpan

Semua data tinggal di folder `data/`. Isinya saat ini:

| Berkas | Asal | Status |
|---|---|---|
| `IC50s_ChEMBL.csv` | unduhan ChEMBL milikmu | **sudah ada** (2.323 baris) |
| `SGLT2_cleaned.csv` | hasil langkah 1 | sudah ada (1.284 senyawa) |
| `SGLT2_excluded.csv` | hasil langkah 1 | sudah ada (catatan data yang dibuang) |
| `SGLT2_scaffold_groups.csv` | hasil langkah 1 | sudah ada (pembagian train/test) |
| `SGLT2_cv_folds.csv` | hasil langkah 1 | sudah ada (5 lipatan validasi) |
| `SGLT2_training.csv` / `SGLT2_testing.csv` | hasil langkah 1 | sudah ada |
| `model.json` | hasil langkah 2 | sudah ada (3,1 MB — ini yang dipakai aplikasi) |
| `metrics.json`, `test_predictions.json` | hasil langkah 2 | sudah ada |
| `molecules3d.json`, `plants_id.json` | hasil langkah 3 | sudah ada |
| `NaturalCompounds_COCONUT.csv` | **harus kamu unduh sendiri** | belum ada (terlalu besar) |

> **Aturan sederhana:** semua yang dipakai aplikasi web tinggal di `data/`,
> semua skrip tinggal di `tools/`. Tidak ada folder lain yang perlu dihafal.

---

## 2. Mengunduh data ChEMBL yang baru (opsional)

Berkas yang ada sekarang sudah benar, jadi langkah ini hanya kalau kamu ingin
data terbaru atau mengganti target protein.

1. Buka <https://www.ebi.ac.uk/chembl/explore/target/CHEMBL3884>
   (CHEMBL3884 = SGLT2 manusia. Ganti kodenya kalau mau target lain.)
2. Masuk tab **Activities**.
3. Saring: **Standard Type = IC50**.
4. Klik tombol unduh, pilih **CSV**.
5. Simpan hasilnya sebagai `data/IC50s_ChEMBL.csv` (timpa yang lama).

Skrip sudah mengenali dua format ekspor ChEMBL sekaligus — yang memakai pemisah
titik koma dengan nama kolom panjang (`"Molecule ChEMBL ID"`, `"Smiles"`, …)
maupun format lama dengan koma. Kamu tidak perlu mengubah apa pun secara manual.

---

## 3. Menjalankan pelatihan

Tiga perintah, berurutan:

```bash
python tools/01_prepare_data.py     # ± 30 detik
python tools/02_train_model.py      # ± 15 detik
python tools/03_build_assets.py     # ± 60 detik
```

### Apa yang kamu lihat di layar

`01_prepare_data.py` mencetak setiap langkah pembersihan beserta jumlah baris
yang dibuang. Angka yang seharusnya muncul untuk data saat ini:

```
2.323 baris mentah
  -219  relasi bukan '='        -> 2.104
  -4    data_validity_comment   -> 2.100
  -389  potential_duplicate     -> 1.711
1.711 pengukuran -> 1.284 senyawa unik
Train 1028 (80,1%) | Test 256 (19,9%)
Kerangka unik: 392 | bertumpang-tindih: 0
```

`02_train_model.py` mencetak hasil validasinya:

```
varian web      (biner, tanpa chirality) : R2=0.731 MAE=0.449 RMSE=0.606
varian notebook (count + chirality)      : R2=0.729 MAE=0.443 RMSE=0.608
```

Kalau angkamu sama persis dengan ini, berarti pelatihannya berhasil dan sama
dengan yang ada di notebook penelitianmu.

### Memeriksa hasilnya

```bash
node tools/selftest.mjs      # harus "44 lulus, 0 gagal"
python -m http.server 8000   # lalu buka http://localhost:8000
```

Di aplikasi, buka tab **Tentang model** — angkanya harus berubah mengikuti hasil
pelatihan barumu.

---

## 4. Dua varian fitur: kenapa ada dua angka?

Ini perlu kamu sebut di naskah penelitian, karena juri sering bertanya.

RDKit versi WebAssembly (yang jalan di peramban) hanya menyediakan fingerprint
**biner** dan belum mendukung `includeChirality`. Notebook penelitianmu memakai
fingerprint **count** dengan chirality aktif. Jadi ada dua varian:

| Varian | Fingerprint | Dipakai di | R² | RMSE |
|---|---|---|---|---|
| notebook | count + chirality | notebook penelitian | 0,729 | 0,608 |
| web | biner, tanpa chirality | aplikasi BioMoleX | 0,731 | 0,606 |

Selisihnya praktis nol — jadi tidak ada yang dikorbankan. Yang penting: indeks
bit RDKit-Python pada konfigurasi "web" **sama persis** dengan indeks bit
RDKit-JavaScript (sudah diverifikasi bit demi bit), sehingga prediksi di
peramban identik dengan prediksi di laptop. `02_train_model.py` selalu mencetak
kedua angka supaya kamu bisa melaporkannya apa adanya.

---

## 5. Menyaring database senyawa alam COCONUT

Berkas COCONUT berukuran sekitar 1,5 GB, jadi tidak ikut dalam paket ini.
Aplikasi tetap berjalan normal tanpa berkas ini — tab **Jelajah** akan memakai
ringkasan hasil penelitianmu yang sudah tertanam.

Kalau ingin menjalankan sendiri:

1. Buka <https://coconut.naturalproducts.net/download>
2. Unduh berkas **CSV lengkap**.
3. Simpan sebagai `data/NaturalCompounds_COCONUT.csv`
4. Jalankan:

```bash
# coba dulu dengan 20.000 senyawa (± 2 menit) untuk memastikan lancar
python tools/04_screen_coconut.py --limit 20000

# kalau sudah yakin, jalankan semuanya (± 30-60 menit)
python tools/04_screen_coconut.py --jobs 4
```

Hasilnya:

* `results/SGLT2_screening_results.csv` — hasil lengkap semua senyawa
* `data/screening_top.json` — ringkasan + kandidat teratas, otomatis terbaca aplikasi

Buka tab **Jelajah**, angkanya akan berganti dengan hasil perhitunganmu sendiri.
Kamu juga bisa mengunggah berkas CSV besarnya langsung lewat tombol
**"Muat SGLT2_screening_results.csv"** untuk menjelajah dan menyaringnya di layar.

---

## 6. Mengganti senyawa contoh & molekul 3D

Molekul 3D di aplikasi adalah konformer sungguhan hasil RDKit (ETKDG + optimasi
MMFF94), bukan gambar. Untuk menambah atau mengganti:

1. Buka `tools/03_build_assets.py`
2. Tambahkan barisnya pada daftar `SHOWCASE`:
   ```python
   ("kunci", "Nama Tampil", "SMILES", MW_harapan, "Golongan", "Penjelasan singkat"),
   ```
   `MW_harapan` berfungsi sebagai pemeriksa: kalau SMILES-mu salah ketik,
   skrip akan berhenti dan memberi tahu, bukan diam-diam membuat molekul keliru.
3. Jalankan `python tools/03_build_assets.py`
4. Untuk memunculkannya sebagai tombol contoh, tambahkan juga di `EXAMPLES`
   pada `assets/js/app.js`.

Cara yang sama berlaku untuk indeks tumbuhan (daftar `PLANTS` di berkas yang sama).

---

## 7. Mengganti target protein

Semua skrip sebenarnya tidak terikat pada SGLT2. Untuk mengganti target:

1. Unduh data aktivitas target baru dari ChEMBL (langkah 2), simpan dengan nama
   berkas yang sama.
2. Jalankan ulang langkah 3. Seluruh pipeline akan menyesuaikan sendiri.
3. Ubah teks penjelasan di `index.html` dan `assets/js/app.js`
   (kata "SGLT2" muncul di judul, beranda, dan teks interpretasi).
4. Ganti diagram `assets/img/mechanism-sglt2.svg` bila mekanismenya berbeda.

Yang perlu diperhatikan: ambang kelas kekuatan (pIC₅₀ ≥ 7 "kuat", ≥ 8 "sangat
kuat") ditetapkan khusus untuk SGLT2 berdasarkan potensi obat gliflozin. Untuk
target lain, sesuaikan di fungsi `potencyClass` pada `assets/js/model.js`.

---

## 8. Kalau ada yang bermasalah

| Pesan | Artinya | Yang dilakukan |
|---|---|---|
| `Tidak menemukan data/IC50s_ChEMBL.csv` | berkas hilang atau salah nama | periksa nama berkas, harus persis |
| `Kolom wajib tidak ada` | format CSV bukan ekspor ChEMBL | unduh ulang lewat tombol Download CSV di situs ChEMBL |
| `Kerangka bocor antara data latih dan data uji` | ada kesalahan pada pembagian data | jalankan ulang `01_prepare_data.py` dari awal |
| `Rekonstruksi dual_coef tidak cocok` | versi scikit-learn tidak cocok | `pip install -U scikit-learn`, lalu latih ulang |
| Aplikasi menampilkan "Gagal memuat" | `data/model.json` belum ada atau rusak | jalankan ulang `02_train_model.py` |
| Peramban menolak memuat modul | membuka `index.html` lewat klik dua kali | harus lewat server: `python -m http.server 8000` |
