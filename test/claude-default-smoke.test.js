/**
 * First run on the Claude Code default: no stored source choice, a bridge started with no
 * Cursor folder and a planted Claude Code home with two projects. The page must follow the
 * bridge without any POST /api/source or /api/select: the chip reads Claude Code, History is
 * available, the picker shows the project the bridge selected (the newest), and that project's
 * rows reach the stage. The browser profile, the planted home and the event log live under
 * .scratch/test-tmp/ (never system temp).
 */
"use strict";

process.env.BRIDGE_TEST = "1";

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { startBridge, stopBridge } = require("../live-bridge.js");
const { getFreePort } = require("./bridge-smoke-harness.js");
const L = require("./helpers/claude-lines");
const { mkTmp, rmTmpAll } = require("./helpers/tmp");

const SCRATCH = mkTmp("claude-default-smoke-");
const HOME = path.join(SCRATCH, "home");
const PROFILE = path.join(SCRATCH, "profile");
const LOG_DIR = path.join(SCRATCH, "app-data");

function plant() {
  const proj = path.join(HOME, ".claude", "projects");
  const base = Math.floor(Date.now() / 1000) - 500;
  const head = (cwd) => JSON.stringify({ type: "user", cwd, sessionId: L.SESSION });
  const newest = path.join(proj, "enc-new", L.SESSION + ".jsonl");
  fs.mkdirSync(path.dirname(newest), { recursive: true });
  fs.writeFileSync(
    newest,
    [
      head("/srv/proj-new"),
      L.userTurn("start"),
      L.assistant([L.agentCall("toolu_1", "worker", "sonnet")]),
      L.agentResult("toolu_1", "agent1"),
      L.notification("toolu_1", "agent1", "completed")
    ].join("\n") + "\n"
  );
  fs.utimesSync(newest, base + 50, base + 50);
  /* A second session of the same project, starting about 90 minutes before the first (other minute). */
  const earlierId = "22222222-2222-4222-8222-222222222222";
  const earlier = path.join(proj, "enc-new", earlierId + ".jsonl");
  const earlierTurn = JSON.parse(L.userTurn("earlier"));
  earlierTurn.sessionId = earlierId;
  earlierTurn.timestamp = "2026-01-02T01:30:00.000Z";
  fs.writeFileSync(
    earlier,
    [
      JSON.stringify({ type: "user", cwd: "/srv/proj-new", sessionId: earlierId }),
      JSON.stringify(earlierTurn)
    ].join("\n") + "\n"
  );
  fs.utimesSync(earlier, base + 45, base + 45);
  const oldest = path.join(proj, "enc-old", "o.jsonl");
  fs.mkdirSync(path.dirname(oldest), { recursive: true });
  fs.writeFileSync(oldest, head("/srv/proj-old") + "\n");
  fs.utimesSync(oldest, base + 40, base + 40);
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.mkdirSync(PROFILE, { recursive: true });
}

