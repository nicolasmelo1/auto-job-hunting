---
sources:
  - { id: S1, kind: decision, by: nicolas, said: "Create a new public repository (https://github.com/nicolasmelo1/auto-job-hunting) for other people with a simple installation path on Windows, Linux, and macOS." }
  - { id: S2, kind: decision, by: nicolas, said: "Migrate packages/ats off Ollama Cloud lock-in by using Amy's Harness and plugins so any provider/subscription works, accepting 100% dependency on Amy so bugs flow upstream." }
  - { id: S3, kind: decision, by: nicolas, said: "Keep software-factory (sf) as a required dependency installed as part of setup." }
  - { id: S4, kind: decision, by: nicolas, said: "Keep camofox-plugin bundled/hard-coded; make plugin-codex and plugin-telegram optional." }
  - { id: S5, kind: decision, by: nicolas, said: "Make setup an Amy workflow (like Amy's own installer) that guides users step-by-step with concrete examples (e.g., Telegram setup) and works smoothly with Claude Code, Antigravity, Codex, and Hermes." }
  - { id: S6, kind: decision, by: nicolas, said: "Avoid manual forks; apply any required plugin customization via deterministic scripts/patches without AI." }
  - { id: S7, kind: decision, by: nicolas, said: "Fast onboarding requires only a base CV. Do not pre-fill evidence-bank from scratch; grow it incrementally via per-job grooming without asking trivial/obvious questions (e.g., salary acceptance) or polluting evidence-bank with them." }
  - { id: S8, kind: decision, by: nicolas, said: "Include a market-mapping step/skill before applying that inspects the base CV and discovers equivalent/adjacent job titles with strong fit (e.g., Software Engineer -> Product Engineer, AI Engineer)." }
  - { id: S9, kind: decision, by: nicolas, said: "Automate job discovery as a skill (ready for Amy crons) with a user-maintained career-bank (target company career pages) and optional discovery connectors (ATS public APIs, ats-jobs-mcp, Firecrawl MCP, Monid.ai, Camofox, JobSpy, public feeds, search MCPs) — none mandatory individually, requiring at least 1 configured." }
  - { id: S10, kind: decision, by: nicolas, said: "Store all candidate personal data outside the repository (e.g., ~/.career by default) so the repo holds only executable code and beginners cannot accidentally leak PII via git." }
  - { id: S11, kind: decision, by: nicolas, said: "Make discovery idempotent via content hashing and polite crawling (respecting site rate limits)." }
  - { id: S12, kind: decision, by: nicolas, said: "Keep PDF generation simple in V1: plain Markdown-to-PDF without LaTeX or fancy styling, leaving custom templates for later." }
  - { id: O1, kind: code, ref: "packages/ats/src/model.ts", said: "ATS is already decoupled behind Model.complete(request); only http-model.ts is coupled to Ollama Cloud. Migrating to Amy Harness only requires an AmyHarnessModel adapter." }
  - { id: O2, kind: code, ref: "packages/project/src/steps.ts", said: "PDF reading already uses cross-platform unpdf, but PDF generation is currently unbundled (delegated to an agent prompt), which will break across Windows/Linux/macOS without a bundled simple Markdown-to-PDF command." }
  - { id: O3, kind: code, ref: "packages/project/src/index.ts", said: "Workflow currently mixes code checkout (scope.config.repository) with career-search/ data; separating into repository + dataDir (default ~/.career) cleanly isolates PII." }
  - { id: O4, kind: observation, ref: "forks/plugin-codex/README.md", said: "Environment runs amy 0.11.0 and sf 0.4.4. plugin-codex fork was only for @amykit/plugin-codex@0.9.0 (Codex 0.172.0 version check + Node types). plugin-telegram fork fixed private-topic inline confirmation callbacks and same-second text+button ordering; verify against @amykit 0.11.0 before keeping any patch." }
  - { id: O5, kind: code, ref: "packages/project/src/questions.ts", said: "Question validation currently checks format and size only; needs explicit rules to block trivial/obvious questions (e.g., salary acceptance) and keep them out of evidence-bank." }

