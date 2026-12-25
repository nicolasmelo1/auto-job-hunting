# TypeScript workspace gate

## Acceptance criteria

- [x] The shared ESLint configuration passes on workspace and fork TypeScript sources and tests (proof: assertion:workspace.lint)
- [x] ESLint rejects out-of-order imports and missing function spacing in a deliberately invalid input (proof: assertion:workspace.style_rejects_regressions)
- [x] TypeScript passes in every workspace package with a typecheck script (proof: assertion:workspace.typecheck)

- [x] The ATS acceptance suite passes without live model calls (proof: assertion:ats.acceptance)
- [x] The ATS Amy Harness adapter delegates structured evaluation to Amy's agent port and parses JSON replies (proof: assertion:ats.harness_model)

- [x] The repository contains no tracked or unignored `.mjs` modules, and the check rejects an injected example (proof: assertion:workspace.no_mjs)

- [x] Amy handles CSV research IDs, stale queue entries, confirmation, ATS proof and review, and reconciles offline manual submissions after restart without live model calls (proof: assertion:project.workflow)
- [x] Cross-platform Markdown-to-PDF rendering produces a readable one-page PDF verified by unpdf without LaTeX (proof: assertion:project.pdf_render)
- [x] Job discovery enforces at least one optional connector and deduplicates idempotently via content hash (proof: assertion:project.discovery)
- [x] Setup initializes personal data outside git in `~/.career` and bundles `camofox-plugin` with optional plugins (proof: assertion:project.setup)
- [x] One-liner install scripts (`install.sh` and `install.ps1`) auto-install Node/pnpm/amy/sf, work without git, and use `.cmd` shims on Windows (proof: assertion:workspace.install_scripts)

**Exit condition:** All required checks pass and Software Factory validates the sealed
report against the current workspace files.

With the Node version in `.node-version`, run `pnpm install --frozen-lockfile` and
`pnpm factory:check` to generate and validate local evidence. CI generates its own
evidence for the checkout under test.
