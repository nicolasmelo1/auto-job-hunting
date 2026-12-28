import {
  type ActionContext, type ConfigSchema, type Conversation, type Harness, type NotATry, type Notifier, type Queue, type QueueItem, type Store, type WorkflowActionScope, defineWorkflow, optional, port,
  unitOf,
} from "@amykit/core";
import { type ApplicationRecord, type Observation, before, decide, finalApplicationStates, policy, recheckStates, workflowSteps } from "./decide.ts";
import { type Clarification, buildApplicationSummary, confirmedAnswers, escalationReply, postQuestions, reviseResume, sendAsIs } from "./clarification.ts";
import { type PostingStatus, ashbyAvailability, ashbyPostingStatus, isAshbyPosting } from "./ashby.ts";
import { type Proof, digest, fileDigest, optionalFile, proofMatches, readFeedback, sealReview } from "./artifacts.ts";
import { alreadySubmitted, archiveProfileResumes, currentBase, seedCurrentBase, snapshotBaseline } from "./profile.ts";
import { appendFile, copyFile, readFile, rm, writeFile } from "node:fs/promises";
import { applicationSlug, prepareApplication, selectedApplications } from "./applications.ts";
import { ensureMarketProfile, prefilterJob } from "./market-profile.ts";
import { escalationQuestions, renderCandidateQuestions } from "./questions.ts";
import { evaluate, freeze, frozenInputs, proofComparison, resumeScoreCaption } from "./ats.ts";
import { extractText, getDocumentProxy } from "unpdf";
import { isAbsolute, join } from "node:path";
import { isLeverPosting, leverPosting, leverPostingStatus } from "./lever.ts";
import { renderStepPrompt, steps } from "./steps.ts";
import { discoverJobsReport } from "./discovery.ts";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";

const configSchema = {
  repository: { type: "string", description: "Caminho absoluto do checkout do código.", default: "" },
  dataDir: { type: "string", description: "Diretório externo com dados pessoais do candidato (padrão: ~/.career).", default: "" },
  applications: { type: "string[]", description: "IDs MR ou slugs das candidaturas a preparar.", default: [] },
  candidateLocation: { type: "string", description: "Localização do candidato (ex: São Paulo, Brazil).", default: "" },
  baseResume: { type: "string", description: "Currículo base Markdown ou PDF, relativo ao dataDir ou absoluto.", default: currentBase },
  discoverySources: { type: "string[]", description: "Fontes de descoberta de vagas.", default: ["ats-public-api"] },
  autoDiscover: { type: "boolean", description: "Quando false, desativa a descoberta automática de vagas.", default: true },
  maxJobsPerRun: { type: "number", description: "Máximo de vagas descobertas automaticamente por execução.", default: 5 },
  minDiscoveryIntervalMs: { type: "number", description: "Intervalo mínimo (ms) entre coletas automáticas de vagas.", default: 900_000 },
  discoverOnly: { type: "boolean", description: "Quando true, apenas descobre e registra vagas no CSV sem preparar currículos.", default: false },
  resumeTemplate: { type: "string", description: "Modelo visual do CV (classic, modern ou compact).", default: "classic" },
  resumeSections: { type: "string[]", description: "Ordem opcional das seções do CV (ex: [Summary, Experience, Skills, Education]).", default: [] },
  maxPages: { type: "number", description: "Número máximo de páginas do CV gerado (padrão: 1).", default: 1 },
  "policy.maxRevisions": { type: "number", description: "Máximo de revisões automáticas após a primeira prova.", default: policy.maxRevisions },
} satisfies ConfigSchema;

export function resolveDataDir(config: { dataDir?: string; repository?: string }): string {
  const configured = config.dataDir?.trim();
  if (configured) return configured;
  const repo = config.repository?.trim();
  if (repo) return join(repo, "career-search");
  return join(homedir(), ".career");
}

const needs = {
  agent: port<Harness>(),
  conversation: optional<Conversation & { uploads?: true }>(),
  careerBrowser: optional<{ availability(readme: string): Promise<string> }>(),
  notifier: optional<Notifier>(),
  queue: optional<Queue & { running?(): QueueItem[] }>(),
  store: optional<Store<ApplicationRecord>>(),
  careerClarification: port<{ postQuestions: typeof postQuestions }>(),
  careerAts: port<{ evaluate: typeof evaluate; freeze: typeof freeze }>(),
  careerArtifacts: port<{ invalidate: typeof invalidateReview; verify: typeof verifyApproval }>(),
  careerAvailability: port<{ recheck: typeof recheckOfficialAvailability }>(),
};
type Scope = WorkflowActionScope<typeof configSchema, typeof policy, typeof needs>;
type Work = ActionContext<ApplicationRecord, Observation>;
type Step = keyof typeof steps;
const availabilityRecheckMs = 60 * 60 * 1000;

