/**
 * ACTIVE clears on a finish row. Drives the page's own applyLiveEvent (file:// Demo page, which
 * exposes __cursorAgentsDashTest on every origin) with wire-shaped status rows:
 *  - a finish row (type "done" or "error") for a station card removes that card from the HUD
 *    ACTIVE chip and the card's `active` class at once, while another card still running stays lit;
 *  - a "turn" row (unknown status, or any non-finish row) leaves its card lit, and so does a
 *    row of another kind even when its type is "done";
 *  - a finish row that empties the set leaves nothing lit (the finished card is not re-lit).
 * No timing is asserted: state is checked right after each row is applied. Browser profile and
 * TEMP live under .scratch/test-tmp (never system temp).
 */
"use strict";

const path = require("path");
const { pathToFileURL } = require("url");
const { chromium } = require("playwright");
const { mkTmp, rmTmp, rmTmpAll, runCleanup } = require("./helpers/tmp");

const HTML = path.resolve(__dirname, "..", "model-routing-dashboard.html");
const FILE_URL = pathToFileURL(HTML).href;

/** Wire slots: the parser's reviewer is the "researcher" slot (lib/claude-code-slots.js). */
const WORKER = "worker";
const REVIEWER = "researcher";

function row(slot, type, message, replay) {
  const ev = { role: slot, kind: "status", type: type, active: [slot], message: message };
  if (replay) ev.replay = true;
  return ev;
}

// close and cleanup errors; any of them fails the run at the end of main()
const closeErrors = [];

/** Opens a fresh Demo page and applies each row in order, returning the state after each. */
async function runRows(context, rows) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e && e.message)));
  try {
    await page.goto(FILE_URL, { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.waitForSelector("#workshop", { timeout: 5000 });
    await page.waitForFunction(() => !!window.__cursorAgentsDashTest, { timeout: 5000 });
    const steps = [];
    for (const r of rows) {
      const state = await page.evaluate((ev) => {
        window.__cursorAgentsDashTest.applyLiveEvent(ev, ev.replay ? { replay: true } : undefined);
        return {
          hud: ((document.getElementById("hudActiveRole") || {}).textContent || "").trim(),
          lit: [...document.querySelectorAll(".card.active")].map((e) => e.dataset.role).sort()
        };
      }, r);
      steps.push(state);
    }
    const label = await page.evaluate(() => {
      const h = window.__cursorAgentsDashTest;
      return {
        opus: h.ROLE_LABEL.opus,
        worker: h.ROLE_LABEL.worker,
        researcher: h.ROLE_LABEL.researcher
      };
    });
    if (errors.length) throw new Error("page errors: " + errors.join(" | "));
    return { steps, label };
  } finally {
    closeErrors.push(...(await runCleanup([() => page.close()])));
  }
}

function expectSame(name, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) throw new Error(name + ": want " + w + " got " + g);
}

const profile = mkTmp("active-finish-profile-");
const tmp = mkTmp("active-finish-tmp-");

