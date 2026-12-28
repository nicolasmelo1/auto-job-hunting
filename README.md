# auto-job-hunting

Automated job hunting that finds matching roles, tailors a 1-page PDF resume for each job, and prepares your applications — **nothing is ever submitted without your approval**.

All personal files live in `~/.career` (outside git), so your resume and history never leak.

---

## 1. Install (1 command)

**macOS / Linux:**
```sh
curl -fsSL https://raw.githubusercontent.com/nicolasmelo1/auto-job-hunting/main/install.sh | sh
```

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/nicolasmelo1/auto-job-hunting/main/install.ps1 | iex
```

The installer sets everything up, installs the required Amy plugins (including your chosen AI agent and optional Telegram plugin), validates the profile with `amy --workflow career doctor`, and copies your CV into `~/.career/master-resume/`.

---

## 2. Run & discover jobs automatically

Add target company URLs during setup (or anytime in `~/.career/career-bank.yaml`) and run:

```sh
amy --workflow career run
```

When `applications` is empty in `~/.amy/config.yaml`, Amy automatically discovers open roles from your public ATS boards (Greenhouse, Lever, Ashby) up to `maxJobsPerRun` (default `5`), records them in `~/.career/market_research.csv`, checks if each job is still open, tailors your resume, and renders a **1-page PDF** at `~/.career/applications/<job>/resume.pdf`.

You can also run [`market-mapping`](skills/market-mapping/SKILL.md) and [`job-discovery`](skills/job-discovery/SKILL.md) for deeper research, or pin specific IDs (e.g., `MR-001`) under `applications` in `~/.amy/config.yaml`.

---

## 3. Check progress & approve

Check progress anytime:
```sh
amy --workflow career status
```

Once you review the PDF and submit it manually on the company's site, mark it as submitted:
```sh
pnpm career:submitted <job>
```
