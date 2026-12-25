# auto-job-hunting

Automação para encontrar vagas, adaptar seu currículo em PDF para cada vaga e preparar candidaturas — **nada é enviado sem a sua aprovação**.

Seus dados pessoais ficam salvos em `~/.career` (fora do código), então você não corre o risco de vazar seu currículo ou histórico.

---

## 1. Instalar (1 comando)

**Mac / Linux:**
```sh
curl -fsSL https://raw.githubusercontent.com/nicolasmelo1/auto-job-hunting/main/install.sh | sh
```

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/nicolasmelo1/auto-job-hunting/main/install.ps1 | iex
```

O instalador baixa tudo o que precisa e faz algumas perguntas rápidas (sua cidade, qual IA você usa e se quer receber avisos no Telegram).

---

## 2. Colocar seu currículo base

Abra o arquivo abaixo e cole seu currículo em texto simples (Markdown):

```text
~/.career/master-resume/base-resume-current.md
```

É só isso que você precisa para começar. Conforme você aplica para vagas, o sistema faz perguntas pontuais e monta seu banco de evidências (`evidence_bank.csv`) automaticamente.

---

## 3. Como encontrar e ver vagas

1. **Descobrir títulos parecidos com o seu perfil:** rode a skill [`market-mapping`](skills/market-mapping/SKILL.md) no seu agente (ex: descobre se seu perfil também serve para *Product Engineer* ou *AI Engineer*).
2. **Escolher empresas-alvo:** adicione os sites de carreira que você quer acompanhar em `~/.career/career-bank.yaml`.
3. **Buscar vagas:** rode a skill [`job-discovery`](skills/job-discovery/SKILL.md).
4. **Ver as vagas encontradas:** abra `~/.career/market_research.csv`. Cada vaga tem um código (ex: `MR-001`).

---

## 4. Como ele gera os currículos

Coloque os códigos das vagas que você quer preparar em `~/.amy/config.yaml` (em `applications: [MR-001]`) e rode:

```sh
amy --workflow career run
```

O sistema faz tudo sozinho em etapas:
1. Confere se a vaga ainda está aberta e se aceita sua localização.
2. Avalia seu currículo base contra os requisitos da vaga.
3. Adapta o texto e gera um **PDF de 1 página** (sem precisar de LaTeX).
4. Se faltar algum detalhe importante, ele te pergunta (no Telegram ou em `candidate-answers.md`) e guarda sua resposta para as próximas vagas.

---

## 5. Revisar, aprovar e enviar

Para ver o andamento a qualquer momento:
```sh
amy --workflow career status
```

Quando uma vaga chegar em **`APPROVAL`**, abra a pasta dela em `~/.career/applications/<nome-da-vaga>/` e revise o `resume.pdf`.
- **Gostou?** Aprove e envie o PDF manualmente no site da empresa.
- **Depois de enviar**, marque como enviada:
  ```sh
  pnpm career:submitted <nome-da-vaga>
  ```
