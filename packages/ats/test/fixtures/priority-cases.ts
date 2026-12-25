import type { Criterion } from "../contract.ts";

/** The example from the review: section headings, not bullet wording, decide. */
export const reviewExampleJob = [
  "Qualifications:",
  "- Experience with PostgreSQL.",
  "- Strong TypeScript skills.",
  "",
  "Nice to have:",
  "- Experience with Rust.",
].join("\n");

export type PriorityCase = {
  name: string;
  jobDescription: string;
  sourceQuote: string;
  declared: Criterion["priority"];
  expected: Criterion["priority"];
};

export const priorityCases: PriorityCase[] = [
  {
    name: "bullet under Qualifications is mandatory",
    jobDescription: "Qualifications:\n- Experience with PostgreSQL.",
    sourceQuote: "- Experience with PostgreSQL.",
    declared: "preferred",
    expected: "required",
  },
  {
    name: "bullet under Nice to have is optional",
    jobDescription: "Nice to have:\n- Experience with Rust.",
    sourceQuote: "- Experience with Rust.",
    declared: "required",
    expected: "preferred",
  },
  {
    name: "explicit wording beats the section heading",
    jobDescription: "Qualifications:\n- Experience with Redis is preferred.",
    sourceQuote: "- Experience with Redis is preferred.",
    declared: "required",
    expected: "preferred",
  },
  {
    name: "heading without a colon still scopes the bullets below it",
    jobDescription: "Requirements\n- Experience with Terraform.",
    sourceQuote: "- Experience with Terraform.",
    declared: "preferred",
    expected: "required",
  },
  {
    name: "no section context keeps the declared priority",
    jobDescription: "We need someone who has shipped Kafka pipelines.",
    sourceQuote: "We need someone who has shipped Kafka pipelines.",
    declared: "preferred",
    expected: "preferred",
  },
];
