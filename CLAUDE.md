# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install                          # install deps
npx playwright install chromium      # install browser (required once)
npm start                            # run download script (needs env vars)
npm run login                        # same as start with login subcommand
```

Run download manually with credentials:
```bash
NOMINA_USERNAME=xxx NOMINA_PASSWORD=yyy node src/presentation/cli/descargar.js
```

## Architecture

Two parallel tracks exist in this repo:

**1. Automation backend (`src/`)** — Node.js/Playwright script that logs into the PSP portal (`https://srvpsp.policia.gov.co:8443`) and downloads two payroll PDFs per run.

- `src/presentation/cli/descargar.js` — main entry point; does login + downloads 5 PDFs via `frm_rpt_nomina.aspx?v_p={1|2}`. Requires `NOMINA_USERNAME` and `NOMINA_PASSWORD` env vars — fails fast if missing.
- `src/shared/config/index.js` — single source of truth for `baseUrl`, `loginUrl`, selectors, timeout, headless flag.
- `src/infrastructure/browser/PlaywrightBrowser.js` — thin wrapper around Playwright chromium.
- `src/infrastructure/browser/PlaywrightSessionRepository.ts` — TypeScript domain-layer implementation (DDD skeleton, not used by the main script; `descargar.js` uses Playwright directly).

**2. GitHub Pages PWA (`docs/`)** — static password-protected page that lets users download the latest PDFs from a mobile browser.

- `index.html` — password gate: derives an AES key from the password (PBKDF2), checks it against the verifier in `manifest.json`, and decrypts files in the browser. The page never contains the password.
- `docs/downloads/` — encrypted PDFs (`.pdf.enc`) committed by CI. Never commit plaintext PDFs: the repo is public.
- `sw.js` + `docs/manifest.json` — service worker and manifest for PWA install.

## CI Workflow

`.github/workflows/descargar-nomina.yml` runs every Monday at 09:00 UTC (and on manual dispatch). It downloads the payslips missing from the last 4 months to `output/`, encrypts them with `src/presentation/cli/publicar.js` into `docs/downloads/`, then commits and pushes. Requires the `NOMINA_USERNAME`, `NOMINA_PASSWORD` and `NOMINA_HTML_PASSWORD` secrets. The runner is pinned to `ubuntu-24.04` because Playwright 1.59 does not support 26.04.

## Key Notes

- The `.ts` files in `src/` are a DDD refactor skeleton — they are not compiled or used in production. The active script is the plain JS `descargar.js`.
- PDF filenames follow `nomina{1|2}-{mes}-{año}.pdf` pattern, derived from the dropdown text on the portal.
- To change the web password, follow "Cambiar la contraseña de la web" in `README.md`.
