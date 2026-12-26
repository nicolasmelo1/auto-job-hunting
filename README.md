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

The installer sets everything up and asks a few quick questions — including the **path to your CV (PDF or text)**, which you can drag & drop into the terminal, and it copies it automatically into `~/.career/master-resume/`.

---

## 2. Find & view jobs

- Add target companies to `~/.career/career-bank.yaml`.
- Run [`market-mapping`](skills/market-mapping/SKILL.md) and [`job-discovery`](skills/job-discovery/SKILL.md) to find matching roles.
- Discovered jobs appear in `~/.career/market_research.csv`, each with an ID (e.g., `MR-001`).

---

## 3. Generate resumes & approve

Add the job IDs you want to prepare in `~/.amy/config.yaml` and run:

```sh
amy --workflow career run
```

It checks if the job is still open, tailors your resume, and renders a **1-page PDF** at `~/.career/applications/<job>/resume.pdf`.

Check progress anytime:
```sh
amy --workflow career status
```

Once you review the PDF and submit it manually on the company's site, mark it as submitted:
```sh
pnpm career:submitted <job>
```
