---
name: market-mapping
description: Analyze the candidate's base CV before job discovery to map equivalent and adjacent job titles with strong fit (e.g., Software Engineer -> Product Engineer, AI Engineer).
---

# Market Mapping Skill

Run this skill **before** job discovery so search queries target roles where the candidate has high fit even when job titles differ from past titles.

## Inputs
- `~/.career/master-resume/base-resume-current.md` (or configured `dataDir`)

## Procedure
1. Read the candidate's base CV from `dataDir/master-resume/base-resume-current.md`.
2. Identify core competencies, seniority signals, domain strengths, and technical stack.
3. Map **primary titles** (exact matches to past roles) and **adjacent / equivalent titles** (e.g., *Software Engineer* → *Product Engineer*, *AI Engineer*, *Founding Engineer*, *Full-Stack Engineer*).
4. List recommended search keywords, seniority levels, and negative filters (roles to exclude).
5. Save the result to `dataDir/market-profile.md`.
6. Never invent skills or experience not present in the base CV.
