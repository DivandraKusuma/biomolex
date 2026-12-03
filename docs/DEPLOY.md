# Deploying

BioMoleX is a static site: HTML, CSS, ES modules and data files. There is no build
step, no server code and no environment variables. Any host that serves files will
serve it.

---

## 0. One thing to change first

Five files carry a placeholder production URL, `https://biomolex.vercel.app`. Replace it with
your real one after the first deploy, or the social preview and the sitemap will point at the
wrong host:

```
index.html      og:url, og:image, twitter:image, canonical, the JSON-LD block
404.html        canonical
robots.txt      the Sitemap line
sitemap.xml     every <loc>
```

The site works without this. Only link previews and search engines care.

---

## 1. Vercel (recommended, free)

### From the terminal

```bash
npm i -g vercel
cd biomolex
vercel
```

| Prompt | Answer |
|---|---|
| Set up and deploy? | `y` |
| Which scope? | your own account |
| Link to existing project? | `n` |
| Project name | `biomolex` |
| In which directory is your code? | `./` |
| Want to modify settings? | `n` |

Then `vercel --prod` for the production URL.

### From GitHub (easier to maintain)

Push the folder to a repository, then on vercel.com choose **Add New → Project**,
import it, and deploy. Leave every build setting empty: framework preset **Other**,
no build command, output directory `./`. Each push then redeploys itself.

### About the large files

`assets/vendor/RDKit_minimal.wasm` is about 7 MB and `data/model.json` about 3 MB.
Both are well inside Vercel's limits. `vercel.json` already sets the WASM MIME type
and long cache headers, which matters: served as the wrong type, the chemistry
engine will not start.

---

## 2. Netlify

Drag the folder onto app.netlify.com/drop, or connect the repository with no build
command and `.` as the publish directory. Netlify serves `.wasm` correctly without
configuration.

---

## 3. GitHub Pages

Push to a repository, then Settings → Pages → Deploy from a branch → `main` / root.

One caveat: Pages serves from a subpath (`/<repo>/`), and every path in this app is
relative, so it works — but check the Model page loads its data before relying on
it in front of judges.

---

## 4. Competition fallback: running with no internet

The app needs no network once the files are on the machine:

```bash
cd biomolex
python3 -m http.server 8400
```

Open <http://localhost:8400>. Everything — RDKit, the model, the 3D conformers,
the plant index — is in the folder.

Copy the whole folder to a USB stick as well. If the venue's Wi-Fi fails, that
stick is the demo.

---

## 5. Links worth preparing in advance

| Link | What it does |
|---|---|
| `?view=analyse` | opens a tab directly (`overview`, `analyse`, `screening`, `model`) |
| `?smiles=<SMILES>` | runs one compound straight away |
| `?view=analyse&demo=batch` | loads twelve example compounds and processes them |
| `?theme=dark` / `?theme=light` | forces a mode, useful when capturing slides |

A URL-encoded SMILES is safest. For phlorizin:

```
?smiles=OC%5BC%40H%5D1O%5BC%40%40H%5D(Oc2cc(O)cc(O)c2C(%3DO)CCc2ccc(O)cc2)%5BC%40H%5D(O)%5BC%40%40H%5D(O)%5BC%40%40H%5D1O
```

Put one of these behind each slide, so a demo never depends on typing a SMILES
correctly under pressure.

---

## 6. Checklist before presenting

- [ ] The production URL opens on the venue's network, from a phone as well
- [ ] The Model page badge reads *trained model*
- [ ] Phlorizin returns about 59 nM and names both comparators
- [ ] Caffeine returns low confidence rather than a high number
- [ ] The malformed-input example reports an error rather than a result
- [ ] The 3D viewer turns when dragged
- [ ] Dark mode is readable on the actual projector
- [ ] `localhost` is running in a second tab
- [ ] The folder is on a USB stick
- [ ] A made-up address such as /nope shows the designed 404, not the host's default
