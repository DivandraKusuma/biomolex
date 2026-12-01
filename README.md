# BioMoleX

**Kenali potensi obat dari bentuk molekulnya.**

Aplikasi web untuk penelitian *Machine Learning-Assisted Screening of Natural
Compounds for SGLT2 Inhibition with Integrated ADMET Profiling and Indonesian
Plant Source Identification.*

Tempel satu kode struktur (SMILES), dan BioMoleX menampilkan: perkiraan IC₅₀,
seberapa pantas hasil itu dipercaya, struktur 3D yang bisa diputar, profil
ADMET, tanda bahaya pada struktur, dan tumbuhan Indonesia yang mengandungnya.

---

## Sudah siap pakai

Model di dalam paket ini **sudah dilatih** dari berkas `IC50s_ChEMBL.csv` milikmu:

| | |
|---|---|
| Senyawa dipelajari | **1.284** (dari 2.323 baris ChEMBL) |
| Model | Multi-FP + MinMax-SVR (C = 3, ε = 0,1), 1.014 senyawa penopang |
| R² data uji | **0,731** |
| RMSE | **0,606** (CI 95%: 0,535 – 0,676) |
| Pembagian data | Bemis–Murcko scaffold split 80/20, 392 kerangka terpisah total |

Angka ini sama persis dengan hasil Notebook 02/03 penelitianmu
(R² 0,729 · MAE 0,443 · RMSE 0,608 pada varian fingerprint yang sama).

---

## Menjalankan

### 1. Dengan backend Python Project-SGLT2 (direkomendasikan — model eksak + 5 model pembanding + 3D + IBFI)

```bash
cd biomolex
pip install -r requirements.txt
python server.py
# buka http://localhost:5000
```

Server Flask di `server.py` memuat model eksak dari `Project-SGLT2` (`models/final_multifp_svr.joblib` dengan Multi-FP *count + chirality*, ditambah 4 model pembanding: `SVR-Tanimoto`, `Random Forest`, `XGBoost`, dan `LightGBM`), konformer 3D RDKit real-time, serta penelusuran spesies langsung ke IBFI.

### 2. Mode statis / luring di laptop (tanpa backend)

```bash
cd biomolex
python -m http.server 8000
# buka http://localhost:8000
```

Bila backend Python tidak aktif, BioMoleX otomatis beralih ke model fallback di peramban (`data/model.json` + RDKit WebAssembly).

> Jangan membuka `index.html` dengan klik dua kali. Peramban menolak memuat
> modul JavaScript dari `file://`. Harus lewat server lokal seperti di atas.

### Deploy ke Railway (backend + frontend) atau Vercel (frontend statis)

* **Railway (full stack):** cukup hubungkan folder `biomolex/` ke Railway — berkas `Procfile`, `railway.json`, dan `requirements.txt` sudah siap (`gunicorn server:app --bind 0.0.0.0:$PORT`).
* **Vercel + Railway:** deploy `biomolex/` ke Vercel (framework **Other**) dan arahkan ke backend Railway melalui `?api=https://<nama-app>.up.railway.app` (tersimpan otomatis di `localStorage`) atau `window.BIOMOLEX_API_URL`.

Panduan lengkap: [`docs/DEPLOY.md`](docs/DEPLOY.md).

---

## Isi aplikasi

| Tab | Isi |
|---|---|
| **Beranda** | Penjelasan cara kerja SGLT2 lewat diagram, tiga aksi utama, enam molekul 3D yang bisa diputar |
| **Analisis** | Hasil ditampilkan sebagai 7 langkah berurutan: molekul → kekuatan → kepercayaan → sifat obat → tanda bahaya → tumbuhan → tindak lanjut. Ada juga mode banyak senyawa (CSV) |
| **Jelajah** | Kandidat terbaik hasil penyaringan database senyawa alam COCONUT |
| **Tentang model** | Akurasi, cara model dibuat, apa yang **tidak** diklaim, dan batasannya |

Semua tampilan punya mode terang dan gelap.

---

## Yang membuat ini bukan sekadar tampilan

**Model sungguhan berjalan di peramban.** Bukan panggilan ke server, bukan angka
yang ditanam. Model SVR diekspor menjadi daftar senyawa penopang beserta
koefisiennya, lalu rumus `Σ dual_coefᵢ × K(x, svᵢ) + intercept` dihitung ulang di
JavaScript. Sudah diverifikasi: indeks bit fingerprint RDKit-Python **sama persis**
dengan RDKit-WebAssembly, sehingga hasilnya identik dengan di Python
(selisih maksimum 5 × 10⁻¹⁴).

**Molekul 3D-nya nyata.** Koordinat x/y/z tiap atom dihitung dengan RDKit
(ETKDG + optimasi medan gaya MMFF94), lalu digambar ke canvas dengan algoritma
pelukis. Bukan gambar, bukan animasi. Seret untuk memutar.

