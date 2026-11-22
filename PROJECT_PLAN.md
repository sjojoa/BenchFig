# Project plan: open scientific figure studio (English-only)

Work through the issues top to bottom, one GitHub issue or PR each.

**Status 2026-11-22:**
- Done: plan items #1–#9, and every GitHub issue so far ([#7](https://github.com/sjojoa/BenchFig/issues/7)–[#15](https://github.com/sjojoa/BenchFig/issues/15), see Milestone 6). No issues are open. CI is green on main (`6af3a99`).
- Partly done: plan item #10. The launcher and README are done; the v0.1.0 tag is not.
  - The audit blocker is gone: `npm audit` now finds 0 vulnerabilities at the root and in `app/`, so the tag can be made.
  - Still to do: someone in the lab makes a figure from the README alone.
- Waiting for review: 5 Dependabot PRs (#1–#5), all major-version bumps (lucide-react 1.x, TypeScript 7, react-i18next 18, Vite 8). Each needs its own test pass before merging.
- Plan item numbers (#1–#10 below) are this plan's own; GitHub issue numbers are written as links.
- Node is at `~/.local/node-v24.22.3-darwin-arm64/bin`. Put it on PATH or use nvm with `.nvmrc`. Security findings are in [SECURITY_REVIEW.md](SECURITY_REVIEW.md).

## Decision

**Fork DrawPlotia and build on what it already has.** That's React + Fabric + Vite + TypeScript, local-only, with a strict CSP. It ships:
- the canvas editor, connectors, and cell/membrane/DNA tools
- 2,968 licensed drawings, including 607 Bioicons + 1,352 Servier
- 15 plot types: area, bar, box, cleveland, dot-bar, dot-column, grouped-bar, grouped-dot-bar, heatmap, line, manhattan, range, scatter, stacked-bar, violin
- statistics with Holm/Bonferroni adjustment
- SVG/PNG/PDF export

The other repos are reference material. We copy ideas or code from them only when an issue below needs it, and install nothing from them.

---

## Milestone 0: Safe setup

- [x] **#1 Create the repo and pin the upstreams** `[setup]`
  - `git init`. Add DrawPlotia as the `upstream` remote, pinned at `ebc22fd`. Keep its `LICENSE` and `NOTICE`.
  - `THIRD_PARTY.md` lists each source with URL, commit and license:
    - DrawPlotia `ebc22fd`
    - polish-sci-figures `8750662`
    - pubfig `4eec116`
    - nature-figure-studio `d4fc98e`
    - Bioicons
  - *Done when:* the repo exists and every source is pinned.

- [x] **#2 Install Node 24 without touching CCP4** `[setup]`
  - Use nvm and add `.nvmrc`. The current PATH `node` is CCP4's v16.
  - *Done when:* `node -v` in the project prints v24.11 or newer.

- [x] **#3 Install safely and rebuild from source** `[security]`
  - `npm ci --ignore-scripts` (root and `app/`), then `npm audit`.
  - Delete the shipped `app/dist` and run `npm run build`, then `npm test`.
  - *Done when:* there are 0 audit findings, tests pass, and our own build runs at `http://127.0.0.1:4173`.

- [x] **#4 Minimal CI** `[security]` — runs on every push. The app audit step is advisory until the picomatch fix lands.
  - One GitHub Action running `npm ci --ignore-scripts`, `npm audit --audit-level=high`, `npm test` and `npm run build`. Add Dependabot for npm.
  - *Done when:* CI is green on main.

## Milestone 1: English-only, our name

- [x] **#5 Remove the other languages and the marketing site** `[i18n][cleanup]` — English-only; renamed BenchFig with logo B.
  - Delete the 8 non-English folders in `app/src/i18n/resources/` and reduce `locales.json` to `en`.
  - Remove the locale routes in `scripts/serve-local.mjs` and `app/vercel.json`.
  - Remove `app/seo`, `scripts/seo.mjs`, `scripts/i18n-pages.mjs`, the sitemap/robots files, and the gptchatly origins and `fr` text in `product.json`.
  - Set our app name and icon, and keep the upstream credit in NOTICE.
  - *Done when:* there's no language switcher, `/fr` returns 404, the build doesn't mention gptchatly.com, and tests pass.

## Milestone 2: Icons

- [x] **#6 Bioicons: make them importable on demand** `[library]`
  - **Finding (2026-11-18):** Bioicons is identical to the revision DrawPlotia bundled (`d29e766`). The 871 icons not in the library were excluded on purpose by DrawPlotia's screening.
  - **Sample of 10 excluded CC0/CC-BY icons:** all render correctly once cleaned, but they're large (160 KB–1.4 MB, against an 11 KB library median).
  - **Decision:** no library import. Instead, *Import local SVG* now runs the library cleanup (`sanitizeImportedSvg`) before the strict safety check.
    - Before: 9 of the 10 raw files were rejected.
    - After: all 10 import.
  - **Known limit:** roughly 8 of these heavy drawings fill one figure's vector budget ("Expanded artwork exceeds the project vector budget").

## Milestone 3: Plots

- [x] **#7 Volcano plots: check, then add if missing** `[plots]`
  - **Check:** look for a volcano plot type in `app/src/domain/plots/spec.ts` and try one in the app with a DESeq2-style CSV (gene, log2FC, p-value).
    - Pre-check on 2026-11-17: no `volcano` plot type exists. The only "volcano" match is a geology drawing in the artwork library. `manhattan` and `scatter` exist.
  - **If missing, add it the cheap way:** add a `volcano` spec entry that reuses the existing scatter and manhattan rendering in `scene.ts`:
    - x = log2FC, y = −log10(p) computed from the p or adjusted-p column
    - dashed threshold lines for |log2FC| and p, both user-adjustable
    - up, down and not-significant colors
    - optional labels for the top N genes
  - The input contract follows polish-sci-figures' volcano template, and the defaults follow pubfig's `volcano` example.
  - **Tests:** the −log10 transform and the threshold classification (including p = 0 and missing values), plus one example project in `examples/`.
  - *Done when:* a DESeq2 results CSV produces an editable, data-linked volcano plot with correct up and down counts.
  - **Files to touch** (follow how `manhattan` does it):
    - `app/src/domain/plots/spec.ts`: add to `PLOT_TYPES`, the zod union and default options
    - `app/src/domain/analysis/observations.ts`: role mapping, the p → −log10 transform, exclusions
    - `app/src/domain/plots/scene.ts`: points, threshold lines, up/down/ns colors, labels
    - `app/src/domain/plots/mapping.ts`: `supportsColumnGroups`
    - `app/src/features/plots/PlotEditor.tsx`: options UI
    - `app/src/i18n/messages.ts`: type label
    - `tests/data-helpers.mjs` and `tests/plots.test.mjs`
  - **Workaround until then:** add a −log10(p) column to the CSV and use the `scatter` type. You get no threshold lines or up/down colors.

- [x] **#8 Journal presets** `[styles]` — Nature and Cell column sizes in New figure, and a "Check against" journal choice in Export. Science left out: its own guides disagree and its site blocks automated reading.
  - Presets for Nature, Science and Cell (column widths, fonts, line weights, DPI) in the existing Styles tab and publication check. Values come from pubfig's themes and nature-figure-studio's `figure-standards.md`.
  - *Done when:* choosing a preset sizes the canvas and the export check flags violations.

## Milestone 4: Claude assistance

- [x] **#9 Our `figure-studio` Claude Code skill** `[ai]` — `.claude/skills/figure-studio/SKILL.md` and `scripts/figure.mjs` (search / build / validate). Example: `examples/figure-recipe.json`.
  - Lives in `.claude/skills/figure-studio/` and is written in English from scratch. It:
    - reads a CSV and suggests a plot and test
    - writes or edits `.obf.json` projects
    - places library icons by name
    - applies a journal preset
  - It validates output with DrawPlotia's existing zod project schema through a small script. No new schema.
  - *Done when:* "3-panel figure from data.csv with a pathway schematic" produces a project that opens cleanly.

## Milestone 5: Hand-off to the lab

- [~] **#10 Launcher, guide and first release** `[release][docs]` — `start.command` and the README are done. Not yet tagged.
  - A `start.command` that checks Node and opens the browser.
  - A README covering backups (IndexedDB data is per-browser, so save `.obf.json` files) and credit and license rules for publishing.
  - Tag v0.1.0 with audit clean.
  - *Done when:* a new lab member can start the app, make a figure and export it from the README alone.

## Milestone 6: Features after the first plan

Filed as GitHub issues after the plan above was written, and all done:

- [x] Membrane brush with point editing, and a redesigned Assets panel (`e6bea93`).
- [x] More path brushes: DNA, actin, microtubule, cell layer, beaded and dashed lines ([#8](https://github.com/sjojoa/BenchFig/issues/8)).
- [x] Statistics: chi-square and Fisher's exact tests ([#9](https://github.com/sjojoa/BenchFig/issues/9)).
- [x] Data transforms inside plots: log, percent of control, z-score ([#10](https://github.com/sjojoa/BenchFig/issues/10)).
- [x] Plot options: 100% stacked bars, group order, well-plate heatmap ([#11](https://github.com/sjojoa/BenchFig/issues/11)).
- [x] Curve fitting: dose-response (4PL), EC50/IC50, standard curves ([#12](https://github.com/sjojoa/BenchFig/issues/12)).
- [x] Protocol and timeline templates ([#13](https://github.com/sjojoa/BenchFig/issues/13)).
- [x] Canvas extras: copy as PNG, callouts and zoom insets, image crop ([#14](https://github.com/sjojoa/BenchFig/issues/14)).
- [x] Ideas ported from JustFig: editable membrane points on a smooth curve, part colours for library drawings, and an agarose gel drawn from band sizes (`0d0fdde`).
- [x] Cmd/Ctrl+A selects every object on the canvas ([#15](https://github.com/sjojoa/BenchFig/issues/15)).
- [x] Protein structures from the PDB or a local file, drawn as vector shapes in ChimeraX's style, with part colours and residue highlights; they scale only as a whole ([#7](https://github.com/sjojoa/BenchFig/issues/7)). Cmd+V also pastes WebP, GIF, AVIF, BMP and TIFF images and oversized screenshots (`6af3a99`).
  - **Known limits:** no soft shadows or ambient occlusion. Files without helix and strand records draw as loops only. DNA and RNA are drawn as a backbone tube. Very large assemblies need some chains hidden. Figures with a structure always show "Review licensing", because the app's own drawings count as unreviewed, like an imported SVG.

---

## Not doing until someone asks
- **Other new plot types** (raincloud, survival, forest, UpSet…): port each one natively like #7 when a figure needs it.
- **pubfig Python renderer:** a second runtime, a local endpoint and an SVG `<use>` workaround, with output that isn't linked to the data. For one-offs, run pubfig in a notebook and import the SVG.
- **Image tools from polish-sci-figures** (calibrated scale bars, duplicate-image check): DrawPlotia already has a scale-bar tool, and zoom insets came with [#14](https://github.com/sjojoa/BenchFig/issues/14). Port the others on request.
- **Lab SVG library feature:** use DrawPlotia's existing SVG import and "Your Library" first.
- **More BioRender-style starter templates:** protocol and timeline templates came with [#13](https://github.com/sjojoa/BenchFig/issues/13). Make others as ordinary `.obf.json` files once real figures exist, so no code is needed.
- **CI check for Chinese text, pip-audit, adapting the polish-sci-figures skills:** only if we later port code or add Python.
- **Never:** Figma bridge, auto-updaters, the OpenAI panel, Electron, CDN scripts, Origin automation.