export const plugin = defineWorkflow({
  name: "career-applications",
  configSchema,
  policy,
  needs,
  catalogue: {
    "check-availability": { port: "agent", method: "ask" },
    "recheck-availability": { port: "careerAvailability", method: "recheck" },
    "evaluate-baseline": { port: "careerAts", method: "evaluate" },
    "prove-resume": { port: "agent", method: "ask" },
    "deliver-resume": { port: "conversation", method: "post" },
    "post-candidate-questions": { port: "careerClarification", method: "postQuestions" },
    "run-step": { port: "agent", method: "ask" },
    "invalidate-review": { port: "careerArtifacts", method: "invalidate" },
    "verify-approval": { port: "careerArtifacts", method: "verify" },
  },
  extend(registry, { config }) {
    if (!Number.isSafeInteger(config.policy.maxRevisions) || config.policy.maxRevisions < 0) {
      throw new Error("policy.maxRevisions precisa ser um inteiro não negativo.");
    }
    registry.port("careerAts", { evaluate, freeze });
    registry.port("careerClarification", { postQuestions });
    registry.port("careerArtifacts", { invalidate: invalidateReview, verify: verifyApproval });
    registry.port("careerAvailability", { recheck: recheckOfficialAvailability });
  },
  record: () => ({}),
  steps: workflowSteps,
  decide,
  before,
  async discover({ config, ctx, ports: { queue, store } }) {
    const dataDir = resolveDataDir(config);
    let entries = config.applications;
    if (config.autoDiscover && entries.length === 0 && await optionalFile(join(dataDir, "career-bank.yaml"))) {
      const profile = await ensureMarketProfile(dataDir, config.candidateLocation, config.baseResume);
      const report = await discoverJobsReport(dataDir, {
        sources: config.discoverySources,
        limit: config.maxJobsPerRun,
        minIntervalMs: config.minDiscoveryIntervalMs,
        minDelayMs: 500,
        nowMs: ctx.now().getTime(),
        filterJob: (job) => prefilterJob(job, profile),
      });
      for (const warning of report.warnings) {
        console.warn(`[discovery] ${warning.company} (${warning.url}): ${warning.reason}`);
      }
      if (config.discoverOnly) return [];
      entries = report.ids;
    }
    const selected = await selectedApplications(dataDir, entries);
    for (const application of selected) await prepareApplication(dataDir, application);
    if (queue && store) await reconcileSubmissions(dataDir, store.all(), queue, ctx.now());
    return [...new Set(selected.map(({ slug }) => slug))];
  },
  async observe({ config, ctx, ports }, record): Promise<Observation> {
    const id = unitOf(record);
    const dataDir = resolveDataDir(config);
    if (!isAbsolute(dataDir) || !applicationSlug.test(id)) {
      throw new Error("Configure um diretório de dados absoluto e um slug válido para a candidatura.");
    }
    const directory = join(dataDir, "applications", id);
    const now = ctx.now().getTime();
    const selection = await applicationSelection(dataDir, config.applications, id, directory);
    if (selection) {
      return { directory, now, selection, candidateAnswered: false, chatAvailable: false, chatAnswers: "",
        proofValid: false, reviewValid: false, approved: false };
    }
    if (record.state === "CLARIFYING" && record.questionsSha256
      && await fileDigest(directory, "candidate-questions.md") !== record.questionsSha256) {
      throw new Error("As perguntas validadas foram alteradas. Restaure candidate-questions.md antes de continuar.");
    }
    const review = await observeReview(directory, record);
    return {
      directory,
      now,
      availabilityRecheckDue: await isAvailabilityRecheckDue(directory, record, now),
      ...await observeClarification(directory, record, ports.conversation),
      ...review,
      ...await observeEscalation(directory, record, ports.conversation),
      resumeDeliveryPending: Boolean(ports.conversation) && review.proofValid
        && record.deliveredReportSha256 !== record.proof?.reportSha256,
    };
  },
  actions: {
    async "post-candidate-questions"(scope, work) {
      const chat = scope.ports.conversation;
      if (!chat) throw new Error("Monte um port conversation para publicar perguntas.");
      work.outcomes.clarification = await scope.ports.careerClarification.postQuestions(
        chat, work.observation.directory, work.record.id, scope.ctx.now(),
      );
    },
    async "check-availability"(scope, work) {
      const directory = work.observation.directory;
      const { baseResume, candidateLocation } = scope.config;
      const readme = await optionalFile(join(directory, "README.md"));
      const posting = readme?.toString() ?? "";
      const [ashby, lever] = await Promise.all([ashbyAvailability(posting), leverPosting(posting)]);
      const officialEvidence = ashby || lever.evidence;
      const availabilityEvidence = `Localização do candidato: ${candidateLocation}.\n${officialEvidence}`;
      let result = await ask(scope, work, "availability", availabilityEvidence);
      if (result === "UNKNOWN" || result === "OPEN_ELIGIBILITY_UNKNOWN") {
        const browserEvidence = await scope.ports.careerBrowser?.availability(posting);
        if (browserEvidence) result = await ask(scope, work, "availability", `${availabilityEvidence}\n${browserEvidence}`);
      }
      if (result === undefined) return;
      if (result === "OPEN_ELIGIBLE") {
        if (!await ensureJobDescription(scope, work, lever.description)) return;
        work.outcomes.rubric = await scope.ports.careerAts.freeze(directory, resolveDataDir(scope.config), scope.ports.agent);
        work.outcomes.baseline = await snapshotBaseline(directory, resolveDataDir(scope.config), baseResume);
      }
      work.outcomes.result = result;
    },
    async "recheck-availability"(scope, work) {
      const { directory } = work.observation;
      const posting = (await optionalFile(join(directory, "README.md")))?.toString() ?? "";
      const status = await scope.ports.careerAvailability.recheck(posting);
      work.outcomes.availabilityCheckedAt = scope.ctx.now().getTime();
      if (status !== "closed") return;
      work.outcomes.postingClosed = true;
      await recordOfficialClosure(scope, work.record.id, directory);
    },
    async "evaluate-baseline"(scope, work) {
      const { directory } = work.observation;
      const { baseline, rubric } = work.record;
      if (!baseline) throw new Error("O brief não registrou um baseline.");
      const bytes = await readFile(join(directory, baseline.file));
      if (digest(bytes) !== baseline.sha256) throw new Error("O currículo base arquivado foi alterado.");
      const resume = baseline.file.endsWith(".pdf") ? { kind: "pdf" as const, bytes }
        : { kind: "text" as const, text: bytes.toString() };
      await scope.ports.careerAts.evaluate(directory, resume, "baseline.json", resolveDataDir(scope.config), rubric, scope.ports.agent);
      work.outcomes["evaluate-baseline"] = "OK";
    },
    async "prove-resume"(scope, work) {
      await prove(scope, work);
    },
    async "deliver-resume"(scope, work) {
      const { directory } = work.observation;
      const { id, proof } = work.record;
      const chat = scope.ports.conversation;
      if (chat && work.record.state === "ESCALATED") {
        work.outcomes.escalation = await deliverEscalation(chat, directory, id, scope.ctx.now());
        return;
      }
      if (!chat || !proof) return;
      const thread = await chat.open(id, `Candidatura · ${id}`);
      const caption = await resumeScoreCaption(directory, proof.reportSha256);
      if (!await proofMatches(directory, proof)) return;
      const pdfPath = join(directory, "resume.pdf");
      const safeCompany = id.split("-")[0] || "vaga";
      const dateStamp = scope.ctx.now().toISOString().slice(0, 10);
      const deliveryPath = join(directory, `CV_${safeCompany}_${dateStamp}.pdf`);
      await copyFile(pdfPath, deliveryPath).catch(() => {});
      const fileToDeliver = await optionalFile(deliveryPath) ? deliveryPath : pdfPath;
      if (chat.uploads) {
        await chat.post(thread, { text: caption, files: [fileToDeliver] });
      } else {
        await chat.post(thread, {
          text: `${caption}\n\nPDF pronto em: ${fileToDeliver}\nRevise o currículo e aprove para seguir.`,
        });
      }
      const summary = await buildApplicationSummary(directory);
      if (summary) {
        await chat.post(thread, {
          text: summary.text,
          ...(chat.uploads && summary.files.length > 0 ? { files: summary.files } : {}),
        });
      }
      work.outcomes.deliveredReportSha256 = proof.reportSha256;
    },
    async "run-step"(scope, work, effect) {
      const step = effect.step as Step;
      const directory = work.observation.directory;
      if (step === "clarify") await prepareClarification(scope, work);
      const result = await ask(scope, work, step, stepNotes(step, work.record));
      if (result === undefined) return;
      if (step === "clarify") {
        await archiveProfileResumes(resolveDataDir(scope.config));
        work.outcomes.result = result;
        return;
      }
      if (step === "review") {
        const review = await sealApplicationReview(directory, work.record);
        if (!review) {
          work.outcomes["run-step"] = await handleProofFailure(scope, work, "O artefato mudou após a prova.");
          return;
        }
        work.outcomes.review = review;
      }
      work.outcomes["run-step"] = result;
    },
    async "invalidate-review"(scope, work, effect) {
      const directory = work.observation.directory;
      await scope.ports.careerArtifacts.invalidate(directory);
      if (effect.automatic || work.observation.feedback?.target === "resume") {
        await rm(join(directory, "proof-digests.json"), { force: true });
      }
      if (!effect.exhausted) return;
      const message = `Limite de revisões atingido. ${String(effect.why)} Confira as evidências e o currículo antes de continuar.\n`;
      await writeFile(join(directory, "escalation.md"), message);
      if (scope.ports.conversation) return;
      await scope.announce(message.trim());
    },
    async "verify-approval"(scope, work) {
      const { directory } = work.observation;
      if (work.record.state === "ESCALATED") {
        const current = await escalationArtifacts(directory);
        if (!current || current.artifact !== work.record.escalation?.artifact) {
          throw new Error("O currículo mudou depois de ser apresentado ao candidato.");
        }
        return;
      }
      await scope.ports.careerArtifacts.verify(directory, work.record);
    },
  },
  remember(_scope, record: ApplicationRecord, outcomes, observation, moved, decision) {
    if (moved) {
      const automatic = (decision.kind === "advance" && decision.effects.some((effect) =>
        effect.type === "invalidate-review" && effect.automatic === true))
        || ((moved.from === "PROVE" || moved.from === "APPLICATION_REVIEW")
          && (moved.to === "TAILORING" || moved.to === "ESCALATED"));
      const next = rememberMove(record, moved.from, moved.to, observation.feedback, automatic);
      if (moved.from === "ESCALATED" && observation.escalationDecision?.kind === "revise") {
        return { ...next, revisions: 0, escalationAnswers: observation.escalationDecision.text };
      }
      return next;
    }
    return rememberOutcome(record, outcomes, observation.now);
  },
});

