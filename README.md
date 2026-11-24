# BenchFig

BenchFig is the lab's local, English-only scientific figure editor: drawings,
connectors, cell and membrane tools, 3,000 licensed scientific illustrations,
and editable data plots (including volcano plots) with statistics. It is a fork
of [DrawPlotia](https://github.com/GPTchatly/DrawPlotia) (Apache-2.0); see
[NOTICE](NOTICE) and [THIRD_PARTY.md](THIRD_PARTY.md).

## Quick start (macOS)

1. Install Node.js 24 or newer once (from nodejs.org, Homebrew or nvm).
2. Double-click **BenchFig.app** in this folder. It finds a suitable Node,
   starts BenchFig and opens it in its own window (Chrome, Edge or Brave in app
   mode; otherwise your default browser). Drag it to the Dock if you like.
3. Close the window when you are done. The small server keeps running in the
   background until you log out; `pkill -f serve-local.mjs` stops it sooner.

The first time, macOS may refuse to open it: right-click **BenchFig.app** →
Open → Open. If something goes wrong, double-click **start.command** instead:
it does the same in a Terminal window, shows any errors, and stops when you
close that window or press Ctrl+C. From a terminal, `npm start` runs the server.

## Keep your work safe

- Figures are saved **only in this browser**, at this exact address. The app
  window uses Chrome's normal storage, so figures made in a Chrome tab show up
  there too, but figures made in Safari do not. Another
  browser, a private window or clearing site data will not show them.
- Use **File → Save project file** to download an `.obf.json` backup of anything
  important, and keep it with your data. Reopen it with **File → Open project…**.
- After pulling new code, run `npm run build` before starting. If an old
  version still shows, reload the page twice (it caches itself for offline use).

## Credits before you publish

Many drawings are CC BY and need attribution. Before submitting a figure,
open the **License** tab, fix anything marked "Review licensing", and use
**Export figure with credits** so the credits file travels with your SVG/PNG/PDF.
CC BY-SA drawings carry share-alike obligations. Imported SVGs without a known
license are flagged as not publication-ready.

## Importing icons from Bioicons and elsewhere

Use **Import local SVG** in the Assets panel. Files are cleaned up and checked
before import; fill in the creator, source and license in the dialog so credits
stay complete. Very large drawings (over ~500 KB) use a lot of a figure's
vector budget; about eight of them fill one figure.

---

The rest of this file is the upstream DrawPlotia documentation.

Figures stay in the browser's local storage (IndexedDB) and are never uploaded.
Use the same address and port each time, because browser documents belong to
that origin, and save portable `.obf.json` backups before clearing browser data
or moving computers. Five example figures are in `examples/`, and seven science
examples are in `examples/sciences/`.

Read [the user guide](docs/LOCAL_TEST_GUIDE.md), the
[artwork editing guide](docs/ARTWORK_EDITOR.md) and
[the data analysis guide](docs/DATA_ANALYSIS.md).

## Develop

From this directory:

```sh
npm ci --ignore-scripts
npm --prefix app ci --ignore-scripts
npm test
npm run typecheck:domain
npm --prefix app run typecheck
npm run i18n:check
npm run build
npm start
```

Dependencies are pinned in the two npm lockfiles. Initial installation requires
access to the public npm registry or a populated npm cache. The Fabric and
DOMPurify packages are vendored under `vendor/` and retain their licences.

Browser checks need Playwright's Chromium binary and the production app already
served at the default address:

```sh
npm --prefix app exec -- playwright install chromium
npm run test:browser
npm run test:data-plots-browser
npm run test:publication-browser
node tests/smart-plots-browser.mjs
node tests/plot-workflow-browser.mjs
node tests/column-plots-browser.mjs
```

More suites are in `tests/*-browser.mjs` and the `test:*` scripts in
`package.json`. Use `OPENRENDER_PORT` for both the server and the browser tests
to choose another port. Generated reports go to `reports/`, which is not part of
this snapshot.

## Features

- Editable text, shapes, block arrows, flowchart symbols and callouts; lines and
  attached straight, elbow or curved connectors with arrow, bar, circle and
  diamond ends; groups and nested group editing, a searchable Layers tree,
  alignment, smart guides, rulers and labelled undo history.
- PNG/JPEG images with reversible crop, replace and flip. An SVG artwork editor
  for colours, gradients, labels, path anchors and Bézier handles.
- Native cell, membrane, DNA, panel and scale-bar tools. Components (linked
  instances) and repeats (rows, grids and circles).
- **Insert plot** imports local CSV/TSV files, pasted tables or typed values and
  creates 15 editable vector plot types, with smart mappings, column means with
  SD error bars, time series and long or wide grouped data. Plots can have up to
  1,000 groups and 100,000 points; a legend that does not fit is hidden with a
  notice, and crowded labels are thinned. Statistical comparisons include paired
  and independent tests, one-way ANOVA with Tukey HSD, and Kruskal–Wallis with
  Dunn comparisons, with adjusted p-values and plot brackets.
- 2,968 scientific drawings from 12 sources with science and subcategory
  browsing, search, filters, provenance and credit reports. Per-item licences
  include CC0, public domain, CC BY 3.0/4.0, MIT and CC BY-SA 4.0.
- Shared colour, text and line styles in the Styles tab.
- A Figures tab lists the figures saved in this browser with thumbnails, search
  and one level of folders; figures can be duplicated, moved, or inserted into
  another figure, and a selection can be saved to Your Library.
- Validated SVG, PNG at 72–2400 dpi, and vector PDF through the browser's print
  dialog, at physical size, for the whole figure or per panel, with an advisory
  publication check. Export with credits packages SVG, PNG, the editable project
  and complete notices.
- The interface is available in English, French, Spanish, Portuguese, German,
  Italian, Finnish, Polish and Russian.
- Portable format-6 projects with embedded artwork, licence notices and local
  images; atomic autosave and previous-revision recovery. Projects from older
  releases (formats 1–5) migrate when opened; older releases cannot open files
  saved by this one, so keep portable backups.

The supported SVG import subset includes paths, basic geometry, groups, text,
gradients and clipping. Scripts, external images and resources, stylesheets,
animation, filters and `use` are rejected visibly.

This is a local browser release. It includes no native installer and claims no
scientific certification, broad external-tool export review, or service-worker
offline installation. Publication rights and scientific suitability require the
figure author's review; share-alike artwork always requires a licence review
before publication.

## Licensing and integrity

Code retains [Apache-2.0](LICENSE); [NOTICE](NOTICE) records upstream authorship,
changes and the artwork sources. Artwork, fonts, Fabric, DOMPurify and bundled
dependencies retain their separate licences and attribution. See
`app/dist/licenses/third-party.txt`, the other files under `app/dist/licenses/`,
[THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) and
`app/src/assets/packs/library-manifest.json`. The public upstream revision is
recorded in `docs/upstream-source.lock.json`. Standard shape outlines use Apache
POI's PowerPoint presets; see [shape geometry](docs/SHAPE_GEOMETRY.md).

[RELEASE_NOTES.md](RELEASE_NOTES.md) describes this snapshot. The local server's
security policy is in [LOCAL_SECURITY.md](docs/LOCAL_SECURITY.md).
