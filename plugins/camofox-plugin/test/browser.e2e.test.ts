import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { renderPages } from "../src/browser.ts";
import { setTimeout } from "node:timers/promises";
import { test } from "node:test";

test("Camofox renders the JavaScript-only posting and its application form", async (t) => {
  const requests: string[] = [];
  const fixture = createServer(async (request, response) => {
    const path = request.url ?? "/";
    requests.push(`${request.method} ${path}`);
    if (path.startsWith("/content/")) {
      await setTimeout(250);
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end(path.endsWith("/apply")
        ? '<h1>Apply from Brazil</h1><form><label>Résumé <input type="file"></label><button>Submit Application</button></form>'
        : "<h1>Senior Software Engineer</h1><p>Remote in Brazil</p>");
      return;
    }
    const contentPath = path === "/apply" ? "/content/apply" : "/content/job";
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end(`<!doctype html><body><main></main><script>
      fetch("${contentPath}").then(response => response.text())
        .then(html => { document.querySelector("main").innerHTML = html; });
      </script>`);
  });
  t.after(() => {
    fixture.closeAllConnections();
    return new Promise<void>((resolve) => fixture.close(() => resolve()));
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const address = fixture.address();
  assert(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;

  const snapshots = await renderPages([`${origin}/job`, `${origin}/apply`]);
  assert.equal(snapshots.length, 2);
  assert.equal(snapshots[0].url, `${origin}/job`);
  assert.match(snapshots[0].snapshot, /Senior Software Engineer/);
  assert.match(snapshots[0].snapshot, /Remote in Brazil/);
  assert.equal(snapshots[1].url, `${origin}/apply`);
  assert.match(snapshots[1].snapshot, /Submit Application/);
  assert(requests.includes("GET /content/job"));
  assert(requests.includes("GET /content/apply"));
  assert(requests.every((request) => request.startsWith("GET ")));
});