async function reconcileSubmissions(
  dataDir: string, records: readonly ApplicationRecord[],
  queue: Queue & { running?(): QueueItem[] }, now: Date,
): Promise<void> {
  for (const record of records) {
    const slug = unitOf(record);
    if (finalApplicationStates.includes(record.state) || !applicationSlug.test(slug)) continue;

    const directory = join(dataDir, "applications", slug);
    if (!await alreadySubmitted(dataDir, directory)) continue;
    if (queue.running?.().some(({ workId }) => workId === record.id)) continue;

    queue.promote(record.id, now);
    if (!queue.pending().some(({ workId }) => workId === record.id)) {
      queue.enqueue({ workId: record.id, reason: "Manual submission recorded" }, now);
    }
  }
}

async function applicationSelection(
  dataDir: string, applications: readonly string[], id: string, directory: string,
): Promise<Observation["selection"]> {
  if (await alreadySubmitted(dataDir, directory)) return "submitted";
  if (applications.length === 0) {
    const bank = await optionalFile(join(dataDir, "career-bank.yaml"));
    if (!bank) return "deselected";
    return;
  }
  const selected = await selectedApplications(dataDir, applications);
  if (!selected.some(({ slug }) => slug === id)) return "deselected";
}

async function observeClarification(
  directory: string, record: ApplicationRecord, chat: Conversation | undefined,
): Promise<Pick<Observation, "candidateAnswered" | "chatAvailable" | "chatAnswers">> {
  const clarifying = record.state === "CLARIFYING";
  const candidateAnswered = clarifying && Boolean(record.escalationAnswers
    || (await optionalFile(join(directory, "candidate-answers.md")))?.toString().trim());
  const chatAnswers = clarifying && !candidateAnswered && record.clarification && chat
    ? await confirmedAnswers(chat, record.clarification) : "";
  return { candidateAnswered, chatAnswers, chatAvailable: Boolean(chat) };
}