async function main() {
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    env: { ...process.env, TEMP: tmp, TMP: tmp }
  });
  const failures = [];
  const check = async (name, fn) => {
    try {
      await fn();
      console.log("ok  " + name);
    } catch (err) {
      failures.push(name + ": " + err.message);
      console.log("FAIL " + name + ": " + err.message);
    }
  };
  try {
    for (const type of ["done", "error"]) {
      await check("worker " + type + " row clears only the worker", async () => {
        const { steps, label } = await runRows(context, [
          row(WORKER, "turn", "worker start"),
          row(REVIEWER, "turn", "reviewer start"),
          row(WORKER, type, "worker finished")
        ]);
        expectSame("after worker turn", steps[0].lit, [WORKER]);
        expectSame("after worker turn hud", steps[0].hud, label.worker);
        expectSame("after reviewer turn", steps[1].lit, [REVIEWER, WORKER].sort());
        /* The row's own card comes first, then the sticky cards (mergeStickyActive). */
        expectSame(
          "after reviewer turn hud",
          steps[1].hud,
          [label.researcher, label.worker].join(" · ")
        );
        expectSame("after " + type + " row lit", steps[2].lit, [REVIEWER]);
        expectSame("after " + type + " row hud", steps[2].hud, label.researcher);
      });
      await check("worker " + type + " row with nothing else lit leaves nothing lit", async () => {
        const { steps } = await runRows(context, [
          row(WORKER, "turn", "worker start"),
          row(WORKER, type, "worker finished")
        ]);
        expectSame("after " + type + " row lit", steps[1].lit, []);
        expectSame("after " + type + " row hud", steps[1].hud, "n/a");
      });
    }
    await check("worker turn row keeps the worker lit", async () => {
      const { steps, label } = await runRows(context, [
        row(WORKER, "turn", "worker start"),
        row(WORKER, "turn", "worker still going")
      ]);
      expectSame("after worker turn lit", steps[1].lit, [WORKER]);
      expectSame("after worker turn hud", steps[1].hud, label.worker);
    });
    await check("worker message row typed done keeps the worker lit", async () => {
      /* Only a status row is a finish row: any other kind keeps its card lit whatever its type. */
      const { steps, label } = await runRows(context, [
        row(WORKER, "turn", "worker start"),
        { role: WORKER, kind: "message", type: "done", active: [WORKER], message: "worker said" }
      ]);
      expectSame("after worker message row lit", steps[1].lit, [WORKER]);
      expectSame("after worker message row hud", steps[1].hud, label.worker);
    });
    await check(
      "status row with an empty active list lights no card (Lead after a reset)",
      async () => {
        /* The bridge sends active: [] on its reset and "bridge online" rows: nothing lights, no fallback. */
        const { steps } = await runRows(context, [
          {
            role: "parent",
            kind: "status",
            type: "turn",
            active: ["opus"],
            message: "parent start"
          },
          { role: "parent", kind: "status", type: "turn", active: [], message: "bridge online" }
        ]);
        expectSame("after parent turn lit", steps[0].lit, ["opus"]);
        expectSame("after empty active lit", steps[1].lit, []);
      }
    );
    await check(
      "status row with an empty active list shows n/a in the HUD ACTIVE chip",
      async () => {
        const { steps } = await runRows(context, [
          {
            role: "parent",
            kind: "status",
            type: "turn",
            active: ["opus"],
            message: "parent start"
          },
          { role: "parent", kind: "status", type: "turn", active: [], message: "bridge online" }
        ]);
        expectSame("after empty active hud", steps[1].hud, "n/a");
      }
    );
    await check("status row with no active field falls back to its role card (Lead)", async () => {
      const { steps, label } = await runRows(context, [
        { role: "parent", kind: "status", type: "turn", message: "parent start" }
      ]);
      expectSame("after parent row without active lit", steps[0].lit, ["opus"]);
      expectSame("after parent row without active hud", steps[0].hud, label.opus);
    });
    await check("replay worker done row clears the replayed worker", async () => {
      const { steps } = await runRows(context, [
        row(WORKER, "turn", "worker start", true),
        row(WORKER, "done", "worker finished", true)
      ]);
      expectSame("after replay worker turn lit", steps[0].lit, [WORKER]);
      expectSame("after replay worker done lit", steps[1].lit, []);
      expectSame("after replay worker done hud", steps[1].hud, "n/a");
    });
    await check("replay finish row leaves a live sticky card lit", async () => {
      const { steps, label } = await runRows(context, [
        row(WORKER, "turn", "live worker start"),
        row(WORKER, "done", "replayed worker finished", true),
        { role: "parent", kind: "status", type: "turn", active: ["opus"], message: "live parent" }
      ]);
      expectSame("after live worker turn lit", steps[0].lit, [WORKER]);
      expectSame("after replay worker done lit", steps[1].lit, []);
      expectSame("after live parent row lit", steps[2].lit, ["opus", WORKER].sort());
      if (!steps[2].hud.includes(label.worker)) {
        throw new Error("hud " + JSON.stringify(steps[2].hud) + " lacks " + label.worker);
      }
    });
  } finally {
    // the test's own failures print first: no body or cleanup error may hide them
    if (failures.length) console.error("active-finish smoke failed:\n- " + failures.join("\n- "));
    closeErrors.push(
      ...(await runCleanup([() => context.close(), () => rmTmp(profile), () => rmTmp(tmp)]))
    );
  }
  if (failures.length || closeErrors.length) process.exit(1);
  console.log("Active-finish smoke OK · finish rows clear their card; turn rows keep it lit");
}

main().catch((err) => {
  console.error(err);
  const rmError = rmTmpAll([profile, tmp]); // a failed setup never reached the run's own cleanup
  if (rmError) console.error("cleanup:", rmError);
  process.exit(1);
});
