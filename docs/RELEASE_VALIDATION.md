# Public snapshot validation — 2026-11-14

The snapshot was exported as a clean tree, its two locked dependency sets were
installed with `npm ci --ignore-scripts`, and the production build in `app/dist/`
was built from that tree. Browser checks ran against that build on a loopback
port in isolated headless Chromium contexts (Node.js 24.11.1, Playwright 1.63.0,
Chromium 153.0.8010.12). Tests did not change an existing user's browser
documents.

## Results

- Domain tests (`npm test`): **655 passed, 0 failed**.
- Domain TypeScript check (`npm run typecheck:domain`): passed.
- Browser TypeScript check and production build (`npm run build`): passed.
- Translation check (`npm run i18n:check`): passed (9 languages).
- Browser checks: **94 passed, 0 failed**.
- Five of the six browser reports record page errors and external requests;
  all of those lists are empty. The publication report records results only.

| Browser suite | Command | Passed |
| --- | --- | ---: |
| Editor | `npm run test:browser` | 26 |
| Smart defaults | `node tests/smart-plots-browser.mjs` | 15 |
| Plot workflow | `node tests/plot-workflow-browser.mjs` | 14 |
| Data plots | `npm run test:data-plots-browser` | 25 |
| Column plots | `node tests/column-plots-browser.mjs` | 7 |
| Publication output | `npm run test:publication-browser` | 7 |

The smart-defaults suite includes a 104-row register of unique company IDs that
applies its default grouped bar and exports SVG, and 1,000-group bar and box
plots that apply and export SVG beyond the imported-SVG limits.

## Build integrity

- Files: 5,033
- index.html SHA-256: `20de01dfff9a88cbfe54ddb4500c83c0203944fab61ec541b7829d71a82cd200`
- Sorted file-manifest SHA-256: `305c8e6c74286dab2091c46ae2074a2aaf0aa659e3209b991b138e1e0c0975ab`
- A second clean build of the same tree was byte-for-byte identical.

The manifest digest is SHA-256 of compact JSON containing sorted objects with
`path` and `sha256` keys for every file under `app/dist/`. The five browser
reports that carry a build digest matched the index above.

The vendored Apache POI files keep their upstream bytes, including the mixed
line endings of `presetShapeDefinitions.xml`; `.gitattributes` stores them
unchanged, and the shape-geometry test checks their SHA-256 and Git blob IDs.

## Reproduce

From the repository root:

```sh
npm ci --ignore-scripts
npm --prefix app ci --ignore-scripts
npm test
npm run typecheck:domain
npm run i18n:check
npm run build
npm start
```

With the app running, install the matching Playwright Chromium binary if needed
and run the browser suites listed above:

```sh
npm --prefix app exec -- playwright install chromium
npm run test:browser
```

Test reports and downloaded exports are generated under ignored `reports/`.
Use `OPENRENDER_PORT` consistently for the server and browser tests when choosing
another port. Validation covers the local Chromium application; Firefox, WebKit,
native installers and external infrastructure were not tested for this snapshot.
