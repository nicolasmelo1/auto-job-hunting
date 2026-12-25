import { ashbyAvailability, ashbyPostingStatus, isAshbyPosting } from "../src/ashby.ts";
import { isLeverPosting, leverPostingStatus } from "../src/lever.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const id = "76a7a829-d08d-4a0f-9a88-7d471a5a1e49";
const jobUrl = `https://jobs.ashbyhq.com/example/${id}`;
const readme = `[Vaga original](${jobUrl}/)`;
const listing = {
  id, isListed: true, location: "Remote (Brazil)", jobUrl,
  applyUrl: `${jobUrl}/application`, descriptionPlain: "Official job description",
};

test("uses the exact active Ashby posting and falls back when the API cannot verify it", async (t) => {
  let response = Response.json({ jobs: [listing] });
  const fetch = t.mock.method(globalThis, "fetch", async () => response);
  assert.equal(await ashbyAvailability("[Vaga original](https://other.example.com/job)"), "");
  assert.equal(fetch.mock.callCount(), 0);
  const evidence = await ashbyAvailability(readme);
  assert.equal(fetch.mock.calls[0]?.arguments[0], "https://api.ashbyhq.com/posting-api/job-board/example");
  assert.match(evidence, /Remote \(Brazil\)/);
  assert.match(evidence, /Official job description/);
  const invalid = [
    { ...listing, id: "different-job" },
    { ...listing, isListed: false },
    { ...listing, isListed: "true" },
    { ...listing, jobUrl: "https://other.example.com" },
    { ...listing, applyUrl: "https://other.example.com/apply" },
    { ...listing, descriptionPlain: " " },
  ];
  response = Response.json({ jobs: invalid });
  assert.match(await ashbyAvailability(readme), /não confirmou/);
  response = new Response("", { status: 503 });
  assert.match(await ashbyAvailability(readme), /HTTP 503/);
  response = new Response("invalid json");
  assert.match(await ashbyAvailability(readme), /Falha ao consultar/);
  fetch.mock.mockImplementation(async () => {
    throw new Error("fetch failed", { cause: new Error("DNS unavailable") });
  });
  assert.match(await ashbyAvailability(readme), /DNS unavailable/);
});

test("classifies official Ashby and Lever posting status for periodic rechecks", async (t) => {
  const leverId = "997bff7b-abcc-4427-bed8-13e57c375bd1";
  const leverUrl = `https://jobs.lever.co/fixture/${leverId}`;
  const leverReadme = `[Vaga original](${leverUrl}/apply)`;
  let response = Response.json({ jobs: [listing] });
  const fetch = t.mock.method(globalThis, "fetch", async () => response);

  assert.equal(isAshbyPosting(readme), true);
  assert.equal(isAshbyPosting(leverReadme), false);
  assert.equal(isLeverPosting(leverReadme), true);
  assert.equal(isLeverPosting(readme), false);
  assert.equal(await ashbyPostingStatus("[Vaga original](https://other.example.com/job)"), undefined);
  assert.equal(await leverPostingStatus("[Vaga original](https://other.example.com/job)"), undefined);
  assert.equal(fetch.mock.callCount(), 0);

  assert.equal(await ashbyPostingStatus(readme), "open");
  response = Response.json({ jobs: [] });
  assert.equal(await ashbyPostingStatus(readme), "closed");
  response = new Response("", { status: 404 });
  assert.equal(await ashbyPostingStatus(readme), "closed");
  response = new Response("", { status: 503 });
  assert.equal(await ashbyPostingStatus(readme), "unknown");
  response = new Response("not-json");
  assert.equal(await ashbyPostingStatus(readme), "unknown");

  response = Response.json({
    id: leverId, hostedUrl: leverUrl, applyUrl: `${leverUrl}/apply`, descriptionPlain: "Active role",
  });
  assert.equal(await leverPostingStatus(leverReadme), "open");
  response = new Response("", { status: 404 });
  assert.equal(await leverPostingStatus(leverReadme), "closed");
  response = new Response("", { status: 503 });
  assert.equal(await leverPostingStatus(leverReadme), "unknown");
  fetch.mock.mockImplementation(async () => {
    throw new Error("network down");
  });
  assert.equal(await ashbyPostingStatus(readme), "unknown");
  assert.equal(await leverPostingStatus(leverReadme), "unknown");
});
