import type { Feedback, Proof, Review } from "./artifacts.ts";
import { type Plan, type WorkRecord, act, advance, settled, step, wait } from "@amykit/core";
import type { Baseline } from "./profile.ts";
import type { Clarification } from "./clarification.ts";
import type { Rubric } from "./ats.ts";

export interface ApplicationRecord extends WorkRecord {
  result?: string;
  checkedAt?: number;
  briefChecks?: number;
  availabilityCheckedAt?: number;
  postingClosed?: boolean;
  clarification?: Clarification;
  questionsSha256?: string;
  rubric?: Rubric;
  baseline?: Baseline;
  proof?: Proof;
  deliveredReportSha256?: string;
  review?: Review;
  feedback?: Feedback;
  revisions?: number;
  escalation?: Clarification & { artifact: string };
  escalationAnswers?: string;
}

export interface Observation {
  directory: string;
  now: number;
  selection?: "submitted" | "deselected";
  candidateAnswered: boolean;
  chatAvailable: boolean;
  resumeDeliveryPending?: boolean;
  chatAnswers: string;
  proofValid: boolean;
  reviewValid: boolean;
  approved: boolean;
  availabilityRecheckDue?: boolean;
  escalationPending?: boolean;
  escalationDecision?: { kind: "send" } | { kind: "revise"; text: string };
  feedback?: Feedback;
}

export const policy = { maxRevisions: 2 };
export const finalApplicationStates = ["SUBMITTED", "CLOSED", "INELIGIBLE"];
export const recheckStates = ["CLARIFYING", "APPROVAL", "ESCALATED"];
const availabilityRetryMs = 10 * 60 * 1000;
const maxBriefChecks = 3;
const retryMs = 60 * 60 * 1000;

export const workflowSteps = {
  BASELINE: step({ action: "evaluate-baseline", outcomes: ["OK"] }),
  GAP_ANALYSIS: step({ action: "run-step", input: { step: "gap" }, outcomes: ["OK"] }),
  TAILORING: step({ action: "run-step", input: { step: "tailor" }, outcomes: ["OK"] }),
  PROVE: step({ action: "prove-resume", outcomes: ["PASS", "QUESTIONS", "REVISE", "ESCALATE"] }),
  APPLICATION_REVIEW: step({ action: "run-step", input: { step: "review" }, outcomes: ["OK", "REVISE", "ESCALATE"] }),
};

export function before(record: ApplicationRecord, observation: Observation, chosen: typeof policy): Plan | undefined {
  return selectionPlan(record, observation)
    ?? availabilityPlan(record, observation)
    ?? proofAndDeliveryPlan(record, observation, chosen);
}

function selectionPlan(record: ApplicationRecord, observation: Observation): Plan | undefined {
  if (observation.selection === "submitted" && !finalApplicationStates.includes(record.state)) {
    return advance("SUBMITTED", "A submission has already been recorded for this application.");
  }
  if (observation.selection === "deselected" && !finalApplicationStates.includes(record.state)
    && !["ESCALATED", "READY"].includes(record.state)) {
    return settled("Application is outside the current selection.");
  }
}

function availabilityPlan(record: ApplicationRecord, observation: Observation): Plan | undefined {
  if (!recheckStates.includes(record.state)) return;
  if (record.postingClosed) return advance("CLOSED", "Encerramento confirmado na fonte oficial.");
  if (observation.availabilityRecheckDue) {
    return act("Revalidar disponibilidade da vaga na API oficial.", { attempt: false }, { type: "recheck-availability" });
  }
}

function proofAndDeliveryPlan(record: ApplicationRecord, observation: Observation, chosen: typeof policy): Plan | undefined {
  const proofState = record.state === "APPLICATION_REVIEW" || record.state === "APPROVAL";
  if ((proofState || (record.state === "PROVE" && record.proof)) && !observation.proofValid) {
    return retryProof(record, chosen, "O artefato mudou após a prova.");
  }
  if (proofState && observation.resumeDeliveryPending) {
    return act("Enviar o PDF revisado e as notas ATS na conversa da candidatura.", { type: "deliver-resume" });
  }
}

