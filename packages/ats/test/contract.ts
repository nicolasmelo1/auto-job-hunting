export type Status = "met" | "partially_met" | "not_met" | "unknown";

export type Criterion = {
  id: string;
  description: string;
  sourceQuote: string;
  priority: "required" | "preferred";
  category: "experience" | "technical_skill" | "education" | "domain" | "language" | "eligibility" | "other";
  keywords: string[];
  keywordGroups?: string[][];
};

type Resume = { kind: "text"; text: string } | { kind: "pdf"; bytes: Uint8Array };
export type EvidenceSource = "resume" | "application_answer";
type Answer = { question: string; answer: string };
type Page = { text: string; page?: number };

export type EvaluationInput = {
  resume: Resume;
  jobDescription: string;
  criteria?: readonly Criterion[];
  applicationAnswers?: readonly Answer[];
  keywordAliases?: Record<string, readonly string[]>;
};

type Evaluation = {
  criterionId: string;
  status: Status;
  evidence: { source: EvidenceSource; quote: string; page?: number }[];
  explanation: string;
};

type Assessment = {
  parsing: { status: "success" | "partial" | "failed"; warnings: string[] };
  criteria: Evaluation[];
  criterionDefinitions: Criterion[];
  modelId?: string;
  evaluatorVersion: string;
  scores: {
    overall: number | null;
    fullMatchPercentage: number | null;
    required: number | null;
    preferred: number | null;
    keywordCoverage: number | null;
    uncertaintyRange: { lower: number; upper: number } | null;
  };
  keywordCoverage: { criterionId: string; matched: string[]; missing: string[] }[];
  keywordDiscoverability: {
    matchedGroups: number;
    totalGroups: number;
    percentage: number | null;
    criteria: { criterionId: string; matchedGroups: string[][]; missingGroups: string[][] }[];
  };
  unknownCriteriaCount: number;
  requiredCriteriaNotMet: string[];
  requiredCriteriaWithInsufficientEvidence: string[];
  screeningRisks: { criterionId: string; severity: string; kind?: string; explanation: string }[];
};

type Request = { system: string; schema: object } & ({
  operation: "extract_criteria";
  data: { jobDescription: string };
} | {
  operation: "evaluate_criteria";
  data: { criteria: readonly Criterion[]; resumePages: readonly Page[]; applicationAnswers: readonly Answer[] };
});

export type Model = {
  modelId?: string;
  complete: (request: Request) => Promise<unknown>;
};

export type Evaluator = {
  extractCriteria: (jobDescription: string) => Promise<Criterion[]>;
  evaluateResume: (input: EvaluationInput) => Promise<Assessment>;
};

export type ATSModule = { createATSEvaluator: (model: Model) => Evaluator };
