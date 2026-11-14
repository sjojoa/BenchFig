# Public snapshot security review — 2026-11-14

This snapshot received npm dependency audits of both lockfiles, a focused review
of the local server and the SVG sanitizer call, and a release-tree privacy and
credential scan. This record is not an independent security-service attestation.

## Dependency audit

`npm audit` reports no advisories for either pinned lockfile (root and `app/`).
This snapshot updates the packages flagged in the previous review:

| Package | Previous | Now | Advisories cleared |
| --- | --- | --- | --- |
| DOMPurify (vendored) | 3.4.14 | 3.4.18 | 5 ([GHSA-p98j-92pf-mc4p](https://github.com/advisories/GHSA-p98j-92pf-mc4p), [GHSA-mrv2-3pqr-j5jr](https://github.com/advisories/GHSA-mrv2-3pqr-j5jr), [GHSA-6688-9rhm-gjv2](https://github.com/advisories/GHSA-6688-9rhm-gjv2), [GHSA-cg2g-xh64-v4q7](https://github.com/advisories/GHSA-cg2g-xh64-v4q7), [GHSA-c6gr-qvv4-5v3f](https://github.com/advisories/GHSA-c6gr-qvv4-5v3f)) |
| zod | 4.5.4 | 4.6.7 | [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) |
| vite (development and build only) | 7.3.6 | 7.3.8 | 5 (launch-editor and dev-server middleware) |
| source-map-js (build only) | 1.2.1 | 1.2.2 | [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) |

**DOMPurify.** The vendored files in `vendor/dompurify/` are byte-identical to
the `dompurify-3.4.18` npm tarball, and `UPSTREAM.json` records their Git blob
IDs, which match the upstream `3.4.18` tag. The app's only call, in
`app/src/domain/assets/strictSvg.ts`, sanitizes a serialized SVG string to a
string with an element and attribute allowlist, `SAFE_FOR_XML`, and no hooks,
`IN_PLACE`, `SAFE_FOR_TEMPLATES`, DOM output or parser media type. Structural
validation runs before sanitizing and rechecks the result, and any removal
other than DOMPurify's own wrapper or comments rejects the file. Hostile and
benign SVG fixtures give the same results with 3.4.14 and 3.4.18.

**zod.** Project files are limited to 50 MiB before parsing, and hostile or
oversized project and data fixtures are still rejected with the current figure
kept.

## Local server

`scripts/serve-local.mjs` binds to `127.0.0.1`, accepts only the exact local Host
header, allows only GET and HEAD, rejects control characters, backslashes and
over-long paths, keeps resolved paths inside the build directory, and sends the
security headers from `app/vercel.json` (Content Security Policy without inline
scripts, nosniff, no referrer, frame denial, disabled camera, microphone and
geolocation). The editor browser suite checks the production CSP, static MIME
types, 404 handling and the absence of external document requests.

## Publication hygiene

The release tree was scanned for credentials, private keys, provider tokens,
environment files, personal home paths, local machine paths, personal email
addresses and image metadata. None was found. Email addresses in the tree are
upstream authors' copyright lines in third-party licences and notices (Fabric,
Apache POI, html-parse-stringify) and a reserved `example.org` test address.

Internal planning documents, hosting notes, artwork acquisition tooling, source
audit records, agent tooling and the upstream desktop shell are excluded. The
public update contains selected release files on top of the existing public
history; no private development history is imported.

See [the validation record](RELEASE_VALIDATION.md) for build digests, commands
and browser coverage. Review scope is the local browser application and its
loopback launcher; external infrastructure and native installers are excluded.