async function deliverEscalation(
  chat: Conversation & { uploads?: true }, directory: string, id: string, date: Date,
): Promise<ApplicationRecord["escalation"]> {
  const artifacts = await escalationArtifacts(directory);
  if (!artifacts) return;
  const thread = await chat.open(id, `Candidatura · ${id}`);
  const now = date.getTime();
  const ask = `escalated-${randomUUID()}`;
  const text = [
    "Limite de revisões atingido. Confira o PDF e a revisão da prova.",
    artifacts.summary,
    chat.uploads ? "" : `Arquivos da candidatura: ${directory}`,
    artifacts.score,
    `Escolha “${sendAsIs}” para liberar este PDF para envio manual. Se o botão não responder, escreva “${sendAsIs}” neste tópico. Para revisar, escreva suas respostas ou correções antes de tocar em “${reviseResume}”. Se já tocou no botão, envie /decide ao terminar.`,
  ].filter(Boolean).join("\n\n");
  await chat.post(thread, {
    text,
    ...(chat.uploads ? { files: artifacts.files.map((file) => join(directory, file)) } : {}),
    ...(chat.asks ? { ask: { id: ask, prompt: text, form: "choice", answers: [sendAsIs, reviseResume] } } : {}),
  });
  if (artifacts.questions) {
    await chat.post(thread, {
      text: `Perguntas para a próxima revisão\n\n${artifacts.questions}\n\nResponda neste tópico. Quando terminar, mande /decide para confirmar todas as respostas.`,
    });
  }
  return {
    thread: thread.id, since: new Date(Math.floor(now / 1000) * 1000 - 1).toISOString(),
    ask, artifact: artifacts.artifact,
  };
}

