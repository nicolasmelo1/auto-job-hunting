---
sources:
  - { id: S1, kind: decision, said: "Offer the same outcome tracking to candidates in any market, preserving local use and enabling a paid web service on an operator-owned server." }
  - { id: S2, kind: code, ref: "packages/project/src/submit.ts", said: "recordManualSubmission uses a resolved data directory and preserves the manual receipt." }
  - { id: S3, kind: code, ref: "packages/project/src/index.ts", said: "Discovery already reconciles manual submissions. Keep the workflow as the preparation and approval boundary." }
  - { id: S4, kind: decision, said: "Separate preparation, confirmed submission, invitation, attendance and final disposition. Keep unknowns visible and require human approval." }
  - { id: S5, kind: code, ref: "README.md", said: "Local data belongs outside the checkout and discovery supports multiple languages and professions." }
touches:
  - "package.json"
  - "packages/project/README.md"
  - "packages/project/src/submit.ts"
  - "packages/project/src/index.ts"
  - "packages/project/src/history.ts"
  - "packages/project/src/receipt.ts"
  - "packages/project/src/funnel.ts"
  - "packages/project/src/report.ts"
  - "packages/project/src/scope.ts"
  - "packages/project/src/operations.ts"
  - "packages/project/test/receipt.test.ts"
  - "packages/project/test/history.test.ts"
  - "packages/project/test/funnel.test.ts"
  - "packages/project/test/cohort.test.ts"
  - "packages/project/test/replay.test.ts"
  - "packages/project/test/isolation.test.ts"
  - "packages/project/test/adapters.test.ts"
criteria:
  - { id: A1, statement: "An explicit receipt freezes confirmed evidence once. A retry, concurrent replay and legacy timestamp preserve one submission without inferring a PDF.", proof: "deferred:test:packages/project/test/receipt.test.ts", sources: [S2, S3, S5] }
  - { id: A2, statement: "Distinct openings and attempts stay separate. Duplicate observations, shuffled delivery and explicit corrections converge on one reproducible history.", proof: "deferred:test:packages/project/test/history.test.ts", sources: [S1, S4] }
  - { id: A3, statement: "The same dated history yields disjoint current states and cumulative milestones. Silence, hold, cancellation and a closed vacancy never imply rejection.", proof: "deferred:test:packages/project/test/funnel.test.ts", sources: [S1, S4] }
  - { id: A4, statement: "The cohort fixture reproduces the exact counts, unknowns, channel split and score eligibility below without reading future outcomes.", proof: "deferred:test:packages/project/test/cohort.test.ts", sources: [S1, S4, S5] }
  - { id: A5, statement: "An interrupted write is recoverable. Reconciliation and reporting neither enqueue another application nor bypass approval or contact an employer.", proof: "deferred:test:packages/project/test/replay.test.ts", sources: [S2, S3, S4] }
  - { id: A6, statement: "Two candidates using identical job IDs, filenames and event IDs see only their own data through writes, list, export, replay and cached reports. Missing scope fails closed.", proof: "deferred:test:packages/project/test/isolation.test.ts", sources: [S1, S5] }
  - { id: A7, statement: "The local CLI and an in-memory authenticated adapter invoke the same operations. A non-English, non-technical fixture works without a billing account or repository writes.", proof: "deferred:test:packages/project/test/adapters.test.ts", sources: [S1, S2, S5] }
crosses:
  - { mechanism: "Manual receipt to Amy discovery", answer: works, proof: "deferred:test:packages/project/test/replay.test.ts" }
  - { mechanism: "History to cohort report", answer: works, proof: "deferred:test:packages/project/test/cohort.test.ts" }
  - { mechanism: "Authenticated scope to storage", answer: works, proof: "deferred:test:packages/project/test/isolation.test.ts" }
guarantee:
  - { holds: "A counted transition has dated, attributable evidence within its scope.", not_against: "Unobserved employer actions or a mistaken human attestation." }
  - { holds: "A report can be replayed with the original cutoff and rules.", not_against: "Causal claims about whether editing a resume produced an interview." }
failures:
  - { step: receipt, when: "Evidence conflicts with an existing receipt.", goes_to: "Keep the original and surface a conflict for explicit correction." }
  - { step: fold, when: "Identity, date or evidence is ambiguous.", goes_to: "Quarantine the observation with a reason. Leave confirmed totals unchanged." }
  - { step: access, when: "The actor has no authorized workspace.", goes_to: "Deny before any lookup. Never fall back to the operator home." }
cut:
  - "No automated submission, mailbox send, retroactive guessing of files or change to ATS weights."
  - "No deployed web UI, live charges, server provisioning or shared candidate corpus in this row."
exit: "Replay the synthetic cohort twice through the public operations, show the expected counts, falsify each boundary and keep existing submission and approval checks green."
---

# Each candidate owns their application history


## One implementation PR

Answer one question offline. For a given cutoff, which documented applications
led to an invitation, and what evidence supports each count? Start after manual
submission. Keep the existing Amy states, approval rules and receipt format.
Employer decisions belong to the history, outside the preparation state machine.

## Write once, replay by evidence

1. Key an attempt by owner, stable application ID and attempt ID. Store the
   posting ID, canonical URL and research aliases separately. Two openings at
   one employer are distinct. An actual reapplication requires an explicit new
   attempt. Never merge by employer, title or subject alone.
2. Keep `pnpm career:submitted <slug> [timestamp]` compatible. Offer an explicit
   evidence input. Freeze UTC submission time, source and channel, strategy,
   job description digest, answers digest, attachment state (confirmed digest,
   none or unknown), baseline and tailored assessments, evaluator and rubric
   versions, eligibility and optional preparation minutes. Hash confirmed bytes
   with SHA-256. Link the assessed PDF separately. A nearby file or approval
   alone cannot attest which file was sent. Preserve missing values as null.
