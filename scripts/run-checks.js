/**
 * Runs the static checks for `npm run ci` side by side.
 *
 * Each check's output is collected and printed as one block when it finishes. All checks run to
 * the end. Exits 1 unless every check exited 0.
 */
"use strict";

const { spawn } = require("child_process");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

// Fixed strings run through the shell, because npm is a .cmd file on Windows.
const CHECKS = ["npm run lint", "npm run typecheck", "npm run format:check"];

/** Runs one check; resolves with { command, ms, code, signal, output }. Never rejects. */
function runCheck(command) {
  return new Promise((resolve) => {
    const started = Date.now();
    let output = "";
    const child = spawn(command, { cwd: ROOT, env: process.env, shell: true });
    child.stdout.setEncoding("utf8").on("data", (d) => (output += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (output += d));
    child.on("error", (err) => (output += String(err && err.stack ? err.stack : err)));
    child.on("close", (code, signal) => {
      resolve({ command, ms: Date.now() - started, code, signal, output });
    });
  });
}

function print(r) {
  const status = r.code === 0 ? "PASS" : "FAIL";
  const how = r.signal ? ` (signal ${r.signal})` : r.code === 0 ? "" : ` (exit ${r.code})`;
  console.log(`${status} ${(r.ms / 1000).toFixed(1).padStart(6)} s  ${r.command}${how}`);
  console.log(r.output.trimEnd());
}

async function main() {
  // failed until every check has reported a pass
  process.exitCode = 1;
  const results = await Promise.all(
    CHECKS.map(async (command) => {
      const result = await runCheck(command);
      print(result);
      return result;
    })
  );
  if (results.every((r) => r.code === 0)) process.exitCode = 0;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