touches:
  - ".allowed-root-files"
  - ".env.example"
  - ".githooks/pre-commit"
  - ".github/workflows/software-factory.yml"
  - ".gitignore"
  - ".node-version"
  - ".software-factory/catalog.lock.json"
  - ".software-factory/locks/dependencies.lock.json"
  - ".software-factory/locks/factory.lock.json"
  - ".software-factory/policy.yaml"
  - ".software-factory/ratchet.yaml"
  - "LICENSE"
  - "README.md"
  - "docs/ats-implementation-prompt.txt"
  - "docs/rules.md"
  - "docs/typescript-workspace-gate.md"
  - "knip.json"
  - "package.json"
  - "packages/ats/README.md"
  - "packages/ats/eslint.config.ts"
  - "packages/ats/examples/evaluate.ts"
  - "packages/ats/examples/job-description.txt"
  - "packages/ats/examples/model-from-env.ts"
  - "packages/ats/examples/resume.txt"
  - "packages/ats/package.json"
  - "packages/ats/src/config.ts"
  - "packages/ats/src/criteria.ts"
  - "packages/ats/src/errors.ts"
  - "packages/ats/src/evaluations.ts"
  - "packages/ats/src/harness-model.ts"
  - "packages/ats/src/http-model.ts"
  - "packages/ats/src/index.ts"
  - "packages/ats/src/keywords.ts"
  - "packages/ats/src/model.ts"
  - "packages/ats/src/pdf.ts"
  - "packages/ats/src/priority.ts"
  - "packages/ats/src/prompts.ts"
  - "packages/ats/src/scoring.ts"
  - "packages/ats/src/structured.ts"
  - "packages/ats/src/text.ts"
  - "packages/ats/src/types.ts"
  - "packages/ats/test/ats.test.ts"
  - "packages/ats/test/contract.ts"
  - "packages/ats/test/extraction-live.ts"
  - "packages/ats/test/extraction.test.ts"
  - "packages/ats/test/fixtures/.gitattributes"
  - "packages/ats/test/fixtures/cases.ts"
  - "packages/ats/test/fixtures/priority-cases.ts"
  - "packages/ats/test/fixtures/resume.pdf"
  - "packages/ats/test/harness-model.test.ts"
  - "packages/ats/test/regression.test.ts"
  - "packages/ats/test/semantic-live.ts"
  - "packages/ats/tsconfig.json"
  - "packages/config/eslint.config.ts"
  - "packages/config/package.json"
  - "packages/config/tsconfig.json"
  - "packages/factory/eslint.config.ts"
  - "packages/factory/package.json"
  - "packages/factory/reject-mjs.test.ts"
  - "packages/factory/reject-mjs.ts"
  - "packages/factory/tsconfig.json"
  - "packages/factory/typescript-style.test.ts"
  - "packages/factory/workspace-evidence.ts"
  - "packages/project/README.md"
  - "packages/project/eslint.config.ts"
  - "packages/project/package.json"
  - "packages/project/src/applications.ts"
  - "packages/project/src/artifacts.ts"
  - "packages/project/src/ashby.ts"
  - "packages/project/src/ats.ts"
  - "packages/project/src/clarification.ts"
  - "packages/project/src/decide.ts"
  - "packages/project/src/discovery.ts"
  - "packages/project/src/index.ts"
  - "packages/project/src/lever.ts"
  - "packages/project/src/pdf.ts"
  - "packages/project/src/profile.ts"
  - "packages/project/src/questions.ts"
  - "packages/project/src/render-pdf.ts"
  - "packages/project/src/setup.ts"
  - "packages/project/src/steps.ts"
  - "packages/project/src/submit.ts"
  - "packages/project/test/ashby.test.ts"
  - "packages/project/test/discovery.test.ts"
  - "packages/project/test/pdf.test.ts"
  - "packages/project/test/questions.test.ts"
  - "packages/project/test/setup.test.ts"
  - "packages/project/test/workflow.test.ts"
  - "packages/project/tsconfig.json"
  - "packages/project/workflow.mmd"
  - "plans/migrate-to-auto-job-hunting.md"
  - "plans/next-steps.md"
  - "plugins/camofox-plugin/eslint.config.ts"
  - "plugins/camofox-plugin/package.json"
  - "plugins/camofox-plugin/src/browser.ts"
  - "plugins/camofox-plugin/src/index.ts"
  - "plugins/camofox-plugin/test/browser.e2e.test.ts"
  - "plugins/camofox-plugin/tsconfig.json"
  - "pnpm-lock.yaml"
  - "pnpm-workspace.yaml"
  - "skills/job-discovery/SKILL.md"
  - "skills/market-mapping/SKILL.md"
  - "install.sh"
  - "install.ps1"