3. Store immutable versioned events with attempt ID, event ID, source reference,
   occurrence and recording instants, kind and optional superseded event ID.
   Deduplicate retries by scoped source and event identity. A different payload
   for the same key is a conflict. Resolve overlapping evidence for the same
   milestone once. Reject correction cycles and cross-attempt references.
4. Serialize writes per attempt. Commit the receipt fact atomically before
   projecting the legacy marker. Recovery repairs a missing marker from that
   fact. A historical marker alone imports as unknown evidence. Never replace
   its timestamp. An unreadable record raises a visible diagnostic.
5. Record invitations, attendance, technical evaluations, offers and hires
   independently. Preserve rejection stage, vacancy closure, hold, talent pool,
   candidate withdrawal and explicit reopening. An invitation proves no
   attendance. A positive assessment proves no offer. A later rejection keeps
   prior milestones. Resolve conflicts explicitly, then order by occurrence,
   recording time and stable ID. Do not infer earlier stages from later ones.

## Read contract and executable example

Expose a read-only `pnpm career:funnel` command with explicit from, until,
as-of, timezone, minimum age and JSON output. Use a half-open local submission
window and UTC instants. Include only facts both known and effective by the
cutoff. Report run parameters, schema version, exclusions and evidence per row.
Distinguish application time from outcome time. Group by source, strategy and
age. Keep undated processes, referrals and inbound conversations visible in a
separate breakdown without silently inflating direct conversion.

Seed eight direct attempts old enough for the selected window, one per row.

| Attempt | Evidence by cutoff | Current state | Invited |
| --- | --- | --- | --- |
| A | Receipt only | Awaiting | No |
| B | Declined before contact | Rejected | No |
| C | Explicit hold | Hold | No |
| D | Vacancy filled | Closed | No |
| E | Invitation received twice | Invited | Yes |
| F | Invitation, conversation, rejection | Rejected | Yes |
| G | Invitation, technical assessment, pool | Pool | Yes |
| H | Invitation, offer, candidate declines | Withdrawn | Yes |

Expect 8 submissions, 4 distinct invitations (50%), 1 documented conversation,
1 technical assessment, 1 offer, 0 hires and 2 rejections, only 1 before
contact. State counts sum to 8. Add a ninth recent direct receipt, a referral
with a conversation, an undated interview and a prepared-only draft. With no
age filter expect 4/9 direct, with the age filter expect 4/8. Report the two
other processes apart and exclude the draft. An empty denominator returns null.
A later correction to B cannot rewrite the earlier as-of report.

For A through H, give E and F comparable, confirmed assessment pairs, G an
unmatched PDF, H a changed rubric, A no attachment and the rest unknown.
Exactly two enter paired score comparisons. Report each exclusion. Missing
minutes invalidate a complete effort ratio. Use explicit candidate-defined
qualification and confirmed attendance for qualified interviews per hour.
Never label unclassified invitations qualified.

## Delivery discipline

Record the failing A1–A7 tests against the untouched implementation first.
Resolve deferred proofs to runnable tests as each behavior lands. Implement
receipts, replay, reporting and adapters in that order. Run the package tests,
`pnpm typecheck` and `pnpm factory:check`. Verify existing approval tests.
Falsify by removing deduplication, counting an invitation as attendance,
reading a future correction, trusting the latest local PDF and interrupting
between receipt and marker. Each mutation must fail its corresponding test.
Restore, rerun and attach counts to the implementation PR. Use synthetic data.

## Candidate boundary

Keep the existing local dataDir and CLI. Derive a scoped store from the local
profile or from a server-verified actor and workspace membership. The hosted
adapter must never accept a filesystem root, owner or authority from request
data. Expose recordSubmission, proposeObservation, confirmObservation and
getFunnel through one validated contract. Use a fake authenticated adapter
in this PR. The browser will consume the same projections and error codes.

Carry the scope through artifacts, events, queries, caches, background jobs,
notifications and exports. Recheck access on execution after membership changes.
No personal data in repository fixtures, telemetry or other users' reports.
Use two synthetic candidates in different timezones and languages, including
a non-engineering profession. A revoked session cannot read or change either
history. Falsify by removing the owner key and falling back to the local
home directory. Both mutations must fail. No shared benchmark by default.

## Hosted product sequence

Each following row needs its own plan, failing tests and implementation PR.
Local use remains available without a hosted account throughout.

1. **Server on operator infrastructure.** Bind the contract to authenticated
   sessions, a durable scoped database, private artifact storage and isolated
   workers. Separate secrets, browser sessions and model credentials. Prove
   cross-account denial, revocation, worker retry, migration, backup restore,
   account export and deletion before accepting real candidate data.
2. **Web UI.** Onboard a candidate with locale, timezone, profession, targets
   and CV. Show application history, evidence review, pending actions, funnel
   denominators and missing data. Test two concurrent accounts, manual approval,
   keyboard navigation and local versus hosted report parity. No business
   rules in the renderer.
3. **Paid access.** Keep entitlements separate from outcomes. Choose provider,
   unit, currency, prices and limits with the operator before live billing.
   Use a sandbox to prove signed event handling, duplicate and out-of-order
   notifications, atomic usage reservations, retries, failed jobs, cancellation
   and quota exhaustion. Charge each billable operation at most once. Preserve
   history export on downgrade. Never charge for replay or duplicate delivery.
4. **Learning per candidate.** Add consent-based read-only inbox proposals,
   frozen score backtests and candidate-defined fit categories and experiments.
   Require comparable data and explicit opt-in before ranking changes. Show
   insufficient evidence for sparse cohorts. Do not pool private histories.
