# DrawPlotia 0.1.0

<a href="https://drawplotia.gptchatly.com/">Free DrawPlotia app</a>

DrawPlotia (formerly OpenBRender) is an open-source scientific figure editor
adapted from OpenBioFigure. Create, reopen, edit and export figures without
accounts, subscriptions, uploads or a watermark. This dated snapshot includes the
browser application's source, locked dependencies, tests, licensed artwork, and a
ready-to-run production build.

<p align="center">
  <img src="./OpenBRender_intro.gif" alt="Scientific figure editor demonstration" width="800" />
</p>

## Run

Install Node.js 24.11 or newer, extract this entire directory, and double-click
**DrawPlotia.cmd** on Windows (the older **OpenBRender.cmd** still works), or run
`npm start` from this directory. Open **http://127.0.0.1:4173** in Chrome or Edge
and keep the server running. Running the supplied build needs no dependency
installation or internet access.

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