criteria:
  - { id: A1, statement: "packages/ats runs evaluations through Amy's Harness/plugins without Ollama Cloud lock-in, preserving the existing evaluation contract and test suite.", proof: "assertion:ats.harness_model", sources: [S1, S2, O1] }
  - { id: A2, statement: "Cross-platform installation installs/validates Node, pnpm, amy, and sf on Windows, Linux, and macOS, with explicit version checks in doctor and pnpm factory:check passing on a clean clone.", proof: "assertion:project.setup", sources: [S1, S3] }
  - { id: A3, statement: "An Amy setup workflow guides the user step-by-step with examples (including Telegram), configures ~/.amy/config.yaml with camofox-plugin enabled by default and optional agent/channel plugins (Claude Code, Antigravity, Codex, Hermes, Telegram), and ends with amy --workflow career doctor passing.", proof: "test:packages/project/test/setup.test.ts", sources: [S1, S4, S5] }
  - { id: A4, statement: "Verify plugin-codex and plugin-telegram against @amykit 0.11.0; drop forks that are already upstream, and apply any remaining required fix (e.g., Telegram private-topic confirmation) via a deterministic patch/build script without manual fork maintenance or AI.", proof: "assertion:project.setup", sources: [S4, S6, O4] }
  - { id: A5, statement: "All candidate data (base CV, evidence-bank, career-bank, market_research.csv, applications) lives outside the repository in dataDir (default ~/.career via os.homedir()), with zero personal data committed in the repo.", proof: "test:packages/project/test/setup.test.ts", sources: [S1, S10, O3] }
  - { id: A6, statement: "Onboarding requires only a base CV in ~/.career; evidence-bank starts empty, grows only from candidate-confirmed facts during per-job grooming, and suppresses trivial/obvious questions (such as salary acceptance) from both prompts and evidence-bank.", proof: "assertion:project.workflow", sources: [S7, S10, O5] }
  - { id: A7, statement: "A market-mapping skill analyzes the base CV and outputs equivalent/adjacent role titles and search terms before job discovery begins.", proof: "deferred:skill prompt verified manually with Amy agent harness", sources: [S8] }
  - { id: A8, statement: "A cron-ready discovery skill reads ~/.career/career-bank and any configured optional connectors (requiring at least 1 active source), deduplicates via job content hash, respects polite crawl rate limits, and appends new matches to market_research.csv without overwriting existing statuses.", proof: "assertion:project.discovery", sources: [S9, S11] }
  - { id: A9, statement: "A bundled, cross-platform Markdown-to-PDF command (no LaTeX, simple V1 styling) renders one-page readable PDFs consistently on Windows, Linux, and macOS, verified with unpdf.", proof: "assertion:project.pdf_render", sources: [S1, S12, O2] }

