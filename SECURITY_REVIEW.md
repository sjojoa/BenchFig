# Pre-install security review

Date: 2026-11-17. Scope: a static review of four repositories cloned at the commits below. No code was installed, built or run. Only `npm audit --package-lock-only` was used, which reads the lockfile and installs nothing.

| Repo | Commit reviewed | License | Verdict |
|---|---|---|---|
| GPTchatly/DrawPlotia | `ebc22fd` (2026-11-14) | Apache-2.0 code; per-item artwork licenses | **Safe to use as the base**, with the safeguards below |
| zhoy0409-debug/polish-sci-figures | `8750662` (2026-11-08) | MIT | **Port selectively**; don't install the desktop app |
| Galaxy-Dawn/pubfig | `4eec116` (2026-04-23) | MIT | **Safe as a Python library**; don't run its Figma bridge |
| chenyuanfan0307/nature-figure-studio | `d4fc98e` (2026-07-13) | MIT | **Reference only**; don't install it |
| Bioicons (duerrsimon/bioicons) | `main` (pushed 2026-11-14) | Per-icon (CC0 / CC-BY / CC-BY-SA / MIT…) | Fine to import; filter by license |

## What was checked in every repo
- Committed binaries (`.exe`, `.dll`, `.so`, `.wasm`, `.jar`, `.pyc`, archives) and executable-bit files: **none found** in any repo.
- npm `preinstall`/`postinstall`/`prepare` hooks in the repos' own manifests: **none**.
- Lockfile sources outside registry.npmjs.org: only DrawPlotia's local `vendor/` folders.
- Network endpoints, dynamic code (`eval`, `new Function`), subprocess calls, local server bind addresses.
- Skill files (SKILL.md) checked for prompt-injection or exfiltration patterns (curl/wget, "ignore previous", API keys, `~/.ssh`, uploads): **none found**. The skills still need a human read before installing, because they run with Claude's tools.

## DrawPlotia
**Good:**
- The local server (`scripts/serve-local.mjs`) binds to `127.0.0.1` only. It rejects foreign `Host` headers (which blocks DNS rebinding), allows GET/HEAD only, and guards against path traversal.
- A strict CSP is applied (`default-src 'none'; connect-src 'self'`…). The page can't make outside network calls.
- Library artwork is fetched only from the same origin, checked against a SHA-256 hash and sanitized with DOMPurify.
- Imported SVGs with scripts, external resources, `use`, filters or animation are rejected.
- Vendored DOMPurify 3.4.18 is **byte-identical** to the npm release.
- Vendored Fabric 7.4.0 is identical to `dist/index.min.mjs` at the pinned upstream commit `ce64f45`, except for one added trailing newline. Its `UPSTREAM.json` blob hash doesn't match because of that newline, which is harmless.
- `npm audit`: **0 vulnerabilities** in both lockfiles. The only packages with install scripts are `esbuild` and `fsevents`, both standard.
- Its own docs already say to use `npm ci --ignore-scripts`.

**Watch:**
- `app/dist/` ships a 161 MB **prebuilt bundle**. Minified code can't be meaningfully audited. **Rebuild it from source and don't run the shipped build.**
- It registers a service worker in production. Same origin only, but remember to clear it when you change ports or builds.
- It needs **Node ≥ 24.11**. The `node` on your PATH is v16.20 from CCP4 (`/Applications/ccp4-9/bin/node`). Install Node 24 through nvm or Homebrew, and don't replace CCP4's copy.

## polish-sci-figures
**Good:**
- Local servers bind to `127.0.0.1` and use a random session token.
- The Pyodide runtime download is pinned by SHA-256.
- Literature search (Europe PMC) runs only when you ask for it.

**Watch:**
- The desktop edition is a self-updater (`desktop/windows_updater.py`). It polls `api.github.com/repos/zhoy0409-debug/...` and installs releases from that account. **Don't install the Setup .exe or portable build.** Port code into our app instead.
- 328 MB, ~400 scripts, plus Android, iOS and Windows build tooling. Most of it is irrelevant to us.
- `studio.js` is 857 KB of hand-written JS with ~13,000 Chinese characters of UI text. It isn't modular and is hard to review in full.
- GitHub workflow `studio-feedback-routing.yml` only matters if we fork their CI. Don't copy `.github/`.

## pubfig
**Good:**
- A plain matplotlib/numpy/scipy/statsmodels/scikit-learn library with no network use in the core.

**Watch:**
- The Figma bridge (`pubfig figma bridge`) serves `127.0.0.1:47329` with **`Access-Control-Allow-Origin: *`**. While it runs, any website open in your browser could read and post to it. **Don't use the Figma bridge.** We don't need it.
- Install it from the reviewed commit into an isolated venv, not `pip install pubfig` into a global environment.

## nature-figure-studio
- `index.html` loads `xlsx` and `jspdf` from cdn.jsdelivr.net **without Subresource Integrity**. The xlsx 0.18.5 package on npm also has known unpatched advisories.
- The Electron app sends your figure summary and sampled data rows to the OpenAI API. It forwards any link to `shell.openExternal` without an allowlist.
- `npm audit`: **high-severity** advisories in electron ≤42.11.15, @xmldom/xmldom, js-yaml, fast-uri and brace-expansion.
- Origin automation needs Windows plus OriginPro, so it's irrelevant on macOS.
- `install-agent-skill.sh` runs `rm -rf` on `~/.claude/skills/nature-figure-master` and then copies over it. Harmless, but don't run it. We'll write our own skill.
- **Conclusion:** only its journal-style reference notes are worth reading. Install nothing from it.

## Safeguards to follow when installing
1. Pin every upstream to the commit SHAs above, and record them in `THIRD_PARTY.md`.
2. Run npm with `npm ci --ignore-scripts` only, never `npm install` and never `npm audit fix --force`. Re-run `npm audit` on every dependency bump.
3. Rebuild DrawPlotia's `app/dist` from source and delete the shipped build.
4. Create one Python venv for the project (`python -m venv .venv`), install pubfig from the pinned commit, and run `pip-audit` inside it.
5. Load no CDN scripts. Everything is served locally under DrawPlotia's CSP.
6. Read every SKILL.md before copying it into `~/.claude/skills`. Install skills at project scope (`.claude/skills/`) first.
7. Leave out these features: auto-updaters, the Figma bridge, the OpenAI panel, feedback routing and upstream CI workflows.
8. Keep all servers on `127.0.0.1`. Never use `0.0.0.0`.
