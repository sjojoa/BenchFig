---
name: figure-studio
description: Build or edit a BenchFig figure (.obf.json) from data files and library drawings - plots (bar, box, violin, scatter, volcano, heatmap, ...), statistics, pathway schematics, panel labels, journal sizes - then validate it so it opens in BenchFig. Use when someone in this repo asks to make, draft, lay out or check a scientific figure, turn a CSV into a figure, find a drawing in the library, or check a figure against Nature or Cell rules.
---

# BenchFig figure studio

You write a small **recipe** (JSON) and let `scripts/figure.mjs` turn it into a
BenchFig project with the app's own code. Never hand-write `.obf.json`: the CLI
fills in IDs, datasets, provenance and stored statistics, and validates the result.

Run everything from the repository root with Node 24+. If `node -v` prints v16 (CCP4),
prefix commands with `PATH="$HOME/.local/node-v24.22.3-darwin-arm64/bin:$PATH"`.

```bash
node scripts/figure.mjs search <words> [--limit 10]          # find library drawings (id, title, license)
node scripts/figure.mjs build <recipe.json> <out.obf.json>    # writes the project, then prints the check
node scripts/figure.mjs validate <file.obf.json> [--journal nature|cell|general]
```

A working example is `examples/figure-recipe.json` (schematic + volcano + box plot with a Welch test).

## Workflow

1. **Read the data first.** Look at the header and a few rows of every CSV/TSV. Note column
   names exactly, which are numeric, and what one row is (one gene? one animal? one replicate?).
2. **Choose plot and test with the user.** Propose the plot type and, if they want statistics,
   the test. Ask whether observations are independent or paired and what the experimental
   unit is when it is not obvious; do not guess a paired design. Do not invent data.
3. **Search drawings** for every schematic element you need (`search cell membrane`,
   `search receptor`, ...). Prefer CC0/Public-Domain or CC-BY; tell the user when a drawing
   is CC-BY-SA (share-alike obligations).
4. **Write the recipe** next to the data (paths are relative to the recipe file) and **build**.
   Fix any error the CLI prints; messages name the bad item, column or option.
5. **Read the printed check.** `findings` lists small text, low-resolution images and objects
   off the page. Fix them in the recipe and rebuild until the list is empty, using
   `--journal` when the user names a target journal.
6. **Hand over.** Tell the user the output path and to open it in BenchFig with
   **File → Open project…**, then finish styling there. Say what you did not check (the
   biology, label placement, colours).

## Recipe format

```json
{
  "title": "Figure 2",
  "size": "double-column",
  "items": [
    { "type": "text", "text": "a", "x": 14, "y": 16, "fontSize": 11, "bold": true },
    { "type": "element", "kind": "cell", "x": 118, "y": 250, "width": 200 },
    { "type": "art", "search": "receptor", "x": 118, "y": 118, "width": 70 },
    { "type": "plot", "plot": "box", "csv": "data.csv", "roles": { "x": "group", "y": "expression" },
      "analysis": { "test": "welch" }, "xLabel": "", "yLabel": "Relative expression",
      "x": 580, "y": 232, "width": 200, "height": 420, "appearance": { "fontSize": 9 } }
  ]
}
```

- **Coordinates:** `x`, `y` are the object's **centre** in page pixels (96 px per inch, so
  1 mm = 3.78 px and 1 pt = 1.33 px). The origin is the top-left of the page.
- **size:** a preset (`single-column` 89 mm, `one-and-half-column` 120 mm, `double-column`
  183 mm — Nature; `cell-single-column` 85 mm, `cell-one-and-half-column` 114 mm,
  `cell-full-width` 174 mm), `{ "widthMm": 183, "heightMm": 120 }` or `{ "width": px, "height": px }`.
  Default is 1200 × 800 px.
- **text:** `text`, `fontSize` (px), optional `bold`, `color`, `align` (left/center/right), `width`.
  Panel letters: Nature asks for 8 pt bold (≈ 11 px); other text 5–7 pt (≈ 7–9 px).
- **element:** native editable shapes. `kind` is one of `cell`, `membrane`, `dna`, `panel`,
  `scale-bar`, `activation`, `inhibition`, `dashed-interaction`, `well-plate`; optional `width` scales it.
- **art:** a library drawing by `id` (from `search`) or by `search` words (first match).
  `width` is the longest side in px (default 220). Prefer `id` once you have chosen one.
- **plot:** `plot` type, `csv`, `roles` mapping role → **column name** (lists for `values`),
  and optional `title`, `xLabel`, `yLabel`, `aggregate` (none/mean/median/sum/count),
  `error` (none/sd/sem/ci95/range/iqr), `layout`, `options`, `appearance`, `analysis`,
  `width`, `height` (default 520 × 380).

### Plot types and roles

| plot | roles | options |
|---|---|---|
| `bar`, `box`, `violin`, `dot-bar`, `dot-column` | `x` group, `y` value | box `{whisker: tukey|min-max}`, violin `{normalize: width|area, trim}` |
| `grouped-bar`, `stacked-bar`, `grouped-dot-bar`, `heatmap` | `x`, `series`, `y` | heatmap `{diverging}` |
| `line`, `area`, `scatter` | `x` numeric (or category for line), `y`, optional `series` | |
| `range` | `x`, `low`, `high` | `{midpoint}` |
| `cleveland` | `x` label, `values` [1–2 numeric columns] | |
| `manhattan` | `chromosome`, `position`, `p` | `{pMode: raw|log10, genomeLines}` |
| `volcano` | `x` log2 fold change, `p` (p or padj), optional `label` | `{pMode, fcThreshold: 1, pThreshold: 0.05, labelTop: 10}` |

Optional on any plot: `id` (subject ID for paired tests), `label`.

### Statistics (`analysis`)

`{ "test": "welch" }` is enough; defaults are Holm adjustment, α 0.05, star labels, all pairs.
Tests: `welch`, `student`, `mann-whitney` (two independent groups), `paired-t`, `wilcoxon`
(paired; map `roles.id` to the subject column), `anova` (+ `"postHoc": "tukey"`),
`kruskal-wallis` (+ `"postHoc": "dunn"`), `pairwise-welch`. Other fields:
`comparisons` (all/control/selected), `control`, `adjustment` (none/bonferroni/holm/bh),
`alpha`, `label` (stars/p/scientific), `hideNs`.

## Limits

- Library drawings are sized from their viewBox; BenchFig re-measures them on first save,
  so the final size can be slightly smaller than `width`.
- Volcano labels are not de-overlapped; keep `labelTop` small in narrow panels.
- Very large imported SVGs (hundreds of KB) use up a figure's vector budget quickly.
- The check is advisory. It does not review licensing; the user must still use the
  License tab and **Export figure with credits** before publishing.
