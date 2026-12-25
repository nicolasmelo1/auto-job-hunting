import { execFileSync } from "node:child_process";

const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
});
const violations = files.split("\0").filter((file) => file.toLowerCase().endsWith(".mjs"));

if (violations.length > 0) {
  console.error("Use TypeScript for these modules:");
  for (const file of violations) console.error(JSON.stringify(file));
  process.exitCode = 1;
}
