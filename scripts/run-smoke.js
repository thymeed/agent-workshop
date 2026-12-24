/**
 * Runs the smoke test files for `npm test`.
 *
 * Most files start their own bridge on an ephemeral port and use their own temp folders, so they
 * run side by side (SMOKE_CONCURRENCY at a time). The SERIAL files drive real timing (sleeps that
 * wait for the bridge to poll, or a real Electron boot), so they run after the pool, in the lanes
 * of SERIAL_LANES.
 *
 * Prints one line per file with its time. A failing file also prints its full output.
 * Exits 1 if any file failed.
 */
"use strict";

const { spawn } = require("child_process");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SMOKE_CONCURRENCY = 4;

// Timing-sensitive: these wait on real sleeps for the bridge to poll, or boot real Electron.
// The lanes run side by side; the files within a lane run one at a time.
const SERIAL_LANES = [
  ["test/claude-code-wire-edge.test.js"],
  [
    "test/claude-code-bridge.test.js",
    "test/claude-code-wire-bridge.test.js",
    "test/electron-smoke.test.js"
  ]
];
const SERIAL = SERIAL_LANES.flat();

// Slowest first: a slow file started last runs alone at the end.
const PARALLEL = [
  "test/silent-backfill-smoke.test.js",
  "test/insights-live-smoke.test.js",
  "test/live-subs-clear-smoke.test.js",
  "test/cards-smoke.test.js",
  "test/live-gates-smoke.test.js",
  "test/claude-history-smoke.test.js",
  "test/effort-smoke.test.js",
  "test/insights-smoke.test.js",
  "test/explicit-cursor-smoke.test.js",
  "test/claude-default-smoke.test.js",
  "test/tip-spark-smoke.test.js",
  "test/demo-smoke.test.js",
  "test/active-finish-smoke.test.js",
  "test/reconnect-smoke.test.js",
  "test/cursor-command-redaction.test.js",
  "test/dashboard-units.test.js",
  "test/transcript-history.test.js",
  "test/bridge-localhost.test.js",
  "test/bridge-guards.test.js",
  "test/claude-code-history-bridge.test.js",
  "test/claude-code-today-bridge.test.js",
  "test/event-log.test.js",
  "test/history-api.test.js",
  "test/paths-windows.test.js",
  "test/bridge-test-guard.test.js"
];

/** Runs one file; resolves with { file, ms, code, output }. Never rejects. */
function runFile(file) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [file], { cwd: ROOT, env: process.env });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("error", (err) => (output += String(err && err.stack ? err.stack : err)));
    child.on("close", (code) => {
      resolve({ file, ms: Date.now() - started, code, output });
    });
  });
}

/** Runs files with at most `limit` at once; results keep the order of `files`. */
async function runPool(files, limit, report) {
  const results = new Array(files.length);
  let next = 0;
  async function worker() {
    while (next < files.length) {
      const i = next++;
      results[i] = await runFile(files[i]);
      report(results[i]);
    }
  }
  const workers = [];
  for (let w = 0; w < Math.min(limit, files.length); w++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

function line(r) {
  const status = r.code === 0 ? "PASS" : "FAIL";
  return `${status} ${(r.ms / 1000).toFixed(1).padStart(6)} s  ${r.file}`;
}

async function main() {
  const started = Date.now();
  const failed = [];
  const print = (r) => {
    console.log(line(r));
    if (r.code !== 0) {
      failed.push(r);
      console.log(r.output.trimEnd());
    }
  };

  console.log(
    `smoke: ${PARALLEL.length} files, ${SMOKE_CONCURRENCY} at a time, then ${SERIAL.length} in ${SERIAL_LANES.length} lanes`
  );
  const parallelStart = Date.now();
  await runPool(PARALLEL, SMOKE_CONCURRENCY, print);
  console.log(`parallel group done in ${((Date.now() - parallelStart) / 1000).toFixed(1)} s`);

  await Promise.all(
    SERIAL_LANES.map(async (lane) => {
      for (const file of lane) print(await runFile(file));
    })
  );

  const total = ((Date.now() - started) / 1000).toFixed(1);
  console.log(
    `smoke: ${PARALLEL.length + SERIAL.length} files, ${failed.length} failed, ${total} s total`
  );
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