async function main() {
  const errors = [];
  const closeErrors = [];
  plant();
  delete process.env.CURSOR_TRANSCRIPTS;
  const port = await getFreePort();
  await startBridge({
    port,
    quiet: true,
    projectsRoot: path.join(SCRATCH, "no-cursor-projects"),
    eventLogDir: LOG_DIR,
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
    const posts = [];
    page.on("request", (r) => {
      if (r.method() === "POST") posts.push(new URL(r.url()).pathname);
    });
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded", timeout: 15000 });
    const stored = await page.evaluate(() => window.localStorage.getItem("ca.source.v1"));
    if (stored !== null) errors.push("expected no stored source choice, got " + stored);

    await page.waitForFunction(
      () => {
        const p = document.getElementById("projectPicker");
        return !!p && !p.hidden && p.options.length === 2 && p.value;
      },
      null,
      { timeout: 20000 }
    );
    // the bridge's own view of the selection
    const status = await (await fetch(`http://127.0.0.1:${port}/api/status`)).json();
    const projects = await (await fetch(`http://127.0.0.1:${port}/api/projects`)).json();
    const newestId = projects.projects[0].id;
    if (projects.projects[0].label !== "proj-new") errors.push("newest is not listed first");
    if (status.projectId !== newestId) errors.push("bridge did not select the newest project");
    const picker = await page.evaluate(() => document.getElementById("projectPicker").value);
    if (picker !== status.projectId) errors.push("picker value differs from the bridge selection");

    const chip = await page.evaluate(() => {
      const chipEl = document.getElementById("hudSource");
      const hist = document.getElementById("viewHistory");
      return {
        chipHidden: chipEl.hidden,
        chipText: document.getElementById("hudSourceValue").textContent,
        historyHidden: hist.hidden || getComputedStyle(hist).display === "none",
        claudePressed: document.getElementById("sourceClaude").getAttribute("aria-pressed")
      };
    });
    if (chip.chipHidden || chip.chipText !== "Claude Code")
      errors.push("chip: " + JSON.stringify(chip));
    if (chip.historyHidden) errors.push("History button is hidden in Claude Code mode");
    if (chip.claudePressed !== "true") errors.push("Claude Code button is not pressed");

    // the newest project's rows reach the stage (replay rows fill the session log)
    try {
      await page.waitForFunction(
        () => document.querySelectorAll("#sessionLog .log-line").length > 1,
        null,
        { timeout: 15000 }
      );
    } catch (_e) {
      errors.push("no rows of the newest project reached the stage");
    }
    const footer = await page.evaluate(() => document.getElementById("footerProject").textContent);
    if (footer !== "proj-new") errors.push("footer names " + footer);
    const picker2 = await page.evaluate(() => document.getElementById("projectPicker").value);
    if (picker2 !== status.projectId) errors.push("picker value changed after the rows arrived");

    // the HUD session chip names the attached session once its rows have arrived
    try {
      await page.waitForFunction(
        () =>
          (document.getElementById("hudSessionValue").textContent || "").startsWith(
            "Live · started "
          ),
        null,
        { timeout: 15000 }
      );
    } catch (_e) {
      errors.push("session chip did not show the live session");
    }
    const sessionChip = await page.evaluate(() => ({
      hidden: document.getElementById("hudSession").hidden,
      text: document.getElementById("hudSessionValue").textContent
    }));
    if (
      sessionChip.hidden ||
      !/^Live · started \d\d:\d\d · last row \d\d:\d\d$/.test(sessionChip.text)
    )
      errors.push("session chip: " + JSON.stringify(sessionChip));

    // a History replay of an older session shows its start time; the Live text returns after it
    await page.click("#drawerHistory > summary");
    await page.waitForFunction(
      () => document.querySelectorAll("#claudeHistorySession option[value]").length > 1,
      null,
      { timeout: 15000 }
    );
    const olderValue = await page.evaluate(() => {
      const opts = Array.from(document.querySelectorAll("#claudeHistorySession option[value]"));
      const pick = opts.find(
        (o) => o.value && o.value !== document.getElementById("claudeHistorySession").value
      );
      return pick ? pick.value : "";
    });
    if (!olderValue) errors.push("no older session to replay");
    await page.selectOption("#claudeHistorySession", olderValue);
    await page.waitForFunction(
      () => !!document.querySelector("#historyReplayHost [data-replay-play]"),
      null,
      { timeout: 15000 }
    );
    await page.click("#historyReplayHost [data-replay-play]");
    try {
      await page.waitForFunction(
        () =>
          (document.getElementById("hudSessionValue").textContent || "").startsWith("Replay · "),
        null,
        { timeout: 15000 }
      );
    } catch (_e) {
      errors.push("session chip did not show the replay");
    }
    const replayChip = await page.evaluate(
      () => document.getElementById("hudSessionValue").textContent
    );
    if (!/^Replay · \d\d:\d\d$/.test(replayChip)) errors.push("replay chip: " + replayChip);

    // a second session picked straight from the dropdown (still in the replay) moves the chip to its start
    const secondValue = await page.evaluate(() => {
      const sel = document.getElementById("claudeHistorySession");
      const pick = Array.from(sel.querySelectorAll("option[value]")).find(
        (o) => o.value && o.value !== sel.value
      );
      return pick ? pick.value : "";
    });
    if (!secondValue) errors.push("no second session to replay");
    await page.selectOption("#claudeHistorySession", secondValue);
    try {
      await page.waitForFunction(
        (prev) => {
          const t = document.getElementById("hudSessionValue").textContent || "";
          return t.startsWith("Replay · ") && t !== prev;
        },
        replayChip,
        { timeout: 15000 }
      );
    } catch (_e) {
      errors.push("session chip did not move to the second session");
    }
    const secondChip = await page.evaluate(
      () => document.getElementById("hudSessionValue").textContent
    );
    if (!/^Replay · \d\d:\d\d$/.test(secondChip)) errors.push("second replay chip: " + secondChip);
    await page.click("#viewStage");
    try {
      await page.waitForFunction(
        () =>
          (document.getElementById("hudSessionValue").textContent || "").startsWith(
            "Live · started "
          ),
        null,
        { timeout: 15000 }
      );
    } catch (_e) {
      errors.push("session chip did not return to Live after the replay");
    }

    const bad = posts.filter((p) => p === "/api/source" || p === "/api/select");
    if (bad.length) errors.push("the page posted " + bad.join(", "));

    // station names follow the page: Claude Code roles in Live on Claude Code, Cursor names
    // after a switch to Cursor and in Demo
    const names = () =>
      page.evaluate(() =>
        ["opus", "advisor", "worker", "explorer", "researcher"].map(
          (s) => document.querySelector("#char-" + s + " .char-label").textContent
        )
      );
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const CC = ["Lead", "Planner", "Worker", "Researcher", "Reviewer"];
    const CURSOR = ["Opus", "Fable", "Sonnet", "Explore", "Research"];
    const got = await names();
    if (!same(got, CC)) errors.push("Claude Code labels: " + got.join(","));
    // Log rows and Bill sub-rows print card names in Claude Code (raw keys stay in Demo and Cursor)
    const logRoles = await page.$$eval("#sessionLog .log-line .role", (els) =>
      els.map((e) => e.textContent)
    );
    if (!logRoles.length) errors.push("no Log rows to check the role names on");
    const rawRoles = logRoles.filter((r) =>
      ["parent", "advisor", "worker", "explorer", "researcher"].includes(r)
    );
    if (rawRoles.length) errors.push("Claude Code Log shows raw keys: " + rawRoles.join(","));
    const subNames = () =>
      page.evaluate(() => [
        document.getElementById("billExplorerName").textContent,
        document.getElementById("billResearcherName").textContent
      ]);
    const ccSub = await subNames();
    if (!same(ccSub, ["researcher", "reviewer"]))
      errors.push("Claude Code Bill: " + ccSub.join(","));
    await page.click("#sourceCursor", { force: true });
    /* The name changes before the switch is over, and a click during a switch is ignored. */
    await page.waitForFunction(
      () =>
        document.getElementById("hudSourceValue").textContent === "Cursor" &&
        !document.getElementById("sourceClaude").hasAttribute("aria-disabled"),
      null,
      { timeout: 20000 }
    );
    const gotCursor = await names();
    if (!same(gotCursor, CURSOR)) errors.push("Cursor labels: " + gotCursor.join(","));
    const cursorSub = await subNames();
    if (!same(cursorSub, ["explorer", "researcher"]))
      errors.push("Cursor Bill: " + cursorSub.join(","));
    await page.click("#sourceClaude", { force: true });
    await page.waitForFunction(
      () => document.getElementById("hudSourceValue").textContent === "Claude Code",
      null,
      { timeout: 20000 }
    );
    const gotBack = await names();
    if (!same(gotBack, CC)) errors.push("labels after switching back: " + gotBack.join(","));
    await page.click("#modeDemo");
    const gotDemo = await names();
    if (!same(gotDemo, CURSOR)) errors.push("Demo labels: " + gotDemo.join(","));
    await page.click("#modeLive");
    await page.waitForFunction(
      () => document.getElementById("hudSourceValue").textContent === "Claude Code",
      null,
      { timeout: 20000 }
    );
    const gotLive = await names();
    if (!same(gotLive, CC)) errors.push("labels after Demo and back to Live: " + gotLive.join(","));
    // the planner card: not used yet, then model not set once a planner ran with no model
    const planner = (want) =>
      page
        .waitForFunction(
          (w) => document.querySelector("#card-advisor .price").textContent === w,
          want,
          { timeout: 20000 }
        )
        .catch(async () => {
          const got = await page.textContent("#card-advisor .price");
          errors.push("planner card reads " + got + ", want " + want);
        });
    await planner("not used yet");
    const projectDir = path.join(HOME, ".claude", "projects", "enc-new");
    fs.appendFileSync(
      path.join(projectDir, L.SESSION + ".jsonl"),
      L.assistant([L.agentCall("toolu_p", "planner")]) + "\n"
    );
    await planner("model not set");
    // a newer session (a /clear) forgets it
    const head = JSON.stringify({ type: "user", cwd: "/srv/proj-new", sessionId: "next" });
    fs.writeFileSync(path.join(projectDir, "next.jsonl"), head + "\n");
    await planner("not used yet");
    await page.screenshot({ path: path.join(SCRATCH, "claude-default.png") });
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
    /* the test's own failures print first: no body or cleanup error may hide them */
    if (errors.length) console.error("claude-default-smoke FAILED:\n - " + errors.join("\n - "));
    for (const e of closeErrors) console.error("cleanup:", e);
  }
  if (errors.length || closeErrors.length) process.exit(1);
  console.log("claude-default-smoke OK · default source, newest project selected, no posts");
}

main().catch((err) => {
  console.error(err);
  const rmError = rmTmpAll([SCRATCH]); // a failed setup never reached the run's own cleanup
  if (rmError) console.error("cleanup:", rmError);
  process.exit(1);
});
