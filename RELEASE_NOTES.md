# DrawPlotia 0.1.0 — public snapshot 2026-11-14

This snapshot replaces the 2026-10-11 OpenBRender snapshot. The application is
now named DrawPlotia; the old `OpenBRender.cmd` launcher still works.

## New since 2026-10-11

- **Plots**: up to 1,000 groups and 100,000 points per plot. A legend that does
  not fit is hidden with a notice instead of stopping the plot, crowded category
  and heatmap labels are thinned, and large point sets are drawn as batched
  paths. SVG and PDF export of your own figure use much larger export-only
  limits; files from others are still checked against the import limits.
- **Saved figures**: the Figures tab shows thumbnails, searches by title and
  files figures in one level of folders. Figures can be duplicated, moved, or
  inserted into the open figure; Save selection to Library keeps reusable parts,
  and copy and paste work between figures.
- **Editing**: components (linked instances) and repeats; nested group editing
  with a searchable Layers tree; shared colour, text and line styles; smart
  guides, rulers, a key object for alignment, unit-aware numeric fields and a
  contextual action bar; one command list for menus, toolbar, Quick actions
  (Ctrl+K) and shortcuts; labelled undo steps.
- **Lines and shapes**: arrow, open-arrow, bar, circle and diamond line ends,
  dashes, caps and joins, rounded rectangles, and exact path-anchor and Bézier
  handle editing in the artwork editor.
- **Export**: an Export dialog with several files at once, PNG at 72–2400 dpi,
  SVG and PDF at physical size, per-panel output and an advisory publication
  check. Journal column sizes in millimetres.
- **Library**: 2,968 drawings from 12 sources (previously 2,665 from 3), with
  science and subcategory browsing and preview thumbnails. Licences now also
  include MIT and CC BY-SA 4.0 items; see NOTICE.
- **Languages**: English, French, Spanish, Portuguese, German, Italian, Finnish,
  Polish and Russian.
- **Reliability**: a rejected edit is restored in place; one browser tab saves a
  figure at a time; raster exports no longer fail with an open group or key
  object.
- **Dependencies**: DOMPurify 3.4.18, zod 4.6.7 and vite 7.3.8. `npm audit`
  reports no advisories for either lockfile.
- **Project format 6.** Formats 1–5 migrate when opened. Older releases cannot
  open files saved by this one; keep portable backups.

## Not included in this snapshot

The upstream desktop shell, upstream tests and tooling, the artwork acquisition
and screening tools, source audit records, internal planning documents and
hosting configuration notes are not part of this snapshot. Documents may mention
those tools; the shipped artwork, its manifest and its licence notices are
complete. `scripts/serve-local.mjs` reads its security headers from
`app/vercel.json`.

See [validation](docs/RELEASE_VALIDATION.md) and
[security review](docs/RELEASE_SECURITY.md).
