# ats

An ATS simulator: extract the qualifications a job description actually states, then judge a
resume against exactly those criteria. The package owns parsing, validation, deterministic
scoring and reporting. It never talks to a provider by itself: the caller injects a `Model`.

```ts
import { createATSEvaluator, createHttpModel } from "./src/index.ts";

const model = createHttpModel({
  modelId: "glm-5.3-flash",
  baseUrl: "https://ollama.com/v1",
  apiKey: process.env.ATS_API_KEY,
});
const evaluator = createATSEvaluator(model);

const criteria = await evaluator.extractCriteria(jobDescription);        // reuse across resumes
const report = await evaluator.evaluateResume({ resume, jobDescription, criteria });
```

The report carries `parsing`, per-criterion `criteria` (status, grounded evidence, explanation),
`scores` (weighted fit, full-match percentage, resume keyword coverage and uncertainty range),
`criterionDefinitions`, `keywordCoverage`, `keywordDiscoverability`, `unknownCriteriaCount`, `requiredCriteriaNotMet`,
`requiredCriteriaWithInsufficientEvidence` and `screeningRisks`.

## Reading the report

Weighted fit still gives required criteria weight 2 and preferred criteria weight 1.
Partial evidence earns half credit. `scores.fullMatchPercentage` counts only `met`
criteria, each with equal weight, and returns null when the report has no criteria.
The uncertainty range's upper bound credits unknown criteria fully. It is a scenario
bound. Required gaps and hard eligibility risks remain independent of the scores.

Flat `keywordCoverage` retains its original meaning. New frozen criteria may also
carry `keywordGroups` when the cited qualification contains a simple explicit list.
Each inner group contains alternatives. Separate groups represent jointly stated
terms. `keywordDiscoverability` reports matched and missing groups per criterion and
counts equivalent groups once in its aggregate. Aliases and repetition earn no extra
credit. Ambiguous and legacy criteria are omitted from that diagnostic, whose
percentage is null with no eligible groups.

Use missing terms to locate already supported evidence worth surfacing in the
résumé. Lexical matches alone do not demonstrate experience or affect weighted fit.
Evaluator 1.1.0 writes the additive fields. Existing reports remain readable,
and frozen criteria without groups retain the original behavior.

## The model contract

`Model` has an optional `modelId` and `complete(request)`. A request carries `operation`
(`extract_criteria` or `evaluate_criteria`), a trusted `system` instruction, untrusted `data`,
a JSON `schema` for the answer, and the low-variance `options` to use. Returning anything that
does not validate is an error (`INVALID_CRITERIA`, `INVALID_EVALUATION`), and a failing adapter is
`SEMANTIC_FAILURE` — never a negative assessment of the candidate.

## Concrete adapter

`createHttpModel(config)` speaks the OpenAI-compatible chat-completions API, so it works against
Ollama Cloud, OpenAI, vLLM or a local server without changing the core.

| field | meaning |
| --- | --- |
| `modelId` | model identifier sent to the provider; the evaluator reports the identifier the provider actually served once a response names one |
| `baseUrl` | endpoint root, e.g. `https://ollama.com/v1` |
| `apiKey` | optional bearer token |
| `timeoutMs` | per-attempt timeout, default 60000 |
| `maxAttempts` | transport attempts for 408/409/425/429/5xx and network errors, default 2 |

Structured output is requested with `response_format: json_schema`; because some providers accept
and then ignore that field, the schema is also stated in the prompt, and the answer is parsed
(fences allowed) and validated before it is trusted. There is no heuristic or mocked fallback: if
the model cannot produce valid structured data the call fails loudly.

## Runnable example

The example loads the repository root `.env`. `src/config.ts` reads these settings,
and shell variables take precedence over the file.

| variable | default |
| --- | --- |
| `ATS_MODEL_BASE_URL` | `https://ollama.com/v1` |
| `ATS_MODEL_ID` | `glm-5.3-flash` |
| `ATS_API_KEY` | required |
| `ATS_MODEL_TIMEOUT_MS` | `90000` |
| `ATS_MODEL_MAX_ATTEMPTS` | `2` |

From the repository root, create `.env` from `.env.example` and fill in `ATS_API_KEY`.
Then evaluate a PDF against a job description:

```bash
pnpm ats:evaluate packages/ats/examples/job-description.txt path/to/resume.pdf
```

A text resume and an optional `[{ "question": "...", "answer": "..." }]` answers file work too:

```bash
pnpm ats:evaluate packages/ats/examples/job-description.txt packages/ats/examples/resume.txt answers.json
```

The example prints parsing status, scores, each criterion with its evidence and page, resume
keyword coverage and screening risks. It exits non-zero when the resume could not be parsed.

## Tests

```bash
pnpm --filter ats test             # deterministic acceptance suite, no credentials
pnpm --filter ats test:regression  # section-context priority, evidence and keyword regressions
```

Live suites use the same root `.env` and HTTP adapter. To use a custom adapter,
set `ATS_MODEL_ADAPTER` to its absolute module path.

```bash
pnpm --filter ats test:live             # semantic fixtures: expected vs actual classification
pnpm --filter ats test:live:extraction  # section-aware priorities on real extractions
```

## Deliberate limits

- No OCR: an image-only PDF is reported as unreadable instead of guessed at.
- Keyword coverage is lexical and measured on the resume alone; application answers can carry
  evidence for a criterion, but they never inflate resume discoverability.
- Scores are a deterministic summary of judged criteria, not a hiring probability, and an
  `unknown` criterion is never treated as evidence of absence.
