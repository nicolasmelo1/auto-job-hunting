# Amy application workflow

The [workflow diagram](workflow.mmd) tracks an application from brief through human approval and submission. The brief checks for a previous submission using the research ID or official posting URL. The agent then checks whether the employer accepts applications and whether the candidate's location is eligible. Amy records the result in the application, application index, and market research. Closed, ineligible, and already submitted postings finish early. An inconclusive result stays in `BRIEF` for another check. While an application waits in `CLARIFYING`, `APPROVAL`, or `ESCALATED`, Amy periodically rechecks official Ashby and Lever posting APIs without invoking the agent; if the official API confirms the posting is closed, Amy appends the observation to `availability.md`, notifies the candidate, and moves the application to `CLOSED`.

For an open, eligible posting, Amy archives the job description, freezes the criteria, and saves their hashes in `frozen-inputs.json` and the workflow record. It also snapshots the base resume. The baseline evaluation and proof use the same criteria. If the job description, criteria, or base resume snapshot changes, restore the expected files before continuing.

Amy adapts and evaluates a first PDF using the evidence already available. It asks for clarification only when a missing fact could change a required criterion or is needed for a verified application question. If the profile mounts a `conversation` port, Amy posts the questions in the application's private topic. After confirmation, Amy updates existing evidence and adds new, reusable facts to the candidate profile. Facts specific to the application stay in its clarification record. Content hashes identify archived resume versions. Each application keeps its own base resume snapshot as the profile evolves.

The proof reviewer records proposed questions in `candidate-questions.json`. Amy checks the PDF digest, validates required criterion IDs against the current ATS report, and checks that form references use the posting URL or its application path. It rejects duplicate and oversized question lists and generates `candidate-questions.md` for delivery. The reviewer checks whether the cited form field exists and whether the available evidence already answers the question.

The ATS and factual review use the same one-page PDF. `proof.json` records the evaluated PDF's SHA-256. `proof-digests.json` identifies the approved proof artifacts. A PDF change invalidates the proof and returns the application to tailoring. After two automatic retries by default, Amy writes `escalation.md`, notifies the candidate when a channel is available, and waits in `ESCALATED`. Amy posts the current PDF, the matching proof review, and the ATS scores when available. Choose **Enviar como está** to move to `READY` for manual submission with that PDF. To close gaps, reply with the evidence in the thread, then select **Revisar com minhas respostas** or use `/decide`. Amy records the new evidence and starts a fresh tailoring and proof cycle.

## Run the workflow

Use Amy 0.12.0+, install dependencies with `pnpm install`, and run `pnpm setup` to generate the `career` profile in `~/.amy/config.yaml`. `ATS_API_KEY` is optional: when set, ATS scoring calls the HTTP model directly; when omitted, it falls back to the mounted AI agent harness. Give the Amy agent access to the official posting and the working directory.

When `applications` is empty, `discover()` automatically reads `<dataDir>/career-bank.yaml`, builds/refreshes `<dataDir>/market-profile.md` from your CV, filters jobs cheaply by profile keywords and location, records `status` and `reason` in `<dataDir>/market_research.csv`, and selects up to `maxJobsPerRun` (default `5`) new jobs round-robin across companies. Set `discoverOnly: true` to only discover and record jobs without generating resumes.

```yaml
workflows:
  career:
    workflow: /path/to/auto-job-hunting/packages/project/src/index.ts
    settings:
      repository: /path/to/auto-job-hunting
      dataDir: /path/to/.career
      candidateLocation: Your City, Country
      baseResume: master-resume/base-resume-current.md
      discoverySources: ["ats-public-api"]
      maxJobsPerRun: 5
      discoverOnly: false
      applications: []
      policy:
        maxRevisions: 2
```

When declaring `plugins` explicitly (as `pnpm setup` does), mount the full stack in order: `@amykit/plugin-file-queue`, `@amykit/plugin-file-store`, optional `@amykit/plugin-telegram`, the workflow path, `camofox-plugin`, the chosen agent plugin, `@amykit/plugin-agent-relay`, `@amykit/plugin-notify-fanout`, and `@amykit/plugin-serial-engine`. Run `amy --workflow career tick` to advance one step and `amy --workflow career status` to check the current stage.

## Camofox fallback

Add the absolute path to `plugins/camofox-plugin/src/index.ts` to the Amy profile's `plugins` list. Start the local Camofox installation with `CAMOFOX_BIND_HOST=127.0.0.1 node server.js` from `~/.camofox/camofox`.

When the initial `BRIEF` check cannot confirm availability or eligibility, the plugin reads the rendered posting and, on Ashby, the application form. Amy re-evaluates the result using that evidence. The browser session closes after the read.

## Human review

At `APPROVAL`, review the PDF, proof, and screening answers. To approve, copy `review.sha256` to `approval.sha256` in the application folder. To request changes, create `review-feedback.json` with the current review hash, target, and requested change.

```json
{
  "review": "current value of review.sha256",
  "target": "screening",
  "text": "Explain my contribution to the customer deployment."
}
```

Use `target: "resume"` to revise the resume and repeat the proof or `target: "screening"` to revise the answers using the existing proof. A new review produces a new approval token. Run `amy --workflow career look <slug>` and then `amy --workflow career tick` to check immediately. At `READY`, review the approved files before sending them manually.

## Record a manual submission

After submitting through the employer's form, run `pnpm career:submitted <slug>` from the repository root. For an earlier submission, pass its timestamp as the second argument, for example `2026-11-26T23:23:00-03:00`. The command saves the timestamp in `submitted-at.txt` and works while Amy is stopped. Amy also recognizes submission dates and stages in existing application READMEs.

On its next discovery pass, Amy checks saved applications for submission evidence, including applications that have left the queue or are no longer selected. It rechecks them and moves them to `SUBMITTED` without calling the agent, then continues with the remaining work.

## Reply through Telegram

To use the **Concluir respostas** confirmation button in private topics, install `@amykit/plugin-telegram` via `amy add @amykit/plugin-telegram` and mount it in the `career` profile. Set your numeric operator ID and enable topics.

```yaml
plugins:
  "@amykit/plugin-telegram":
    operator: "YOUR_NUMERIC_ID"
    topics: true
```

Set `TELEGRAM_BOT_TOKEN` in Amy's local environment and send `/start` in the private bot chat. Run `amy --workflow career doctor` to verify the connection.

Run `amy --workflow career start` to keep the profile polling Telegram while it waits for replies. In the application topic, send your answers and tap **Concluir respostas** or send `/decide`. Amy saves text replies in `candidate-answers.md`. You can also write directly to that file in the application folder.

After the tailored PDF passes proof, Amy attaches `resume.pdf` in the same Telegram conversation. The caption compares the baseline and tailored ATS scores for overall fit, required criteria, preferred criteria, and keyword coverage. A new proof can trigger a new delivery. Human approval and submission still follow the steps above.

## Tests

`pnpm --filter project test` mounts the workflow with Amy's serial engine and queue, a simulated agent, and in-memory ATS responses. The suite runs without external credentials and is part of `pnpm factory:check`.