async function observeEscalation(
  directory: string, record: ApplicationRecord, chat?: Conversation,
): Promise<Pick<Observation, "escalationPending" | "escalationDecision">> {
  if (record.state !== "ESCALATED" || !chat) return {};
  const current = await escalationArtifacts(directory);
  if (!current) return {};
  const request = record.escalation;
  if (!request || request.artifact !== current.artifact) return { escalationPending: true };
  return { escalationDecision: await escalationReply(chat, request) };
}

async function sealApplicationReview(directory: string, record: ApplicationRecord) {
  await frozenInputs(directory, record.rubric);
  const proof = record.proof;
  if (!proof || !await proofMatches(directory, proof)) return;
  const answersSha256 = await reportForPdf(directory, "application-review.md", proof.pdfSha256);
  const review = sealReview(proof, answersSha256);
  await writeFile(join(directory, "review.sha256"), review.token + "\n");
  return review;
}

function rememberOutcome(record: ApplicationRecord, outcomes: Work["outcomes"], now: number): ApplicationRecord {
  if (outcomes.escalation) return { ...record, escalation: outcomes.escalation as ApplicationRecord["escalation"] };
  if (outcomes.clarification) return { ...record, clarification: outcomes.clarification as Clarification };
  if (typeof outcomes.deliveredReportSha256 === "string") {
    return { ...record, deliveredReportSha256: outcomes.deliveredReportSha256 };
  }
  if (typeof outcomes.availabilityCheckedAt === "number") {
    return rememberAvailabilityRecheck(record, outcomes.availabilityCheckedAt, outcomes.postingClosed === true);
  }
  if (typeof outcomes.result === "string" || outcomes.proof || outcomes.review || outcomes.rubric || outcomes.baseline) {
    return rememberStepResult(record, outcomes, now);
  }
  return record;
}

function rememberAvailabilityRecheck(
  record: ApplicationRecord, availabilityCheckedAt: number, postingClosed: boolean,
): ApplicationRecord {
  return { ...record, availabilityCheckedAt, postingClosed: postingClosed ? true : record.postingClosed };
}

function rememberStepResult(record: ApplicationRecord, outcomes: Work["outcomes"], now: number): ApplicationRecord {
  return {
    ...record,
    result: outcomes.result as string,
    checkedAt: now,
    briefChecks: record.state === "BRIEF" ? (record.briefChecks ?? 0) + 1 : record.briefChecks,
    availabilityCheckedAt: outcomes.result === "OPEN_ELIGIBLE" ? now : record.availabilityCheckedAt,
    rubric: outcomes.rubric as ApplicationRecord["rubric"] ?? record.rubric,
    baseline: outcomes.baseline as ApplicationRecord["baseline"] ?? record.baseline,
    proof: outcomes.proof as Proof ?? record.proof,
    questionsSha256: typeof outcomes.questionsSha256 === "string" ? outcomes.questionsSha256 : record.questionsSha256,
    review: outcomes.review as ApplicationRecord["review"] ?? record.review,
  };
}

async function isAvailabilityRecheckDue(directory: string, record: ApplicationRecord, now: number): Promise<boolean> {
  if (!recheckStates.includes(record.state) || record.postingClosed) return false;
  if (now - (record.availabilityCheckedAt ?? 0) < availabilityRecheckMs) return false;
  const posting = (await optionalFile(join(directory, "README.md")))?.toString() ?? "";
  return isAshbyPosting(posting) || isLeverPosting(posting);
}

async function recheckOfficialAvailability(readme: string): Promise<PostingStatus | undefined> {
  return await ashbyPostingStatus(readme) ?? await leverPostingStatus(readme);
}

async function recordOfficialClosure(scope: Scope, id: string, directory: string): Promise<void> {
  const date = scope.ctx.now().toISOString().slice(0, 10);
  const note = `\nReverificada em ${date} via API oficial. Resultado: \`CLOSED\`. A vaga não está mais ativa na fonte oficial.\n`;
  await appendFile(join(directory, "availability.md"), note);
  const message = `A vaga de ${id} foi encerrada na fonte oficial (API). A candidatura foi marcada como CLOSED.`;
  const chat = scope.ports.conversation;
  if (chat) {
    const thread = await chat.open(id, `Candidatura · ${id}`);
    await chat.post(thread, { text: message });
    return;
  }
  await scope.announce(message);
}

