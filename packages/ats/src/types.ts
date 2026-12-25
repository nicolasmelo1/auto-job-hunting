export type Status = "met" | "partially_met" | "not_met" | "unknown";

export type Priority = "required" | "preferred";

export type Category =
  | "experience"
  | "technical_skill"
  | "education"
  | "domain"
  | "language"
  | "eligibility"
  | "other";

export type EvidenceSource = "resume" | "application_answer";

export type ParsingStatus = "success" | "partial" | "failed";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

export type ResumeInput = { kind: "text"; text: string } | { kind: "pdf"; bytes: Uint8Array };

export type Criterion = {
  id: string;
  description: string;
  sourceQuote: string;
  priority: Priority;
  category: Category;
  keywords: string[];
  keywordGroups?: string[][];
};

export type ResumePage = { text: string; page: number };

export type ApplicationAnswer = { question: string; answer: string };

export type Evidence = { source: EvidenceSource; quote: string; page?: number };

export type Evaluation = {
  criterionId: string;
  status: Status;
  evidence: Evidence[];
  explanation: string;
};

export type EvaluationInput = {
  resume: ResumeInput;
  jobDescription: string;
  criteria?: readonly Criterion[];
  applicationAnswers?: readonly ApplicationAnswer[];
  keywordAliases?: Record<string, readonly string[]>;
};

export type KeywordCoverage = { criterionId: string; matched: string[]; missing: string[] };

export type KeywordDiscoverability = {
  matchedGroups: number;
  totalGroups: number;
  percentage: number | null;
  criteria: { criterionId: string; matchedGroups: string[][]; missingGroups: string[][] }[];
};

export type Scores = {
  fullMatchPercentage: number | null;
  overall: number | null;
  required: number | null;
  preferred: number | null;
  keywordCoverage: number | null;
  uncertaintyRange: { lower: number; upper: number } | null;
};

export type ScreeningRisk = {
  criterionId: string;
  severity: "high" | "medium" | "low";
  kind?: string;
  explanation: string;
};

export type ParsingOutcome = { status: ParsingStatus; warnings: string[] };

export type Assessment = {
  parsing: ParsingOutcome;
  criteria: Evaluation[];
  criterionDefinitions: Criterion[];
  modelId?: string;
  evaluatorVersion: string;
  scores: Scores;
  keywordCoverage: KeywordCoverage[];
  keywordDiscoverability: KeywordDiscoverability;
  unknownCriteriaCount: number;
  requiredCriteriaNotMet: string[];
  requiredCriteriaWithInsufficientEvidence: string[];
  screeningRisks: ScreeningRisk[];
};

export type ModelOptions = { temperature: number; topP: number };

export type ExtractCriteriaRequest = {
  operation: "extract_criteria";
  system: string;
  data: { jobDescription: string };
  schema: JsonObject;
  options: ModelOptions;
};

export type EvaluateCriteriaRequest = {
  operation: "evaluate_criteria";
  system: string;
  data: { criteria: Criterion[]; resumePages: ResumePage[]; applicationAnswers: ApplicationAnswer[] };
  schema: JsonObject;
  options: ModelOptions;
};

export type ModelRequest = ExtractCriteriaRequest | EvaluateCriteriaRequest;

export type Model = { modelId?: string; complete: (request: ModelRequest) => Promise<unknown> };

export type Evaluator = {
  extractCriteria: (jobDescription: string) => Promise<Criterion[]>;
  evaluateResume: (input: EvaluationInput) => Promise<Assessment>;
};
