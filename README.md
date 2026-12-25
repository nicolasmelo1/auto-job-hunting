# auto-job-hunting

Automated, human-in-the-loop job hunting powered by [Amy](https://github.com/nicolasmelo1/amy) and `software-factory` (`sf`).

- **Code-only repository:** all personal data (base CV, `evidence-bank`, `career-bank`, `market_research.csv`, applications) lives outside git in `~/.career` so you never leak PII.
- **Provider-agnostic ATS:** uses Amy's Harness and plugins (works with Claude Code, Codex, Antigravity, Hermes, or any Amy-supported provider).
- **Fast onboarding:** start with just a base CV in Markdown; `evidence-bank` grows incrementally via per-job grooming.
- **Cross-platform:** works on **Windows, Linux, and macOS** with a built-in, zero-dependency Markdown-to-PDF renderer (no LaTeX required).

## Quick Install (Windows, Linux, macOS)

Prerequisites: Node.js 22+, `amy` (0.11+), and `sf` (0.4+).

**macOS / Linux:**
```sh
curl -fsSL https://raw.githubusercontent.com/nicolasmelo1/auto-job-hunting/main/install.sh | sh
```

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/nicolasmelo1/auto-job-hunting/main/install.ps1 | iex
```

Or clone manually:
```sh
git clone https://github.com/nicolasmelo1/auto-job-hunting
cd auto-job-hunting
pnpm install
pnpm setup
```

`pnpm setup` checks prerequisites, initializes `~/.career` outside git, configures `~/.amy/config.yaml` with `camofox-plugin` enabled by default, and lets you opt into optional plugins (Codex, Telegram) and at least 1 discovery source (`ats-public-api`, `camofox`, `ats-jobs-mcp`, `firecrawl`, `monid`, `jobspy`).

## Workflow

1. **Add your base CV:** edit `~/.career/master-resume/base-resume-current.md`.
2. **Map your market:** run the [`market-mapping`](skills/market-mapping/SKILL.md) skill to discover adjacent/equivalent job titles.
3. **Discover jobs:** add target companies to `~/.career/career-bank.yaml` and run the [`job-discovery`](skills/job-discovery/SKILL.md) skill (idempotent, content-hashed, polite crawling).
4. **Run Amy:**
   ```sh
   amy --workflow career doctor
   amy --workflow career run
   amy --workflow career status
   ```
5. **Render a PDF directly (cross-platform):**
   ```sh
   pnpm resume:pdf ~/.career/master-resume/base-resume-current.md resume.pdf
   ```
6. **Record a manual submission:**
   ```sh
   pnpm career:submitted <slug>
   ```