async function escalationArtifacts(directory: string) {
  const names = ["resume.pdf", "resume.md", "proof-review.md", "proof.json"] as const;
  const [pdf, resume, review, ats] = await Promise.all(names.map((name) => optionalFile(join(directory, name))));
  if (!pdf?.length) return;
  const pdfSha256 = digest(pdf);
  const report = review?.toString();
  const currentReview = report?.includes(pdfSha256) ? report : undefined;
  const currentAts = ats && (JSON.parse(ats.toString()) as { evaluatedResumeSha256?: string })
    .evaluatedResumeSha256 === pdfSha256 ? ats : undefined;
  const files = ["resume.pdf", ...(currentReview ? ["proof-review.md"] : [])];
  const score = currentAts ? await resumeScoreCaption(directory, digest(currentAts)) : undefined;
  const questions = currentReview ? escalationQuestions(currentReview) : "";
  const artifact = digest(JSON.stringify([sendAsIs, reviseResume, questions || 2, pdfSha256, resume && digest(resume), currentReview, currentAts && digest(currentAts)]));
  return { files, summary: escalationSummary(currentReview), score, questions, artifact };
}

function escalationSummary(review: string | undefined): string {
  if (!review) return "A prova não conseguiu vincular um relatório de revisão a este PDF.";
  return review.split(/\r?\n/).find((line) => /REVISE|^Motivo da revisão/.test(line))?.slice(0, 1100)
    ?? "Consulte o relatório anexado para ver as correções e lacunas.";
}

async function observeReview(directory: string, record: ApplicationRecord):
  Promise<Pick<Observation, "proofValid" | "reviewValid" | "approved" | "feedback">> {
  if (!["PROVE", "APPLICATION_REVIEW", "APPROVAL"].includes(record.state)) {
    return { proofValid: false, reviewValid: false, approved: false };
  }
  await frozenInputs(directory, record.rubric);
  const proofValid = await proofMatches(directory, record.proof);
  const reviewValid = proofValid && await reviewMatches(directory, record);
  const approval = record.state === "APPROVAL" && record.review;
  return {
    proofValid,
    reviewValid,
    approved: Boolean(approval) && reviewValid && await approvedToken(directory) === record.review?.token,
    feedback: approval ? await readFeedback(directory, approval.token) : undefined,
  };
}

function rememberMove(
  record: ApplicationRecord, from: string, to: string, feedback: Observation["feedback"], automatic: boolean,
): ApplicationRecord {
  const invalidProof = to === "TAILORING" || to === "ESCALATED";
  const leavingApproval = from === "APPROVAL";
  return {
    ...record,
    gaveUp: to === "SUBMITTED" ? undefined : record.gaveUp,
    ...clearPreviousEscalation(from),
    result: undefined,
    checkedAt: undefined,
    ...(invalidProof ? { proof: undefined, questionsSha256: undefined } : {}),
    review: invalidProof || (leavingApproval && to !== "READY") ? undefined : record.review,
    revisions: automatic ? (record.revisions ?? 0) + 1
      : feedback?.target === "resume" ? 0 : record.revisions,
    feedback: leavingApproval ? feedback : record.feedback,
  };
}

function clearPreviousEscalation(from: string): Partial<ApplicationRecord> {
  if (from === "ESCALATED") return { escalation: undefined };
  if (from === "CLARIFYING") return { escalationAnswers: undefined };
  return {};
}

async function pdfIssue(bytes: Buffer): Promise<string | undefined> {
  try {
    const document = await getDocumentProxy(new Uint8Array(bytes));
    try {
      if (document.numPages !== 1) return `O currículo tem ${document.numPages} páginas e precisa ser reduzido a uma.`;
      const { text } = await extractText(document, { mergePages: true });
      if (!/[\p{L}\p{N}]/u.test(text)) return "O PDF precisa conter texto legível e extraível.";
    } finally {
      await document.loadingTask.destroy();
    }
  } catch {
    return "O currículo precisa ser exportado como um PDF válido.";
  }
}