**Setiap prediksi datang dengan kejujurannya.** Tidak ada angka telanjang: semua
disertai nilai kemiripan terhadap data latih dan label kepercayaan, karena galat
model hampir dua kali lebih besar untuk molekul yang jauh berbeda (MAE 0,37 vs 0,64).

**Kesalahan input tidak disamarkan.** SMILES yang keliru ditampilkan sebagai
galat, tidak pernah dilaporkan sebagai "senyawa tidak aktif".

---

## Yang BioMoleX tidak klaim

Keempat layanan berikut tidak menyediakan API publik tanpa kunci yang bisa
dipanggil dari peramban. Jadi BioMoleX menghitung sendiri apa yang aturannya
terbuka, menyatakan dengan jelas apa yang tidak dihitung, dan menyediakan
tautan verifikasi satu klik dengan SMILES siap tempel.

| Layanan | Status | Yang dilakukan BioMoleX |
|---|---|---|
| SwissADME | tidak ada API publik | Menghitung Lipinski, Ghose, Veber, Egan, Muegge, lead-likeness, ruang WLOGP–TPSA |
| ProTox 3.0 | tidak ada API publik | 30 pola SMARTS gugus bermasalah (ToxAlerts, Brenk, PAINS). **Tidak** mengarang nilai LD50 |
| ADMETlab 3.0 | terhalang CORS | Tautan verifikasi; panggil dari notebook bila perlu otomatis |
| IBFI | tidak ada API publik | Indeks InChIKey lokal: 22 senyawa, 36 spesies, bisa diganti hasil IBFI sendiri |

Tabel ini juga ada di dalam aplikasi, pada tab **Tentang model** — tunjukkan
kalau juri bertanya soal integrasi API.

---

## Melatih ulang di laptop sendiri

Semua data tinggal di `data/`, semua skrip di `tools/`. Tiga perintah:

```bash
pip install -r requirements.txt
python tools/01_prepare_data.py     # ChEMBL mentah -> data latih bersih
python tools/02_train_model.py      # latih + ekspor model.json
python tools/03_build_assets.py     # konformer 3D + indeks tumbuhan
```

Untuk menyaring database COCONUT (berkasnya harus diunduh sendiri karena
berukuran ±1,5 GB):

```bash
python tools/04_screen_coconut.py --limit 20000   # uji coba
python tools/04_screen_coconut.py --jobs 4        # seluruh database
```

Panduan lengkap termasuk cara mengganti target protein, menambah molekul 3D,
dan daftar pesan galat: [`docs/PANDUAN_TRAINING.md`](docs/PANDUAN_TRAINING.md).

---

## Isi folder

```
biomolex/
├── index.html                   satu halaman, empat tab
├── vercel.json                  konfigurasi hosting (MIME type WASM, cache)
├── requirements.txt             kebutuhan Python untuk melatih ulang
├── assets/
│   ├── css/app.css              design system ungu, terang + gelap
│   ├── img/                     ilustrasi SVG (diagram SGLT2, hero, empty state)
│   ├── js/
│   │   ├── app.js               perakit antarmuka & semua tampilan
│   │   ├── chem.js              pembungkus RDKit: SMILES, deskriptor, fingerprint
│   │   ├── model.js             inferensi MinMax-SVR di peramban
│   │   ├── viewer3d.js          penampil molekul 3D (canvas, tanpa pustaka luar)
│   │   ├── admet.js             aturan mirip-obat & perkiraan penyerapan
│   │   ├── tox.js               30 pola gugus bermasalah
│   │   ├── plants.js            penelusuran sumber tumbuhan
│   │   ├── charts.js            9 jenis grafik SVG
│   │   ├── interpret.js         penerjemah angka menjadi kalimat
│   │   └── icons.js             ikon garis SVG
│   └── vendor/                  RDKit WebAssembly (ikut dalam paket, jalan luring)
├── data/                        data latih, model, aset — semuanya di sini
└── tools/                       skrip pelatihan + selftest.mjs
```

---

## Pengujian

```bash
node tools/selftest.mjs
```

Memeriksa 44 hal: kontrak fitur Python ↔ JavaScript tetap 6.311 bit, setiap pola
SMARTS benar-benar menyala pada senyawa ujinya, InChIKey senyawa acuan cocok
dengan literatur, SMILES tidak valid ditolak, phlorizin yang ada di data latih
diprediksi mendekati nilai percobaannya, dan semua geometri 3D utuh.

---

## Lisensi dan atribusi

Kode aplikasi: MIT. RDKit: BSD 3-klausa.
Data: ChEMBL (CC BY-SA 3.0), COCONUT (CC BY 4.0) — sebutkan versi dan tanggal
akses pada naskah penelitian.

Hasil prediksi bersifat komputasi dan tidak menggantikan uji laboratorium.
Bukan untuk penggunaan klinis atau diagnosis.
