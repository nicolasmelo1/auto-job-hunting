# auto-job-hunting

Automated job hunting that discovers matching roles from your target companies, filters them against your CV and location, tailors a 1-page PDF resume for each job, and prepares your applications — **nothing is ever submitted without your approval**.

All personal files live in your `dataDir` (default `~/.career`, outside git), so your resume and history never leak. Works for any profession, country, and language on Windows, macOS, and Linux.

---

## 1. Install & setup (1 command)

**macOS / Linux:**
```sh
curl -fsSL https://raw.githubusercontent.com/nicolasmelo1/auto-job-hunting/main/install.sh | sh
```

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/nicolasmelo1/auto-job-hunting/main/install.ps1 | iex
```

The installer runs `pnpm setup`, which:
- Copies your CV (PDF or Markdown/text, any language) into `<dataDir>/master-resume/`.
- Writes the `career` profile into `~/.amy/config.yaml` with the full Amy plugin stack (`file-queue`, `file-store`, optional `telegram`, `workflow`, `camofox`, your chosen agent, `agent-relay`, `notify-fanout`, `serial-engine`).
- Installs the required Amy plugins into `~/.amy/plugins` matching your Amy CLI version.
- Validates the profile with `amy --workflow career doctor`.

---

## 2. Supported discovery sources & requirements

| Source | What it reads | Requirements |
| :--- | :--- | :--- |
| `ats-public-api` | Greenhouse, Lever, Ashby, Workable boards — and custom career pages that embed/link to them | Free, no API key |
| `camofox` | Custom career pages without a public ATS | Local Camofox server on `127.0.0.1:9377` |
| `firecrawl` | Custom career pages via Firecrawl | `FIRECRAWL_API_KEY` in `~/.amy/.env` |

Sites that cannot be read are logged with the exact reason instead of failing silently.

---

## 3. Run & control AI usage

Add target company URLs during setup (or anytime in `<dataDir>/career-bank.yaml`) and run:

```sh
amy --workflow career run
```

- **Automatic discovery & cheap pre-filtering:** When `applications` is empty, Amy builds `<dataDir>/market-profile.md` from your CV (regenerating automatically whenever your CV changes), collects jobs round-robin across companies, deduplicates by canonical URL and content hash, applies a non-AI keyword & location pre-filter (never silently dropping ambiguous locations), records selection/rejection reasons in `<dataDir>/market_research.csv`, and selects up to `maxJobsPerRun` (default `5`) jobs per run.
- **Discover-only mode:** Set `discoverOnly: true` under `workflows.career.settings` in `~/.amy/config.yaml` to discover and list jobs in `market_research.csv` without generating resumes.
- **Disable automatic discovery:** Set `autoDiscover: false` under `workflows.career.settings` in `~/.amy/config.yaml` to skip automatic discovery and only process IDs listed in `applications`.
- **`ATS_API_KEY` (optional):** If set in `.env` or your environment, ATS scoring uses the HTTP model directly; if omitted, Amy falls back to your configured AI agent harness.
- **Telegram (optional):** If enabled during setup, enable **Topics / Threaded Mode** for your bot in `@BotFather`, open a private chat with the bot, and send `/start` before running `amy --workflow career doctor`.

---

## 4. Check progress & record manual submission

```sh
amy --workflow career status
```

Once you review `<dataDir>/applications/<job>/resume.pdf` and submit it manually on the company's site:
```sh
pnpm career:submitted <job>
```