cut:
  - { item: "Personal career-search history and PII", by: nicolas, reason: "Repo is code-only; personal data lives in ~/.career (S1, S10)." }
  - { item: "Ollama Cloud hardcoded client/defaults in ATS", by: nicolas, reason: "Replaced by Amy Harness/plugins (S2)." }
  - { item: "Upfront full evidence-bank onboarding", by: nicolas, reason: "Replaced by base-CV-only onboarding + incremental grooming (S7)." }
  - { item: "Trivial/obvious clarification questions (e.g., salary acceptance) in grooming/evidence-bank", by: nicolas, reason: "Noise that does not belong in reusable career evidence (S7)." }
  - { item: "Mandatory Firecrawl, Monid.ai, or ats-jobs-mcp", by: nicolas, reason: "All discovery connectors are optional; require at least 1 configured (S9)." }
  - { item: "Manual AI-maintained plugin forks", by: nicolas, reason: "Replaced by deterministic patch scripts or upstream Amy fixes (S6)." }
  - { item: "Native cron scheduler in v1", by: nicolas, reason: "Ship discovery as an idempotent skill ready to plug into Amy crons once available (S9)." }
  - { item: "LaTeX and fancy PDF styling/templates in v1", by: nicolas, reason: "Keep V1 simple with plain Markdown-to-PDF; custom templates can come later (S12)." }

crosses:
  - { mechanism: "packages/ats (Model interface) -> Amy Harness adapter", answer: works, proof: "test:packages/ats/test/harness-model.test.ts" }
  - { mechanism: "Amy setup workflow -> ~/.amy/config.yaml + ~/.career", answer: works, proof: "test:packages/project/test/setup.test.ts" }
  - { mechanism: "Simple Markdown-to-PDF on Windows, Linux, and macOS", answer: works, proof: "test:packages/project/test/pdf.test.ts" }
  - { mechanism: "@amykit/plugin-codex & @amykit/plugin-telegram 0.11.0 vs local forks", answer: n/a, why: "Manual forks dropped in favor of upstream @amykit 0.11.0 optional plugins configured via setup." }

guarantee:
  - { holds: "A new user with only a base CV, 1 Amy provider, and 1 discovery source can install, run setup, discover jobs, and prepare their first application without editing YAML or code.", not_against: "Sites with extreme anti-bot protection beyond Camofox/configured connectors." }
  - { holds: "Candidate personal data never lives inside the git repository by default.", not_against: "A user explicitly overriding the data directory to point inside a git repo." }
  - { holds: "Re-running discovery never duplicates jobs (content-hashed) and never overwrites human decisions or submission states.", not_against: "Manual edits corrupting market_research.csv." }
  - { holds: "No application is submitted without human approval (APPROVAL), and no unconfirmed fact is written to evidence-bank.", not_against: "Candidate approving inaccurate text." }

failures:
  - { step: setup, when: "Incompatible amy or sf version detected.", goes_to: "Fail early in doctor with exact OS-specific install/upgrade command." }
  - { step: setup, when: "Optional plugin (Telegram, Codex, etc.) is skipped.", goes_to: "Continue with local fallback (candidate-answers.md) and warn clearly." }
  - { step: discovery, when: "One configured connector fails or hits rate limits.", goes_to: "Back off politely, log the error, and continue with remaining configured sources." }

exit: "auto-job-hunting runs end-to-end on Windows, Linux, and macOS from a clean clone with code-only repo, ~/.career data isolation, Amy-harness ATS, deterministic plugin patches, interactive Amy setup workflow, market-mapping skill, and idempotent polite job discovery."
---

# Migration plan: `career-engineering` -> `auto-job-hunting`

Turn the personal `career-engineering` workspace into the reusable, cross-platform `nicolasmelo1/auto-job-hunting` repository.

## Core invariants
1. **Repo = code, `~/.career` = personal data** — zero PII inside git.
2. **Idempotent, polite discovery** — content-hash deduplication and respectful rate limits.
3. **Factual grooming without noise** — never invent facts, never pollute `evidence-bank` with trivial/obvious questions.
4. **True cross-platform** — Windows, Linux, and macOS with no POSIX-only shell assumptions.
5. **Explicit Amy & `sf` compatibility** — validated early by `doctor`.
6. **Graceful degradation** — works end-to-end with the minimum viable set (base CV + 1 Amy provider + 1 discovery source).