async function prove(scope: Scope, work: Work): Promise<void> {
  const { directory } = work.observation;
  await frozenInputs(directory, work.record.rubric);
  const pdf = await readFile(join(directory, "resume.pdf"));
  const resumeSha256 = await fileDigest(directory, "resume.md");
  if (!resumeSha256) throw new Error("resume.md está ausente.");
  const issue = await pdfIssue(pdf);
  if (issue) {
    await writeFile(join(directory, "proof-review.md"), `Motivo da revisão: ${issue}\n\nPDF SHA-256: ${digest(pdf)}\n`);
    work.outcomes["prove-resume"] = await handleProofFailure(scope, work, "A prova identificou correções.");
    return;
  }
  const pdfSha256 = digest(pdf);
  const reportSha256 = await scope.ports.careerAts.evaluate(
    directory, { kind: "pdf", bytes: pdf }, "proof.json", resolveDataDir(scope.config), work.record.rubric, scope.ports.agent,
  );
  if (await fileDigest(directory, "resume.pdf") !== pdfSha256
    || await fileDigest(directory, "resume.md") !== resumeSha256) {
    work.outcomes["prove-resume"] = await handleProofFailure(scope, work, "O artefato mudou após a prova.");
    return;
  }
  const comparison = await proofComparison(directory);
  const clarified = work.record.history?.some(({ from, to }) => from === "CLARIFYING" && to === "TAILORING");
  if (!clarified) await rm(join(directory, "candidate-questions.json"), { force: true });
  const result = await ask(scope, work, "proof", `PDF avaliado pelo ATS, SHA-256: ${pdfSha256}.\n${comparison}`,
    clarified ? ["PASS", "REVISE"] : undefined);
  if (result === undefined) return;
  await frozenInputs(directory, work.record.rubric);
  if (result !== "REVISE") {
    const factualSha256 = await reportForPdf(directory, "proof-review.md", pdfSha256);
    const proof = { pdfSha256, resumeSha256, reportSha256, factualSha256 };
    if (await proofMatches(directory, proof)) {
      if (result === "QUESTIONS") {
        const questions = await renderCandidateQuestions(directory, pdfSha256);
        await writeFile(join(directory, "candidate-questions.md"), questions);
        work.outcomes.proof = proof;
        work.outcomes.questionsSha256 = digest(questions);
        work.outcomes["prove-resume"] = result;
        return;
      }
      await writeFile(join(directory, "proof-digests.json"), JSON.stringify(proof, null, 2) + "\n");
      work.outcomes.proof = proof;
      work.outcomes["prove-resume"] = "PASS";
      return;
    }
  }
  work.outcomes["prove-resume"] = await handleProofFailure(scope, work, "A prova identificou correções.");
}

async function handleProofFailure(scope: Scope, work: Work, why: string): Promise<"REVISE" | "ESCALATE"> {
  const { directory } = work.observation;
  const exhausted = (work.record.revisions ?? 0) >= scope.policy.maxRevisions;
  await scope.ports.careerArtifacts.invalidate(directory);
  await rm(join(directory, "proof-digests.json"), { force: true });
  if (exhausted) {
    const message = `Limite de revisões atingido. ${why} Confira as evidências e o currículo antes de continuar.\n`;
    await writeFile(join(directory, "escalation.md"), message);
    if (!scope.ports.conversation) await scope.announce(message.trim());
  }
  return exhausted ? "ESCALATE" : "REVISE";
}

async function reportForPdf(directory: string, file: string, pdfSha256: string): Promise<string> {
  const bytes = await readFile(join(directory, file));
  if (!bytes.toString().includes(pdfSha256)) {
    throw new Error(`${file} precisa identificar o SHA-256 do PDF avaliado.`);
  }
  return digest(bytes);
}

async function prepareClarification(scope: Scope, work: Work): Promise<void> {
  const { directory, chatAnswers } = work.observation;
  if (work.record.escalationAnswers) {
    await writeFile(join(directory, "escalation-answers.md"), work.record.escalationAnswers + "\n");
  }
  if (chatAnswers) await writeFile(join(directory, "candidate-answers.md"), chatAnswers + "\n", { flag: "wx" });
  await seedCurrentBase(resolveDataDir(scope.config), scope.config.baseResume);
  await archiveProfileResumes(resolveDataDir(scope.config));
}

async function ensureJobDescription(scope: Scope, work: Work, officialDescription?: string): Promise<boolean> {
  const { directory } = work.observation;
  const description = await optionalFile(join(directory, "job-description.txt"));
  if (description?.toString().trim()) return true;
  if (await optionalFile(join(directory, "frozen-criteria.json"))) {
    throw new Error("Restaure job-description.txt com a descrição original usada nos critérios congelados.");
  }
  if (officialDescription) {
    await writeFile(join(directory, "job-description.txt"), officialDescription);
    return true;
  }
  if (await ask(scope, work, "archive-description") === undefined) return false;
  if (!(await readFile(join(directory, "job-description.txt"), "utf8")).trim()) {
    throw new Error("A descrição oficial da vaga está vazia em job-description.txt.");
  }
  return true;
}