export const decide = {
  BRIEF(record, { now }) {
    if (record.result === "CLOSED") return advance("CLOSED", "Encerramento confirmado na fonte oficial.");
    if (record.result === "OPEN_INELIGIBLE") return advance("INELIGIBLE", "A vaga está aberta, mas a localização é incompatível.");
    if (record.result === "OPEN_ELIGIBLE") return advance("BASELINE", "Vaga aberta, localização elegível e critérios congelados.");
    if (record.result && (record.briefChecks ?? 0) >= maxBriefChecks) {
      return settled("Disponibilidade ou elegibilidade segue inconclusiva após novas tentativas.");
    }
    const retryIn = (record.checkedAt ?? 0) + availabilityRetryMs - now;
    if (record.result && retryIn > 0) return wait(retryIn, "Aguardando nova checagem de disponibilidade ou elegibilidade.");
    return act("Checar a vaga oficial antes de preparar o brief.", { attempt: false }, { type: "check-availability" });
  },
  CLARIFYING: (record, observation) => {
    if (record.result) return advance("TAILORING", "Respostas e perfil do candidato atualizados.");
    if (observation.candidateAnswered || observation.chatAnswers) {
      return act("Registrar fatos confirmados nas respostas.", { type: "run-step", step: "clarify" });
    }
    if (!observation.chatAvailable) return wait(retryMs, "Aguardando candidate-answers.md com as respostas do candidato.");
    if (record.clarification) return wait(30_000, "Aguardando confirmação das respostas no tópico.");
    return act("Publicar as perguntas no tópico da candidatura.", { type: "post-candidate-questions" });
  },
  APPROVAL: (_record, observation) => {
    if (observation.feedback?.target === "resume") {
      return advance("TAILORING", "O candidato pediu uma revisão do currículo.", { type: "invalidate-review" });
    }
    if (observation.feedback || !observation.reviewValid) {
      return advance("APPLICATION_REVIEW", "As respostas de triagem precisam de nova revisão.", { type: "invalidate-review" });
    }
    if (observation.approved) return advance("READY", "Aprovação humana registrada. Envio manual.", { type: "verify-approval" });
    return wait(retryMs, "Aguardando aprovação humana ou solicitação de revisão.");
  },
  ESCALATED: (_record, observation) => {
    if (observation.escalationDecision?.kind === "send") {
      return advance("READY", "O candidato escolheu enviar o PDF apresentado. Envio manual.", { type: "verify-approval" });
    }
    if (observation.escalationDecision?.kind === "revise") {
      return advance("CLARIFYING", "O candidato respondeu às lacunas da prova.");
    }
    if (observation.escalationPending) {
      return act("Enviar o PDF revisado e as notas ATS na conversa da candidatura.", { type: "deliver-resume" });
    }
    return wait(observation.chatAvailable ? 30_000 : retryMs, "Aguardando decisão do candidato sobre o currículo.");
  },
  SUBMITTED: () => settled("A submission has already been recorded for this application."),
  INELIGIBLE: () => settled("A localização do candidato é incompatível com a vaga."),
  CLOSED: () => settled("Vaga encerrada."),
  READY: () => settled("Candidatura pronta para envio manual."),
} satisfies Record<string, (record: ApplicationRecord, observation: Observation, chosen: typeof policy) => Plan>;

function retryProof(record: ApplicationRecord, chosen: typeof policy, why: string): Plan {
  const exhausted = (record.revisions ?? 0) >= chosen.maxRevisions;
  return advance(exhausted ? "ESCALATED" : "TAILORING", why, {
    type: "invalidate-review", automatic: true, exhausted, why,
  });
}
