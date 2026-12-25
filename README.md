# auto-job-hunting

Automação que encontra vagas, adapta seu currículo em PDF para cada vaga e prepara candidaturas — **nada é enviado sem a sua aprovação**.

Seus arquivos pessoais ficam salvos em `~/.career` (fora do código), então seu currículo nunca vaza.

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

O instalador configura tudo e faz algumas perguntas rápidas (sua cidade, qual IA você usa e se quer receber avisos no Telegram).

---

## 2. Colocar seu currículo

Coloque seu currículo (pode ser **PDF** ou texto) dentro da pasta `~/.career/master-resume/`.

É só isso para começar. A cada vaga, se faltar algum detalhe, o sistema te pergunta e vai montando seu histórico automaticamente.

---

## 3. Ver vagas

- Adicione as empresas que você quer acompanhar em `~/.career/career-bank.yaml`.
- Rode a descoberta ([`market-mapping`](skills/market-mapping/SKILL.md) e [`job-discovery`](skills/job-discovery/SKILL.md)) para encontrar vagas compatíveis com o seu perfil.
- Todas as vagas encontradas aparecem em `~/.career/market_research.csv`, cada uma com um código (ex: `MR-001`).

---

## 4. Gerar currículos e aprovar

Escolha os códigos das vagas no seu perfil (`~/.amy/config.yaml`) e rode:

```sh
amy --workflow career run
```

Ele verifica se a vaga está aberta, adapta seu currículo e gera um **PDF de 1 página** em `~/.career/applications/<vaga>/resume.pdf`.

Para acompanhar o status:
```sh
amy --workflow career status
```

Quando você revisar, gostar do PDF e enviar no site da empresa, marque como enviada:
```sh
pnpm career:submitted <vaga>
```
