# Panduan Deploy

BioMoleX mendukung dua mode sekaligus:
1. **Mode Hybrid / Full-Stack (`server.py` di Lokal atau Railway)** — menjalankan model eksak `Project-SGLT2` (`Multi-FP count + chirality MinMax-SVR` + 4 model pembanding: `SVR-Tanimoto`, `Random Forest`, `XGBoost`, `LightGBM`), konformer 3D real-time, dan penelusuran spesies IBFI langsung.
2. **Mode Statis Murni (Vercel / Netlify / GitHub Pages / Luring)** — tanpa server Python; otomatis memakai model RDKit WebAssembly di peramban (`data/model.json`) beserta indeks lokal `data/ibfi_index.json` dan `data/screening_top.json`.

---

## 0. Menjalankan Backend Project-SGLT2 di Lokal & Railway

### Di laptop (lokal)

```bash
cd biomolex
pip install -r requirements.txt
python server.py
# buka http://localhost:5000
```

### Deploy backend ke Railway

Folder `biomolex/` sudah berisi `Procfile`, `railway.json`, `requirements.txt`, dan salinan mandiri seluruh `.joblib` di `models/`.
1. Push folder `biomolex/` ke GitHub (pastikan `models/*.joblib` ikut ter-commit atau gunakan Git LFS bila repo besar).
2. Buat proyek baru di [railway.app](https://railway.app) → **Deploy from GitHub repo**.
3. Railway akan membaca `Procfile` & `railway.json` secara otomatis (`gunicorn server:app --bind 0.0.0.0:$PORT --workers 1 --threads 4 --timeout 120`, healthcheck `/api/health`).
4. Setelah aktif, kamu bisa membuka langsung URL Railway tersebut, atau menghubungkan frontend Vercel ke backend Railway dengan menambahkan parameter `?api=https://<app>.up.railway.app` (tersimpan di `localStorage`; pakai `?api=off` untuk kembali ke mode browser murni).

---

## 1. Vercel (direkomendasikan, gratis)

### Lewat terminal

```bash
npm i -g vercel
cd biomolex
vercel login
vercel --prod
```

Saat ditanya:

| Pertanyaan | Jawaban |
|---|---|
| Set up and deploy? | `y` |
| Which scope? | akun pribadimu |
| Link to existing project? | `n` |
| Project name | `biomolex` |
| In which directory is your code? | `./` |
| Want to modify settings? | `n` |

Selesai — URL `https://biomolex.vercel.app` langsung aktif.

### Lewat GitHub (lebih mudah dirawat)

1. Buat repositori baru di GitHub, unggah seluruh isi folder ini.
2. Buka [vercel.com/new](https://vercel.com/new), pilih repositori tersebut.
3. Framework Preset: **Other**. Build Command: **kosongkan**. Output Directory: **kosongkan**.
4. Klik **Deploy**.

Setiap `git push` akan menerbitkan ulang otomatis.

### Berkas besar

`assets/vendor/RDKit_minimal.wasm` (±7,5 MB) dan `data/model.json` (±3,1 MB)
keduanya di bawah batas Vercel dan dikompres otomatis saat dikirim.
`vercel.json` sudah mengatur MIME type `application/wasm` — tanpa itu peramban
menolak memuat RDKit.

Kalau memakai Git, pastikan keduanya ikut ter-*commit*:

```bash
git add -f assets/vendor/RDKit_minimal.wasm data/model.json
```

> Jangan meng-commit `data/NaturalCompounds_COCONUT.csv` (±1,5 GB).
> Berkas itu sudah masuk `.gitignore`.

---

## 2. Netlify

Seret folder ini ke [app.netlify.com/drop](https://app.netlify.com/drop).
Kalau `.wasm` gagal dimuat, tambahkan berkas `_headers`:

```
/assets/vendor/RDKit_minimal.wasm
  Content-Type: application/wasm
```

---

## 3. GitHub Pages

```bash
git init && git add -A && git commit -m "BioMoleX"
git branch -M main
git remote add origin https://github.com/<akun>/biomolex.git
git push -u origin main
```

Lalu **Settings → Pages → Source: main / (root)**.
GitHub Pages sudah menyajikan `.wasm` dengan MIME type yang benar.

---

## 4. Cadangan saat lomba: jalan tanpa internet

Panitia kadang membatasi jaringan. Siapkan ini di laptop:

```bash
cd biomolex
python -m http.server 8000
```

Buka `http://localhost:8000`. **Seluruh aplikasi berjalan sepenuhnya luring** —
RDKit, model, konformer 3D, dan semua data ada di dalam folder. Yang butuh
internet hanya tombol verifikasi ke SwissADME/ProTox.

---

## 5. Tautan yang bisa disiapkan sebelumnya

| Tautan | Hasil |
|---|---|
| `?view=analisis` | langsung membuka tab tertentu (`beranda`, `analisis`, `jelajah`, `model`) |
| `?smiles=<SMILES>` | langsung menjalankan analisis satu senyawa |
| `?view=analisis&demo=batch` | memuat 12 senyawa contoh dan memprosesnya |
| `?theme=dark` / `?theme=light` | memaksa mode tertentu (berguna untuk menangkap gambar slide) |

Contoh tautan demo phlorizin siap klik:

```
https://biomolex.vercel.app/?smiles=OC%5BC%40H%5D1O%5BC%40%40H%5D(Oc2cc(O)cc(O)c2C(%3DO)CCc2ccc(O)cc2)%5BC%40H%5D(O)%5BC%40%40H%5D(O)%5BC%40%40H%5D1O
```

---

## 6. Daftar periksa sebelum presentasi

- [ ] `node tools/selftest.mjs` lulus semua (44 lulus, 0 gagal)
- [ ] Tab **Tentang model** menampilkan R² 0,73 dan badge "model asli"
- [ ] Molekul 3D di Beranda berputar dan bisa diseret
- [ ] Chip **Phlorizin** memberi IC₅₀ sekitar 59 nM dengan kepercayaan tinggi
- [ ] Chip **SMILES keliru** menampilkan pesan galat yang rapi, bukan halaman rusak
- [ ] Mode banyak senyawa: tombol **Muat 12 contoh** berjalan sampai selesai
- [ ] Unduh CSV berfungsi dan terbuka rapi di Excel
- [ ] Mode gelap dan terang keduanya terbaca
- [ ] URL produksi dibuka di ponsel — tata letak tetap rapi
- [ ] Cadangan luring (`python -m http.server`) sudah dicoba
