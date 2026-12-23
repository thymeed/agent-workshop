/**
 * Browser smoke for the Live subagent count across a /clear (real bridge, planted Claude Code
 * home, Chromium):
 *  - three subagents of the first session are counted in today's Runs (hud subs 3, Runs 3);
 *  - a Reconnect resets the page and the bridge resends its backlog: the same three stay at
 *    Runs 3, and one new subagent makes Runs 4 (a resent row is not a new run);
 *  - a /clear (a newer session file) resets the subs count to zero through the bridge's reset;
 *    the session chip then reads "New session · waiting for first reply", not the old times;
 *  - two subagents of the new session are counted in Runs too, so Runs is 4 + 2 = 6. The count
 *    is a running sum: the earlier session's 4 are not a ceiling for the new session.
 * Browser profile, planted home and tmp folder live under .scratch/test-tmp (never system temp).
 */
"use strict";

process.env.BRIDGE_TEST = "1";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { startBridge, stopBridge } = require("../live-bridge.js");
const { getFreePort } = require("./bridge-smoke-harness.js");
const L = require("./helpers/claude-lines");
const { mkTmp, rmTmpAll } = require("./helpers/tmp");

const SCRATCH = mkTmp("live-subs-clear-");
const HOME = path.join(SCRATCH, "home");
const PROFILE = path.join(SCRATCH, "profile");
const LOG_DIR = path.join(SCRATCH, "app-data");
const SALT_DIR = path.join(SCRATCH, "salt");
const CWD = "/srv/proj-demo";
const PROJ = path.join(HOME, ".claude", "projects", "enc-demo");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** First line of a subagent file: its spawn row needs the agentId. */
const childLine = (agentId) =>
  JSON.stringify({
    isSidechain: true,
    agentId,
    type: "user",
    message: { role: "user", content: "go" },
    timestamp: new Date().toISOString(),
    sessionId: L.SESSION
  });

const writeChild = (sessionName, agentId) => {
  const dir = path.join(PROJ, sessionName, "subagents");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `agent-${agentId}.jsonl`), childLine(agentId) + "\n");
};

async function waitUntil(fn, what, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error("timed out waiting for " + what);
    await sleep(100);
  }
}

async function main() {
  const closeErrors = [];
  fs.mkdirSync(PROJ, { recursive: true });
  const liveFile = path.join(PROJ, "live.jsonl");
  const head = JSON.stringify({
    type: "user",
    cwd: CWD,
    sessionId: L.SESSION,
    timestamp: new Date(Date.now() - 3600 * 1000).toISOString()
  });
  fs.writeFileSync(liveFile, head + "\n" + L.userTurn("task text") + "\n");
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.mkdirSync(PROFILE, { recursive: true });
  delete process.env.CURSOR_TRANSCRIPTS;
  const port = await getFreePort();
  await startBridge({
    port,
    quiet: true,
    projectsRoot: path.join(SCRATCH, "no-cursor-projects"),
    eventLogDir: LOG_DIR,
    saltDir: SALT_DIR,
    reuseExisting: false,
    claudeCode: { platform: "linux", homedir: HOME }
  });
  const tmp = path.join(SCRATCH, "tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    env: { ...process.env, TEMP: tmp, TMP: tmp }
  });
  try {
    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.waitForFunction(
      () => window.AgentCards && !window.__cursorAgentsDashTest.isLiveBacklogReplay(),
      null,
      { timeout: 20000 }
    );
    await sleep(1500);
    const subs = () => page.evaluate(() => Number(document.getElementById("hudSubs").textContent));
    const runs = () => page.evaluate(() => window.AgentCards.getDailyStats().runs);

    // ---- first session: three live subagents ----
    writeChild("live", "s1");
    writeChild("live", "s2");
    writeChild("live", "s3");
    await waitUntil(async () => (await subs()) === 3, "three subs on the first session");
    const runs1 = await runs();
    assert.strictEqual(runs1, 3, `first session: Runs ${runs1}, want 3`);

    // ---- Reconnect: the page resets and the bridge resends its backlog; those 3 are not new runs ----
    await page.click("#demoBtn");
    await waitUntil(async () => (await subs()) === 3, "backlog subs after Reconnect");
    await sleep(2000);
    const runsReconnect = await runs();
    assert.strictEqual(runsReconnect, 3, `after Reconnect: Runs ${runsReconnect}, want 3`);
    writeChild("live", "s4");
    await waitUntil(async () => (await subs()) === 4, "four subs after Reconnect");
    await sleep(1500);
    const runs1b = await runs();
    assert.strictEqual(runs1b, 4, `after Reconnect and one new child: Runs ${runs1b}, want 4`);

    // ---- /clear: a newer session file; the bridge resets the page ----
    const chip = () =>
      page.evaluate(() =>
        document.getElementById("hudSession").hidden
          ? ""
          : document.getElementById("hudSessionValue").textContent
      );
    await waitUntil(
      async () => /^Live · started \d\d:\d\d · last row \d\d:\d\d$/.test(await chip()),
      "the session chip shows the first session's times"
    );
    fs.writeFileSync(path.join(PROJ, "fresh.jsonl"), head.replace(L.SESSION, "fresh") + "\n");
    await waitUntil(async () => (await subs()) === 0, "subs reset after the /clear");
    // the header-only file is the /clear shape: the chip drops the previous session's times
    await waitUntil(
      async () => (await chip()) === "New session · waiting for first reply",
      "the session chip shows the new session after the /clear"
    );
    await sleep(2000); // the new session is caught up before its subagents appear

    // ---- new session: two live subagents must count in Runs ----
    writeChild("fresh", "f1");
    writeChild("fresh", "f2");
    await waitUntil(async () => (await subs()) === 2, "two subs on the new session");
    await sleep(1500);
    const runs2 = await runs();
    assert.strictEqual(runs2, 6, `after the /clear: Runs ${runs2}, want 6 (4 + 2)`);
  } finally {
    try {
      await ctx.close();
    } catch (e) {
      closeErrors.push(e);
    }
    try {
      await stopBridge();
    } catch (e) {
      closeErrors.push(e);
    }
    const rmError = rmTmpAll([SCRATCH]);
    if (rmError) closeErrors.push(rmError);
    for (const e of closeErrors) console.error("cleanup:", e);
  }
  if (closeErrors.length) process.exit(1);
  console.log("live-subs-clear-smoke OK");
}

main().catch((err) => {
  console.error("live-subs-clear-smoke FAILED: " + (err && err.message ? err.message : err));
  const rmError = rmTmpAll([SCRATCH]); // a failed setup never reached the run's own cleanup
  if (rmError) console.error("cleanup:", rmError);
  process.exit(1);
});