function stepNotes(step: Step, record: ApplicationRecord): string {
  const feedback = record.feedback;
  const note = (step === "tailor" && feedback?.target === "resume") || (step === "review" && feedback?.target === "screening")
    ? `Solicitação do candidato para esta revisão: ${feedback.text}` : "";
  const proof = step === "review" ? `PDF aprovado na prova, SHA-256: ${record.proof?.pdfSha256}.` : "";
  const escalation = step === "clarify" && record.escalationAnswers
    ? "Nesta rodada, use escalation-answers.md como as novas respostas do candidato. candidate-answers.md, se existir, contém respostas anteriores."
    : "";
  return [note, proof, escalation].filter(Boolean).join("\n");
}

async function ask(scope: Scope, work: Work, step: Step, note = "", allowed?: readonly string[]): Promise<string | undefined> {
  const task = steps[step];
  const responses = allowed ?? task.response;
  const directory = work.observation.directory;
  const prompt = renderStepPrompt(step, resolveDataDir(scope.config));
  const sectionsFlag = scope.config.resumeSections.length > 0
    ? ` --sections ${JSON.stringify(scope.config.resumeSections.join(","))}`
    : "";
  const renderCmd = `pnpm resume:pdf resume.md resume.pdf --template ${scope.config.resumeTemplate}${sectionsFlag} --max-pages ${scope.config.maxPages}`;
  const pdfNote = step === "tailor" || step === "proof"
    ? `Configuração do PDF: template=${scope.config.resumeTemplate}, maxPages=${scope.config.maxPages}. Renderize com: ${renderCmd}`
    : "";
  const fullNote = [note, pdfNote].filter(Boolean).join("\n");
  const workCwd = scope.config.dataDir?.trim() ? resolveDataDir(scope.config) : scope.config.repository;
  const reply = await scope.ports.agent.ask(
    `Candidatura: ${directory}\n${prompt}\n${fullNote}\nMantenha os demais arquivos do checkout intactos.
Na última linha da resposta, escreva RESULT: seguido de um destes valores: ${responses.join(", ")}.`,
    workCwd,
    { workId: work.record.id, step },
  );
  if (reply.run.outcome === "rate-limited") {
    work.outcomes.agentRetry = { notATry: true, retryAfterMs: reply.run.retryAfterMs || 300_000 } satisfies NotATry;
    return;
  }
  if (/está aberto em outro programa|EBUSY|EPERM|EACCES/i.test(reply.text)) {
    const chat = scope.ports.conversation;
    if (chat) {
      const thread = await chat.open(work.record.id, `Candidatura · ${work.record.id}`);
      await chat.post(thread, {
        text: "⚠️ resume.pdf está aberto em outro programa (ex.: Adobe Acrobat). Feche o arquivo — vou tentar novamente em 1 minuto sem gastar uma revisão.",
      });
    }
    work.outcomes.agentRetry = { notATry: true, retryAfterMs: 60_000 } satisfies NotATry;
    return;
  }
  if (reply.run.outcome !== "completed") {
    throw new Error(`O agente não concluiu a etapa ${step}: ${reply.run.outcome}.`);
  }
  return validateStepResult(directory, step, responses, reply.text);
}

async function validateStepResult(directory: string, step: Step, responses: readonly string[], text: string): Promise<string> {
  const lastLine = text.trim().split(/\r?\n/).at(-1)?.replace(/[*`]/g, "").trim() ?? "";
  const status = lastLine.replace(/^RESULT:\s*/i, "");
  const result = responses.length === 1 ? responses[0] : responses.find((value) => value === status);
  if (!result) {
    throw new Error(`A etapa ${step} não retornou um dos resultados esperados: ${responses.join(", ")}.`);
  }
  const files = steps[step].files;
  const required = result === "QUESTIONS" ? [...files, "candidate-questions.json"] : files;
  for (const file of required) {
    if (!(await optionalFile(join(directory, file)))?.length) {
      throw new Error(`A etapa ${step} não gravou conteúdo em ${file}.`);
    }
  }
  return result;
}

async function approvedToken(directory: string): Promise<string | undefined> {
  return (await optionalFile(join(directory, "approval.sha256")))?.toString().trim();
}

async function reviewMatches(directory: string, record: ApplicationRecord): Promise<boolean> {
  const review = record.review;
  if (!review) return false;
  return await fileDigest(directory, "application-review.md") === review.answersSha256
    && (await optionalFile(join(directory, "review.sha256")))?.toString().trim() === review.token;
}

async function verifyApproval(directory: string, record: ApplicationRecord): Promise<void> {
  await frozenInputs(directory, record.rubric);
  if (!record.review || !await proofMatches(directory, record.proof) || !await reviewMatches(directory, record)
    || await approvedToken(directory) !== record.review.token || await readFeedback(directory, record.review.token)) {
    throw new Error("A aprovação ficou obsoleta. Confira os artefatos antes de continuar.");
  }
}

async function invalidateReview(directory: string): Promise<void> {
  await Promise.all(["approval.sha256", "review.sha256"].map((file) => rm(join(directory, file), { force: true })));
}
