/**
 * Cards module smoke: file:// Demo fixtures, avatars, privacy meter, daily stats.
 * Does not modify demo-smoke.test.js (owned elsewhere).
 */
"use strict";

process.env.BRIDGE_TEST = "1";

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { chromium } = require("playwright");
const { runCleanup } = require("./helpers/tmp");
const { pushEvent } = require("../live-bridge.js");
const {
  startBridgeForSmoke,
  stopBridgeForSmoke,
  newCursorPage
} = require("./bridge-smoke-harness.js");
const { attachErrorCollectors } = require("./smoke-http-collectors.js");

async function assertHermeticTranscripts(page, transcriptsDir) {
  const status = await page.evaluate(async () => {
    const r = await fetch("/api/status", { cache: "no-store" });
    if (!r.ok) return { ok: false, status: r.status };
    return { ok: true, body: await r.json() };
  });
  if (!status.ok) {
    return ["live smoke expected GET /api/status 200, got " + (status.status || "?")];
  }
  const reported = status.body && status.body.transcripts;
  if (reported !== transcriptsDir) {
    return [
      "bridge transcripts dir must be smoke temp dir (got " +
        reported +
        ", expected " +
        transcriptsDir +
        ")"
    ];
  }
  const entries = await fs.promises.readdir(transcriptsDir).catch(() => null);
  if (!entries || entries.length !== 0) {
    return ["smoke transcripts dir must start empty"];
  }
  return [];
}

const HTML = path.resolve(__dirname, "..", "model-routing-dashboard.html");
const CARDS_CSS = path.resolve(__dirname, "..", "dashboard", "cards.css");
const FILE_URL = pathToFileURL(HTML).href;

async function smokeBrokenCardsAssetFails(browser) {
  const page = await newCursorPage(browser);
  const { errors, failedRequests, finalizeErrors } = attachErrorCollectors(page);
  await page.route("**/dashboard/cards.css", (route) => route.abort("failed"));
  await page.goto(FILE_URL, { waitUntil: "domcontentloaded", timeout: 15000 });
  await page.waitForTimeout(400);
  finalizeErrors();
  await page.close();
  const sawCards =
    failedRequests.some((line) => /cards\.css/i.test(line)) ||
    errors.some((line) => /cards\.css|Failed to load resource/i.test(line));
  if (!sawCards) {
    return ["broken cards.css should surface in failedRequests or console errors"];
  }
  if (errors.length === 0 && failedRequests.length === 0) {
    return ["broken cards.css should fail the smoke collector"];
  }
  return [];
}

async function smokeDisallowedApiErrorFails(browser) {
  const { port } = await startBridgeForSmoke();
  const page = await newCursorPage(browser);
  const { errors, finalizeErrors } = attachErrorCollectors(page);
  const closeErrors = [];
  try {
    await page.goto(`http://127.0.0.1:${port}/`, {
      waitUntil: "domcontentloaded",
      timeout: 15000
    });
    await page.evaluate(() => fetch("/api/smoke-must-not-exist").catch(() => {}));
    await page.waitForTimeout(400);
    finalizeErrors();
  } finally {
    closeErrors.push(
      ...(await runCleanup([() => page.close(), stopBridgeForSmoke])).map((e) => "cleanup: " + e)
    );
  }
  if (!errors.some((e) => /api error:|\/api\/smoke-must-not-exist/i.test(e))) {
    return ["unexpected /api/* errors should fail the smoke collector", ...closeErrors];
  }
  return closeErrors;
}

async function smokeLiveReconnectDedupe(browser) {
  const { port, transcriptsDir } = await startBridgeForSmoke();
  const page = await newCursorPage(browser);
  const errors = [];
  const FIXTURE_MSG = "backlog fixture · session bill";
  try {
    await page.goto(`http://127.0.0.1:${port}/`, {
      waitUntil: "domcontentloaded",
      timeout: 15000
    });
    errors.push(...(await assertHermeticTranscripts(page, transcriptsDir)));
    await page.waitForFunction(
      () => {
        const btn = document.getElementById("demoBtn");
        return btn && btn.classList.contains("live-connected");
      },
      undefined,
      { timeout: 12000 }
    );

    pushEvent({
      role: "parent",
      message: FIXTURE_MSG,
      usage: { model: "opus", in: 5000, out: 1000 }
    });

    await page.waitForFunction(
      () => {
        const h = window.__cursorAgentsDashTest;
        if (!h) return false;
        const cost = h.getHudSessionCost();
        return cost && cost !== "$0.00" && h.getDailyStats().tokens >= 6000;
      },
      undefined,
      { timeout: 10000 }
    );

    const before = await page.evaluate(() => {
      const h = window.__cursorAgentsDashTest;
      return {
        daily: h.getDailyStats(),
        cost: h.getHudSessionCost(),
        logs: h.getLogLineCount()
      };
    });

    await page.click("#demoBtn");
    await page.waitForFunction(
      () => {
        const btn = document.getElementById("demoBtn");
        return btn && btn.classList.contains("live-connected");
      },
      undefined,
      { timeout: 12000 }
    );

    await page.waitForFunction(
      (msg) => {
        const h = window.__cursorAgentsDashTest;
        if (!h) return false;
        const cost = h.getHudSessionCost();
        const logs = h.getLogLineCount();
        const hasFixture = Array.from(document.querySelectorAll("#sessionLog .log-line")).some(
          (el) => (el.textContent || "").indexOf(msg) !== -1
        );
        return cost && cost !== "$0.00" && logs > 0 && hasFixture;
      },
      FIXTURE_MSG,
      { timeout: 12000 }
    );

    const after = await page.evaluate(() => {
      const h = window.__cursorAgentsDashTest;
      return {
        daily: h.getDailyStats(),
        cost: h.getHudSessionCost(),
        logs: h.getLogLineCount()
      };
    });

    if (after.cost !== before.cost) {
      errors.push(
        "reconnect replay did not restore session bill: before=" +
          before.cost +
          " after=" +
          after.cost
      );
    }
    if (after.daily.tokens !== before.daily.tokens) {
      errors.push(
        "Live reconnect replay changed daily tokens: before=" +
          before.daily.tokens +
          " after=" +
          after.daily.tokens
      );
    }
    if (after.daily.runs !== before.daily.runs) {
      errors.push(
        "Live reconnect replay changed daily runs: before=" +
          before.daily.runs +
          " after=" +
          after.daily.runs
      );
    }
  } finally {
    errors.push(
      ...(await runCleanup([() => page.close(), stopBridgeForSmoke])).map((e) => "cleanup: " + e)
    );
  }
  return errors;
}

async function smokeLiveDailyEventDedupe(browser) {
  const { port, transcriptsDir } = await startBridgeForSmoke();
  const page = await newCursorPage(browser);
  const errors = [];
  try {
    await page.goto(`http://127.0.0.1:${port}/`, {
      waitUntil: "domcontentloaded",
      timeout: 15000
    });
    errors.push(...(await assertHermeticTranscripts(page, transcriptsDir)));
    await page.waitForFunction(
      () => document.getElementById("demoBtn")?.classList.contains("live-connected"),
      undefined,
      { timeout: 12000 }
    );
    const dup = await page.evaluate(() => {
      const h = window.__cursorAgentsDashTest;
      if (!h) return { ok: false, reason: "missing hooks" };
      const ev = {
        id: 88001,
        role: "parent",
        message: "dedupe probe",
        usage: { model: "opus", in: 200000, out: 50000 }
      };
      h.applyLiveEvent(ev);
      const billAfterFirst = h.getHudSessionCost();
      const dailyAfterFirst = h.getDailyStats().tokens;
      h.applyLiveEvent(ev);
      return {
        ok: true,
        tokens: h.getDailyStats().tokens,
        dailyAfterFirst,
        billAfterFirst,
        billAfterSecond: h.getHudSessionCost(),
        seen: h.hasSeenLiveEvent(ev)
      };
    });
    if (!dup.ok) errors.push(dup.reason);
    if (dup.tokens !== dup.dailyAfterFirst || dup.tokens < 200000) {
      errors.push("replayed event id double-counted daily tokens: " + dup.tokens);
    }
    if (!(dup.billAfterSecond !== dup.billAfterFirst && dup.billAfterFirst !== "$0.00")) {
      errors.push("replayed event id should still refresh session bill UI");
    }
    if (!dup.seen) errors.push("dedupe did not mark event seen");
  } finally {
    errors.push(
      ...(await runCleanup([() => page.close(), stopBridgeForSmoke])).map((e) => "cleanup: " + e)
    );
  }
  return errors;
}

async function smokeBridgeReplayRowsSkipDaily(browser) {
  const { port } = await startBridgeForSmoke();
  const page = await newCursorPage(browser);
  const errors = [];
  try {
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.waitForFunction(
      () => document.getElementById("demoBtn")?.classList.contains("live-connected"),
      undefined,
      { timeout: 12000 }
    );
    const r = await page.evaluate(() => {
      const h = window.__cursorAgentsDashTest;
      if (!h) return null;
      const usage = { model: "claude-opus-5-5", in: 100, out: 50 };
      const base = h.getDailyStats().tokens;
      // a Claude Code replay row (replay: true), sent twice with new ids as a re-select does
      h.applyLiveEvent({ id: 91001, role: "parent", message: "replayed", usage, replay: true });
      h.applyLiveEvent({
        id: 91002,
        role: "parent",
        message: "replayed again",
        usage,
        replay: true
      });
      const afterReplay = h.getDailyStats().tokens;
      h.applyLiveEvent({ id: 91003, role: "parent", message: "live row", usage });
      const afterLive = h.getDailyStats().tokens;
      /* app.js forwards cache parts and promptTokens to the Bill (issue #51) */
      const cost = (id) => Number(document.getElementById(id).textContent.replace("$", ""));
      const haikuBefore = cost("billHaikuCost");
      h.applyLiveEvent({
        id: 91004,
        role: "parent",
        message: "cached row",
        usage: { model: "opus", role: "parent", in: 10, out: 5, cacheRead: 1000, cacheWrite: 200 }
      });
      const afterCache = h.getDailyStats().tokens;
      const opusTip = document.getElementById("billOpusIn").getAttribute("data-tip-detail");
      /* an output-only row of a long Haiku request: 100000 out at $2.50 per 1M = $0.25 */
      h.applyLiveEvent({
        id: 91005,
        role: "explorer",
        message: "long haiku row",
        usage: { model: "haiku", role: "explorer", in: 0, out: 100000, promptTokens: 150000 }
      });
      const haikuDelta = cost("billHaikuCost") - haikuBefore;
      return { base, afterReplay, afterLive, afterCache, opusTip, haikuDelta };
    });
    if (!r) errors.push("missing hooks");
    else {
      if (r.afterReplay !== r.base)
        errors.push("replay rows counted toward daily tokens: " + r.afterReplay);
      if (r.afterLive !== r.base + 150) errors.push("a live row must count: " + r.afterLive);
      if (r.afterCache !== r.afterLive + 1215)
        errors.push("daily tokens must include cache tokens: " + (r.afterCache - r.afterLive));
      if (!/cache read 1K/.test(r.opusTip || ""))
        errors.push("Bill In tip must list the cache read part: " + r.opusTip);
      if (!(Math.abs(r.haikuDelta - 0.25) < 0.006))
        errors.push("a long Haiku request must bill at the long rate: +" + r.haikuDelta);
    }
    /* catch-up rows dated today count once in tokens and Runs; older rows and re-sends do not */
    const c = await page.evaluate(() => {
      const h = window.__cursorAgentsDashTest;
      const now = new Date().toISOString();
      const old = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
      const tok = () => h.getDailyStats().tokens;
      const runs = () => h.getDailyStats().runs;
      const out = {};
      const t0 = tok();
      h.applyLiveEvent({
        id: 92001,
        iso: now,
        role: "parent",
        message: "catch-up today",
        usage: { model: "claude-opus-5-5", in: 300, out: 0 },
        replay: true
      });
      out.todayOnce = tok() - t0;
      h.applyLiveEvent({
        id: 92002,
        iso: now,
        role: "parent",
        message: "catch-up today",
        usage: { model: "claude-opus-5-5", in: 300, out: 0 },
        replay: true
      });
      out.todayResent = tok() - t0 - out.todayOnce;
      const t1 = tok();
      h.applyLiveEvent({
        id: 92003,
        iso: old,
        role: "parent",
        message: "catch-up old",
        usage: { model: "claude-opus-5-5", in: 700, out: 0 },
        replay: true
      });
      out.old = tok() - t1;
      const t2 = tok();
      h.applyLiveEvent({
        id: 92004,
        iso: now,
        role: "parent",
        message: "live then replayed",
        usage: { model: "claude-opus-5-5", in: 400, out: 0 }
      });
      out.liveCounted = tok() - t2;
      const t3 = tok();
      h.applyLiveEvent({
        id: 92005,
        iso: now,
        role: "parent",
        message: "live then replayed",
        usage: { model: "claude-opus-5-5", in: 400, out: 0 },
        replay: true
      });
      out.liveReplayed = tok() - t3;
      const r0 = runs();
      const spawn = (id, extra) =>
        h.applyLiveEvent(
          Object.assign(
            {
              id,
              iso: now,
              role: "worker",
              kind: "delegates",
              type: "spawn",
              message: "spawn",
              source: "subagent:smoke-daily"
            },
            extra
          )
        );
      spawn(92006, { replay: true });
      out.spawnOnce = runs() - r0;
      const r1 = runs();
      spawn(92007, { replay: true });
      out.spawnResent = runs() - r1;
      return out;
    });
    if (c.todayOnce !== 300)
      errors.push("a catch-up row dated today must count once: +" + c.todayOnce);
    if (c.todayResent !== 0) errors.push("a re-sent catch-up row counted again: +" + c.todayResent);
    if (c.old !== 0) errors.push("a catch-up row dated 48 h ago counted: +" + c.old);
    if (c.liveCounted !== 400) errors.push("a live row must count: +" + c.liveCounted);
    if (c.liveReplayed !== 0)
      errors.push("a live row re-sent as a replay counted again: +" + c.liveReplayed);
    if (c.spawnOnce !== 1)
      errors.push("a today catch-up spawn must raise Runs once: +" + c.spawnOnce);
    if (c.spawnResent !== 0) errors.push("a re-sent catch-up spawn raised Runs: +" + c.spawnResent);
  } finally {
    errors.push(
      ...(await runCleanup([() => page.close(), stopBridgeForSmoke])).map((e) => "cleanup: " + e)
    );
  }
  return errors;
}

async function smokeBridgeReplayRowsSkipShipAndTiming(browser) {
  const { port } = await startBridgeForSmoke();
  const page = await newCursorPage(browser);
  const errors = [];
  try {
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.waitForFunction(
      () => {
        const h = window.__cursorAgentsDashTest;
        return (
          document.getElementById("demoBtn")?.classList.contains("live-connected") &&
          h &&
          typeof h.isLiveBacklogReplay === "function" &&
          !h.isLiveBacklogReplay()
        );
      },
      undefined,
      { timeout: 15000 }
    );
    const r = await page.evaluate(async () => {
      const h = window.__cursorAgentsDashTest;
      const ac = window.AgentCards;
      const toast = () => document.getElementById("stageToast");
      const wait = (ms) => new Promise((res) => setTimeout(res, ms));
      // a Claude Code replay of a finished worker: active, then done (replay: true)
      h.applyLiveEvent({
        id: 92001,
        role: "worker",
        message: "go",
        active: ["worker"],
        replay: true
      });
      await wait(250);
      // the worker goes off (a parent row naming only the Lead), then it finishes
      h.applyLiveEvent({
        id: 92005,
        role: "parent",
        message: "off",
        active: ["opus"],
        replay: true
      });
      h.applyLiveEvent({
        id: 92002,
        role: "worker",
        type: "done",
        message: "worker finished",
        active: [],
        replay: true
      });
      const replay = {
        shipToast: toast().classList.contains("show") || /shipped/.test(toast().textContent),
        fastest: ac.getDailyStats().fastestMs
      };
      // the same two rows live: the control, so the checks above can fail
      h.applyLiveEvent({ id: 92003, role: "worker", message: "go", active: ["worker"] });
      await wait(250);
      h.applyLiveEvent({ id: 92006, role: "parent", message: "off", active: ["opus"] });
      h.applyLiveEvent({
        id: 92004,
        role: "worker",
        type: "done",
        message: "worker finished",
        active: []
      });
      return {
        replay,
        live: {
          shipToast: toast().classList.contains("show") && /shipped/.test(toast().textContent),
          fastest: ac.getDailyStats().fastestMs
        }
      };
    });
    if (r.replay.shipToast) errors.push("a replay row ran the ship celebration");
    if (r.replay.fastest != null)
      errors.push("a replay row set the fastest time: " + r.replay.fastest);
    if (!r.live.shipToast) errors.push("control: a live done row must run the ship celebration");
    if (r.live.fastest == null) errors.push("control: a live row must time: " + r.live.fastest);
  } finally {
    errors.push(
      ...(await runCleanup([() => page.close(), stopBridgeForSmoke])).map((e) => "cleanup: " + e)
    );
  }
  return errors;
}

async function smokeLiveReplaySkipsFastestTiming(browser) {
  const { port, transcriptsDir } = await startBridgeForSmoke();
  const liveWaitTimeout = process.platform === "win32" ? 20000 : 15000;
  pushEvent({
    role: "explorer",
    message: "backlog · explore on",
    active: ["explorer"]
  });
  pushEvent({
    role: "parent",
    message: "backlog · explore off",
    active: ["opus"]
  });
  const page = await newCursorPage(browser);
  const errors = [];
  try {
    await page.goto(`http://127.0.0.1:${port}/`, {
      waitUntil: "domcontentloaded",
      timeout: 15000
    });
    errors.push(...(await assertHermeticTranscripts(page, transcriptsDir)));
    await page.waitForFunction(
      () => document.getElementById("demoBtn")?.classList.contains("live-connected"),
      undefined,
      { timeout: liveWaitTimeout }
    );
    await page.waitForFunction(
      () =>
        window.__cursorAgentsDashTest &&
        typeof window.__cursorAgentsDashTest.isLiveBacklogReplay === "function" &&
        !window.__cursorAgentsDashTest.isLiveBacklogReplay(),
      undefined,
      { timeout: liveWaitTimeout }
    );
    const stats = await page.evaluate(() => {
      const ac = window.AgentCards;
      if (!ac) return { ok: false, reason: "missing AgentCards" };
      const s = ac.getDailyStats();
      return {
        ok: true,
        fastestAgent: s.fastestAgent,
        fastestMs: s.fastestMs
      };
    });
    if (!stats.ok) errors.push(stats.reason);
    else if (stats.fastestAgent != null || stats.fastestMs != null) {
      errors.push(
        "SSE backlog on/off must not record fastest agent (got agent=" +
          stats.fastestAgent +
          " ms=" +
          stats.fastestMs +
          ")"
      );
    }

    pushEvent({
      role: "worker",
      message: "live · worker on",
      active: ["worker"]
    });
    await page.waitForFunction(
      () => {
        if (!window.__cursorAgentsDashTest || window.__cursorAgentsDashTest.isLiveBacklogReplay()) {
          return false;
        }
        return document.getElementById("card-worker")?.classList.contains("active");
      },
      undefined,
      { timeout: liveWaitTimeout }
    );
    // Wait on the app's active-start clock (same Date.now used by setActive), not a
    // Separate wall-clock probe. Windows timer/poll jitter made a 55ms+≥40 SLA flaky.
    const minActiveMs = process.platform === "win32" ? 200 : 150;
    await page.waitForFunction(
      (minMs) => {
        const h = window.__cursorAgentsDashTest;
        const ac = window.AgentCards;
        const getStart =
          (h && typeof h.getActiveStartMs === "function" && h.getActiveStartMs) ||
          (ac && typeof ac.getActiveStartMs === "function" && ac.getActiveStartMs);
        if (!getStart) return false;
        const start = getStart.call(h || ac, "worker");
        return start != null && Date.now() - start >= minMs;
      },
      minActiveMs,
      { timeout: liveWaitTimeout }
    );
    pushEvent({
      role: "parent",
      message: "live · worker off",
      active: []
    });
    await page.waitForFunction(
      () => {
        const card = document.getElementById("card-worker");
        return !!card && !card.classList.contains("active");
      },
      undefined,
      { timeout: liveWaitTimeout }
    );
    try {
      await page.waitForFunction(
        () => {
          const ac = window.AgentCards;
          if (!ac) return false;
          const s = ac.getDailyStats();
          return s.fastestAgent === "worker" && s.fastestMs != null && s.fastestMs > 0;
        },
        undefined,
        { timeout: liveWaitTimeout }
      );
    } catch (waitErr) {
      const dump = await page.evaluate(() => {
        const h = window.__cursorAgentsDashTest;
        const ac = window.AgentCards;
        return {
          daily: ac ? ac.getDailyStats() : null,
          backlog:
            h && typeof h.isLiveBacklogReplay === "function" ? h.isLiveBacklogReplay() : null,
          workerActive: !!document.getElementById("card-worker")?.classList.contains("active")
        };
      });
      errors.push(
        "waitFor fastest worker timed out: " +
          (waitErr.message || waitErr) +
          "; dump getDailyStats()=" +
          JSON.stringify(dump.daily) +
          " isLiveBacklogReplay()=" +
          dump.backlog +
          " #card-worker.active=" +
          dump.workerActive
      );
    }
    const liveStats = await page.evaluate(() => {
      const h = window.__cursorAgentsDashTest;
      const ac = window.AgentCards;
      const s = ac.getDailyStats();
      return {
        fastestAgent: s.fastestAgent,
        fastestMs: s.fastestMs,
        daily: s,
        backlog: h && typeof h.isLiveBacklogReplay === "function" ? h.isLiveBacklogReplay() : null,
        workerActive: !!(
          document.getElementById("card-worker") &&
          document.getElementById("card-worker").classList.contains("active")
        )
      };
    });
    if (liveStats.fastestAgent !== "worker" || !(liveStats.fastestMs > 0)) {
      errors.push(
        "live on/off after backlog should set fastestAgent=worker and fastestMs>0 (got agent=" +
          liveStats.fastestAgent +
          " ms=" +
          liveStats.fastestMs +
          "); dump getDailyStats()=" +
          JSON.stringify(liveStats.daily) +
          " isLiveBacklogReplay()=" +
          liveStats.backlog +
          " #card-worker.active=" +
          liveStats.workerActive
      );
    }
  } finally {
    errors.push(
      ...(await runCleanup([() => page.close(), stopBridgeForSmoke])).map((e) => "cleanup: " + e)
    );
  }
  return errors;
}

async function smokeDemoUsageGrandTotal(browser) {
  const page = await newCursorPage(browser);
  const errors = [];
  try {
    await page.goto(FILE_URL, { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.waitForFunction(
      () => window.AgentCards && window.AgentCards.isReady && window.AgentCards.isReady(),
      undefined,
      { timeout: 8000 }
    );
    const usage = {
      opus: { in: 0, out: 0 },
      fable: { in: 0, out: 0 },
      sonnet: { in: 0, out: 0 },
      haiku: { in: 1000, out: 200 },
      explorer: { in: 400, out: 100 },
      researcher: { in: 300, out: 50 }
    };
    const result = await page.evaluate((sample) => {
      const h = window.__cursorAgentsDashTest;
      const ac = window.AgentCards;
      if (!h || !h.measureDemoUsageTokens || !h.setDemoUsageAndSyncDaily) {
        return { ok: false, reason: "missing demo usage hooks" };
      }
      const measured = h.measureDemoUsageTokens(sample);
      ac.onModeChange("live");
      ac.onModeChange("demo");
      const beforeDaily = ac.getDailyStats().tokens;
      h.setDemoUsageAndSyncDaily(sample);
      const afterDaily = ac.getDailyStats().tokens;
      return { ok: true, measured, delta: afterDaily - beforeDaily };
    }, usage);
    if (!result.ok) errors.push(result.reason);
    else if (result.measured !== 1200) {
      errors.push(
        "usageGrandTotal should exclude explorer/researcher (expected 1200, got " +
          result.measured +
          ")"
      );
    } else if (result.delta !== 1200) {
      errors.push(
        "Demo daily sync should add usageGrandTotal once (expected +1200, got +" +
          result.delta +
          ")"
      );
    }
  } finally {
    errors.push(...(await runCleanup([() => page.close()])).map((e) => "cleanup: " + e));
  }
  return errors;
}

async function smokeCardsDemo(browser) {
  const page = await newCursorPage(browser);
  const { errors, failedRequests, finalizeErrors } = attachErrorCollectors(page);

  await page.goto(FILE_URL, { waitUntil: "domcontentloaded", timeout: 15000 });
  await page.waitForSelector("#card-opus", { state: "attached", timeout: 5000 });
  await page.waitForFunction(
    () => window.AgentCards && window.AgentCards.isReady && window.AgentCards.isReady(),
    undefined,
    { timeout: 5000 }
  );

  const assets = await page.evaluate(() => {
    const cardsJs = document.querySelector('script[src*="cards.js"]');
    const cardsCss = document.querySelector('link[href*="cards.css"]');
    const insightsJs = document.querySelector('script[src*="insights.js"]');
    const replayJs = document.querySelector('script[src*="replay-stage.js"]');
    const insightsCss = document.querySelector('link[href*="insights.css"]');
    return {
      hasAgentCards: !!(window.AgentCards && typeof window.AgentCards.init === "function"),
      cardsJs: !!(cardsJs && cardsJs.src),
      cardsCss: !!(cardsCss && cardsCss.sheet),
      insightsJsTag: !!(
        insightsJs && /dashboard\/insights\.js/i.test(insightsJs.getAttribute("src") || "")
      ),
      replayJsTag: !!(
        replayJs && /dashboard\/replay-stage\.js/i.test(replayJs.getAttribute("src") || "")
      ),
      insightsCssTag: !!(
        insightsCss && /dashboard\/insights\.css/i.test(insightsCss.getAttribute("href") || "")
      ),
      insightsGuarded:
        typeof window.Insights === "undefined" || typeof window.Insights.init === "function",
      replayStage:
        typeof window.ReplayStage === "undefined" ||
        typeof window.ReplayStage.mapHistoryEvent === "function"
    };
  });

  if (!assets.hasAgentCards) errors.push("window.AgentCards missing");
  if (!assets.cardsJs) errors.push("cards.js script tag missing");
  if (!assets.cardsCss) errors.push("cards.css did not load");
  if (!assets.insightsJsTag) errors.push("HTML missing dashboard/insights.js script tag");
  if (!assets.replayJsTag) errors.push("HTML missing dashboard/replay-stage.js script tag");
  if (!assets.insightsCssTag) errors.push("HTML missing dashboard/insights.css link tag");
  if (!assets.insightsGuarded) errors.push("Insights.init guard broken");
  if (!assets.replayStage) errors.push("ReplayStage API missing");

  const privacy = await page.evaluate(() => {
    const ac = window.AgentCards;
    const flagged = [
      ["certs/server.pem", "med"],
      ["secrets/api.key", "high"],
      ["bundle.p12", "med"],
      ["identity.pfx", "med"],
      ["home/.ssh/config", "med"],
      ["home/.aws/credentials", "high"],
      ["config/.env.local", "high"],
      ["deploy/credentials.json", "high"],
      ["keys/id_rsa", "high"],
      ["keys/id_ed25519", "high"],
      [".npmrc", "med"],
      [".netrc", "med"],
      ["C:\\Users\\x\\.ssh\\id_rsa", "high"],
      ["C:\\Users\\x\\.aws\\credentials", "high"],
      [".aws\\credentials", "high"]
    ];
    const excluded = [
      "config/.env.example",
      "config/.env.sample",
      "config/.env.template",
      "keys/id_rsa.pub",
      "keys/id_ed25519.pub",
      "src/billing/webhooks.ts"
    ];
    const failures = [];
    flagged.forEach(([p, level]) => {
      if (ac.detectPrivacyLevel(p) !== level) {
        failures.push("flag " + p + " expected " + level + " got " + ac.detectPrivacyLevel(p));
      }
    });
    excluded.forEach((p) => {
      if (ac.detectPrivacyLevel(p) !== "none") {
        failures.push("exclude " + p + " expected none got " + ac.detectPrivacyLevel(p));
      }
    });
    return { failures };
  });
  if (privacy.failures.length) {
    errors.push("privacy cases:\n  " + privacy.failures.join("\n  "));
  }

  const ui = await page.evaluate(() => {
    const avatars = document.querySelectorAll(".agent-avatar").length;
    const privacyMeters = document.querySelectorAll(".privacy-meter").length;
    const daily = document.getElementById("dailyStatsCard");
    const meters = Array.from(document.querySelectorAll(".privacy-meter"));
    const lit = meters.some((el) => /level-(low|med|high)/.test(el.className));
    const heuristicLabels = meters.every((el) => {
      const tip = el.getAttribute("data-tip") || "";
      const detail = el.getAttribute("data-tip-detail") || "";
      const title = el.getAttribute("title") || "";
      const aria = el.getAttribute("aria-label") || "";
      const corpus = [tip, detail, title, aria].join(" ");
      return (
        /heuristic/i.test(corpus) &&
        /path-based heuristic/i.test(corpus) &&
        /not ground truth/i.test(corpus) &&
        /privacy/i.test(corpus)
      );
    });
    const runs = (document.getElementById("dailyRuns") || {}).textContent || "0";
    const tokens = (document.getElementById("dailyTokens") || {}).textContent || "0";
    const fastest = (document.getElementById("dailyFastest") || {}).textContent || "n/a";
    return {
      avatars,
      privacyMeters,
      hasDaily: !!daily,
      privacyLit: lit,
      heuristicLabels,
      runs,
      tokens,
      fastest
    };
  });

  if (ui.avatars < 5) errors.push("expected 5 agent avatars, got " + ui.avatars);
  if (ui.privacyMeters < 5) errors.push("expected 5 privacy meters, got " + ui.privacyMeters);

  const faces = await page.evaluate(() => {
    const roles = ["opus", "advisor", "worker", "explorer", "researcher"];
    const initials = document.querySelectorAll(".avatar-initials").length;
    const perRole = roles.map((role) => {
      const el = document.querySelector('.agent-avatar[data-avatar="' + role + '"]');
      if (!el) return { role, ok: false, reason: "missing" };
      if (!el.classList.contains("block-agent"))
        return { role, ok: false, reason: "not block-agent" };
      const body = !!el.querySelector(".block-agent-fill");
      const eyes = el.querySelectorAll(".block-agent-eye").length;
      if (!body) return { role, ok: false, reason: "no block body" };
      if (eyes < 2) return { role, ok: false, reason: "need 2 square eyes, got " + eyes };
      if (el.querySelector(".avatar-face") || el.querySelector(".avatar-mouth")) {
        return { role, ok: false, reason: "round face or mouth present" };
      }
      return { role, ok: true };
    });
    const faceMarkup =
      window.AgentCards && typeof window.AgentCards.faceMarkup === "function"
        ? window.AgentCards.faceMarkup("advisor", { size: "sm" })
        : "";
    return {
      initials,
      perRole,
      faceMarkupIsBlock: /block-agent/.test(faceMarkup),
      faceMarkupHasEyes: /block-agent-eye/.test(faceMarkup)
    };
  });
  if (faces.initials > 0) {
    errors.push("letter-circle initials must not render (found " + faces.initials + ")");
  }
  faces.perRole.forEach((r) => {
    if (!r.ok) errors.push("block agent " + r.role + ": " + r.reason);
  });
  if (!faces.faceMarkupIsBlock) {
    errors.push("AgentCards.faceMarkup must emit block-agent markup");
  }
  if (!faces.faceMarkupHasEyes) {
    errors.push("AgentCards.faceMarkup should emit block-agent-eye squares");
  }
  if (!ui.hasDaily) errors.push("daily stats card missing");
  if (!ui.privacyLit) errors.push("Demo fixtures did not light any privacy meter");
  if (!ui.heuristicLabels) {
    errors.push("privacy meters missing heuristic / not-ground-truth labeling");
  }

  const tipCoverage = await page.evaluate(() => {
    const need = [
      ".agent-avatar[data-tip]",
      ".privacy-meter[data-tip]",
      ".card-name[data-tip]",
      ".card-role[data-tip]",
      ".status[data-tip]",
      ".effort[data-tip]",
      ".price[data-tip]",
      "#dailyStatsCard[data-tip]",
      ".daily-stat[data-tip]"
    ];
    const missing = need.filter((sel) => !document.querySelector(sel));
    const scout = document.querySelectorAll(".readonly-pill[data-tip]").length;
    const chips = document.querySelectorAll(".trigger-chips .chip[data-tip]").length;
    return { missing, scout, chips };
  });
  if (tipCoverage.missing.length) {
    errors.push("TipLayer gaps: " + tipCoverage.missing.join(", "));
  }
  if (tipCoverage.scout < 2) errors.push("scout pills missing data-tip");
  if (tipCoverage.chips < 3) errors.push("advisor chips missing data-tip");

  const pretty = await page.evaluate(() => {
    const h = window.AgentCards;
    if (!h || typeof h.prettyStatusText !== "function")
      return { ok: false, reason: "no prettyStatusText" };
    const worker = h.prettyStatusText(
      "working · **Commit:** 'ced9811405e4b9f01b2ee368cb3cc1fa45742696' **Message:** 'docs: note_hooks'"
    );
    const opus = h.prettyStatusText(
      "reply · Done - [Update stale comment headers](c35a2e43-1a3f-4538-8886-9c6f1fab3302) pushed"
    );
    const explorer = h.prettyStatusText("delegates · explore · Check commit and comments");
    const fails = [];
    if (/\*\*/.test(worker)) fails.push("worker still has markdown bold");
    if (/ced9811405e4b9f01b2ee368cb3cc1fa45742696/i.test(worker))
      fails.push("worker kept full SHA");
    if (!/ced9811/i.test(worker)) fails.push("worker missing short SHA");
    if (/c35a2e43-1a3f-4538-8886-9c6f1fab3302/i.test(opus)) fails.push("opus kept full UUID");
    if (/^\s*delegates/i.test(explorer)) fails.push("explorer kept delegates prefix");
    if (worker.length > 80) fails.push("worker status still too long: " + worker.length);
    return { ok: fails.length === 0, fails, worker, opus, explorer };
  });
  if (!pretty.ok) {
    errors.push(
      "prettyStatusText: " +
        ((pretty.fails && pretty.fails.join("; ")) || pretty.reason || "failed")
    );
  }
  if (ui.runs === "0") errors.push("Demo daily runs still 0");
  if (ui.tokens === "0") errors.push("Demo daily tokens still 0");
  if (!ui.fastest || ui.fastest === "n/a") errors.push("Demo fastest agent missing");

  const demoTokensBeforeLive = ui.tokens;

  await page.click("#modeLive");
  await page.waitForFunction(
    () => {
      const hint = document.getElementById("liveHint");
      return hint && !hint.hidden && /Live needs the bridge/i.test(hint.textContent || "");
    },
    undefined,
    { timeout: 4000 }
  );

  const afterLiveSwitch = await page.evaluate(() => {
    const tokens = (document.getElementById("dailyTokens") || {}).textContent || "0";
    const mode =
      window.AgentCards && window.AgentCards.getDailyMode ? window.AgentCards.getDailyMode() : "";
    return { tokens, mode };
  });
  if (afterLiveSwitch.mode !== "live") errors.push("expected daily mode live after Live click");
  if (afterLiveSwitch.tokens !== "0" && demoTokensBeforeLive !== "0") {
    errors.push(
      "Demo daily tokens carried into Live: before=" +
        demoTokensBeforeLive +
        " after=" +
        afterLiveSwitch.tokens
    );
  }

  const liveSum = await page.evaluate(() => {
    const ac = window.AgentCards;
    ac.onModeChange("live");
    ac.addTokens(100);
    ac.addTokens(50);
    var mid = ac.getDailyStats().tokens;
    ac.reset({ keepDaily: true, mode: "live" });
    var end = ac.getDailyStats().tokens;
    return { mid, end };
  });
  if (liveSum.mid !== 150 || liveSum.end !== 150) {
    errors.push(
      "Live daily tokens should sum across sessions (expected 150, got mid=" +
        liveSum.mid +
        " end=" +
        liveSum.end +
        ")"
    );
  }

  await page.click("#modeDemo");
  await page.waitForSelector("#modeDemo.on", { timeout: 3000 });

  await page.click("#demoBtn");
  await page.waitForFunction(
    () => {
      const btn = document.getElementById("demoBtn");
      return btn && (btn.classList.contains("playing") || btn.textContent === "Stop");
    },
    undefined,
    { timeout: 3000 }
  );

  await page.waitForFunction(
    () => {
      const typing = document.querySelector(".agent-avatar.state-typing");
      const active = document.querySelector(".card.active");
      return !!(typing || active);
    },
    undefined,
    { timeout: 8000 }
  );

  await page.waitForFunction(
    () => document.getElementById("card-worker")?.classList.contains("active"),
    undefined,
    { timeout: 15000 }
  );
  await page.waitForFunction(
    () => !document.getElementById("card-worker")?.classList.contains("active"),
    undefined,
    { timeout: 25000 }
  );
  const avatarPolicy = await page.evaluate(() => {
    const ac = window.AgentCards;
    if (!ac || typeof ac.setStatus !== "function")
      return { ok: false, reason: "missing setStatus" };
    ac.setStatus("advisor", "Reviewing plan", "");
    const av = document.querySelector('.agent-avatar[data-avatar="advisor"]');
    const avatars = Array.from(document.querySelectorAll(".agent-avatar"));
    const thinkingClass = avatars.some((el) => el.classList.contains("state-thinking"));
    const typingAvatars = avatars.filter((el) => el.classList.contains("state-typing"));
    const awakeWhileTyping =
      typingAvatars.length === 0 ||
      typingAvatars.every((el) => {
        const eyes = el.querySelectorAll(".block-agent-eye");
        if (eyes.length < 2) return false;
        return Array.from(eyes).every((eye) => {
          const attrW = parseFloat(eye.getAttribute("width") || "");
          const attrH = parseFloat(eye.getAttribute("height") || "");
          if (attrW >= 3 && attrH >= 3) return true;
          const st = getComputedStyle(eye);
          const w = Math.max(parseFloat(st.width) || 0, parseFloat(st.minWidth) || 0);
          const h = Math.max(parseFloat(st.height) || 0, parseFloat(st.minHeight) || 0);
          return w >= 4 && h >= 4;
        });
      });
    return {
      ok: true,
      reviewingIsTyping: !!(av && av.classList.contains("state-typing")),
      thinkingClass,
      awakeWhileTyping
    };
  });
  if (!avatarPolicy.ok) errors.push(avatarPolicy.reason);
  else {
    if (!avatarPolicy.reviewingIsTyping) {
      errors.push("Reviewing/Analyzing status should set advisor avatar to state-typing");
    }
    if (avatarPolicy.thinkingClass) {
      errors.push("state-thinking must not appear on station avatars");
    }
    if (!avatarPolicy.awakeWhileTyping) {
      errors.push("state-typing avatars must keep open eye dots");
    }
  }

  const cardsCssSource = fs.readFileSync(CARDS_CSS, "utf8");
  if (/\.state-thinking/.test(cardsCssSource)) {
    errors.push("cards.css must not define .state-thinking squint rules");
  }
  if (!/prefers-reduced-motion:\s*reduce/.test(cardsCssSource)) {
    errors.push("cards.css missing prefers-reduced-motion rules");
  }

  const badgeLeaks = await page.evaluate(() => {
    const meters = Array.from(document.querySelectorAll(".privacy-meter"));
    return meters.some((el) => /\.env|id_rsa|credentials|secrets/i.test(el.textContent || ""));
  });
  if (badgeLeaks) errors.push("privacy meter leaked a sensitive path string");

  finalizeErrors();
  await page.close();

  if (failedRequests.length) {
    errors.push("failed requests:\n  " + failedRequests.join("\n  "));
  }
  return errors;
}

/**
 * Alert snooze must silence workshop audio (and the alert action must flip to Un-snooze).
 * app.js reads the sound preference once at load, so seed "sound on" via addInitScript.
 */
async function smokeSnoozeSoundSuppression(browser) {
  const { port } = await startBridgeForSmoke();
  const page = await newCursorPage(browser);
  const errors = [];
  try {
    await page.addInitScript(() => {
      try {
        localStorage.setItem("workshopSound", "on");
      } catch (_) {}
    });
    await page.goto(`http://127.0.0.1:${port}/`, {
      waitUntil: "domcontentloaded",
      timeout: 15000
    });
    await page.waitForFunction(
      () => {
        const h = window.__cursorAgentsDashTest;
        return h && typeof h.isSoundSuppressed === "function";
      },
      undefined,
      { timeout: 10000 }
    );

    const probe = await page.evaluate(() => {
      const h = window.__cursorAgentsDashTest;
      const results = {};
      results.clear = h.isSoundSuppressed();
      localStorage.setItem(h.snoozeKey, "indefinite");
      results.snoozed = h.isSoundSuppressed();
      localStorage.removeItem(h.snoozeKey);
      results.restored = h.isSoundSuppressed();
      return { key: h.snoozeKey, results };
    });

    if (probe.key !== "ca.alerts.snoozeUntil") {
      errors.push("snooze key drifted from alerts.js: " + probe.key);
    }
    if (probe.results.clear !== false) {
      errors.push("sound must not be suppressed before snooze");
    }
    if (probe.results.snoozed !== true) {
      errors.push("indefinite snooze must suppress workshop audio");
    }
    if (probe.results.restored !== false) {
      errors.push("audio must resume after un-snooze");
    }

    const labels = await page.evaluate(() => {
      const btn = document.getElementById("alertSnooze");
      const read = () => (btn ? btn.textContent.trim() : "");
      const before = read();
      window.AlertCenter.toggleSnooze();
      const snoozed = read();
      window.AlertCenter.toggleSnooze();
      const restored = read();
      return { before, snoozed, restored };
    });
    if (
      labels.before !== "Snooze" ||
      labels.snoozed !== "Un-snooze" ||
      labels.restored !== "Snooze"
    ) {
      errors.push("alert snooze toggle labels wrong: " + JSON.stringify(labels));
    }
  } finally {
    errors.push(
      ...(await runCleanup([() => page.close(), stopBridgeForSmoke])).map((e) => "cleanup: " + e)
    );
  }
  return errors;
}

/**
 * Claude Code failed rows play the error sound at the real call site (applyLiveEvent): once per
 * id, never for replay, backlog, stopped or Cursor-shaped rows; the status line turns "err".
 */
async function smokeClaudeErrorSound(browser) {
  const { port } = await startBridgeForSmoke();
  const page = await newCursorPage(browser);
  const errors = [];
  try {
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.waitForFunction(
      () => document.getElementById("demoBtn")?.classList.contains("live-connected"),
      undefined,
      { timeout: 12000 }
    );
    await page.waitForTimeout(800); // let the connect backlog window close
    const r = await page.evaluate(() => {
      const h = window.__cursorAgentsDashTest;
      let plays = 0;
      const realPlay = window.WorkshopSound.play;
      window.WorkshopSound.play = function (name) {
        if (name === "error") plays += 1;
        return realPlay.apply(this, arguments);
      };
      const row = (id, extra) =>
        Object.assign(
          { id, role: "worker", type: "error", kind: "status", message: "Worker finished · x" },
          extra
        );
      const out = {};
      const step = (name, ev) => {
        const before = plays;
        h.applyLiveEvent(ev);
        out[name] = plays - before;
      };
      step("failed", row(93001, { failed: true }));
      out.errLine = !!document.querySelector(".status .err");
      step("failedAgain", row(93001, { failed: true }));
      step("replay", row(93002, { failed: true, replay: true }));
      step("backlog", row(93003, { failed: true, sseBacklog: true }));
      const beforeHist = plays;
      h.applyLiveEvent(row(93007, { failed: true }), { replay: true });
      out.historyReplay = plays - beforeHist;
      step("stopped", row(93004, {}));
      step("cursor", row(93005, { replayError: true }));
      step("child", row(93006, { failed: true, role: "explorer" }));
      window.WorkshopSound.play = realPlay;
      return out;
    });
    const want = {
      failed: 1,
      failedAgain: 0,
      replay: 0,
      historyReplay: 0,
      backlog: 0,
      stopped: 0,
      cursor: 0,
      child: 1
    };
    for (const k of Object.keys(want)) {
      if (r[k] !== want[k]) errors.push(k + ": played " + r[k] + " time(s), want " + want[k]);
    }
    if (!r.errLine) errors.push("a failed row did not paint an err status line");
  } finally {
    errors.push(
      ...(await runCleanup([() => page.close(), stopBridgeForSmoke])).map((e) => "cleanup: " + e)
    );
  }
  return errors;
}

/**
 * Finding 1: a stale bridge must be re-synced from the renderer's persisted snooze
 * on load. A fresh bridge starts unsnoozed; the renderer holds snooze in localStorage
 * and must push it back so desktop toasts stay gated after an app/bridge restart.
 */
async function smokeSnoozeResyncOnLoad(browser) {
  const { port } = await startBridgeForSmoke();
  const page = await newCursorPage(browser);
  const errors = [];
  try {
    await page.addInitScript(() => {
      try {
        localStorage.setItem("ca.alerts.snoozeUntil", "indefinite");
      } catch (_) {}
    });
    await page.goto(`http://127.0.0.1:${port}/`, {
      waitUntil: "domcontentloaded",
      timeout: 15000
    });
    await page.waitForFunction(
      () => window.AlertCenter && typeof window.AlertCenter.isSnoozed === "function",
      undefined,
      { timeout: 10000 }
    );

    const rendererSnoozed = await page.evaluate(() => window.AlertCenter.isSnoozed());
    if (rendererSnoozed !== true) {
      errors.push("renderer should load with snooze active from localStorage");
    }

    let bridgeSnoozed = false;
    for (let i = 0; i < 40; i++) {
      const st = await page.evaluate(async () => {
        const r = await fetch("/api/status", { cache: "no-store" });
        return r.ok ? r.json() : null;
      });
      if (st && st.snoozed === true) {
        bridgeSnoozed = true;
        break;
      }
      await page.waitForTimeout(100);
    }
    if (!bridgeSnoozed) {
      errors.push("bridge snooze must be re-synced from renderer state after load");
    }
  } finally {
    errors.push(
      ...(await runCleanup([() => page.close(), stopBridgeForSmoke])).map((e) => "cleanup: " + e)
    );
  }
  return errors;
}

/* #49 lanes: a Claude Code usage row with a lane reaches the Bill through app.js (the forwarding line). */
async function smokeLaneReachesBill(browser) {
  const { port } = await startBridgeForSmoke();
  const page = await newCursorPage(browser);
  const errors = [];
  try {
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.waitForFunction(
      () => document.getElementById("demoBtn")?.classList.contains("live-connected"),
      undefined,
      { timeout: 12000 }
    );
    const r = await page.evaluate(() => {
      const h = window.__cursorAgentsDashTest;
      if (!h) return null;
      h.applyLiveEvent({
        id: 92001,
        role: "worker",
        message: "lane row",
        usage: { model: "opus", role: "worker", in: 1000, out: 10, lane: "subagent:1" }
      });
      return Array.from(document.querySelectorAll("tr.bill-lane"), (tr) =>
        tr.children[0] ? tr.children[0].textContent : ""
      );
    });
    if (!r) errors.push("missing hooks");
    else if (r.indexOf("worker 1") < 0)
      errors.push(
        "the Bill has no worker 1 lane row after a laned usage row: " + JSON.stringify(r)
      );
  } finally {
    errors.push(
      ...(await runCleanup([() => page.close(), stopBridgeForSmoke])).map((e) => "cleanup: " + e)
    );
  }
  return errors;
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const all = [];
  const closeErrors = [];
  try {
    all.push(...(await smokeCardsDemo(browser)).map((e) => "[demo file] " + e));
    all.push(...(await smokeBrokenCardsAssetFails(browser)).map((e) => "[cards 404] " + e));
    all.push(...(await smokeDisallowedApiErrorFails(browser)).map((e) => "[api error] " + e));
    all.push(...(await smokeLiveReconnectDedupe(browser)).map((e) => "[live dedupe] " + e));
    all.push(...(await smokeLiveDailyEventDedupe(browser)).map((e) => "[daily dedupe] " + e));
    all.push(
      ...(await smokeBridgeReplayRowsSkipDaily(browser)).map((e) => "[bridge replay daily] " + e)
    );
    all.push(
      ...(await smokeBridgeReplayRowsSkipShipAndTiming(browser)).map(
        (e) => "[bridge replay ship/timing] " + e
      )
    );
    all.push(
      ...(await smokeLiveReplaySkipsFastestTiming(browser)).map((e) => "[fastest replay] " + e)
    );
    all.push(...(await smokeDemoUsageGrandTotal(browser)).map((e) => "[demo usage total] " + e));
    all.push(...(await smokeSnoozeSoundSuppression(browser)).map((e) => "[snooze sound] " + e));
    all.push(...(await smokeSnoozeResyncOnLoad(browser)).map((e) => "[snooze resync] " + e));
    all.push(...(await smokeClaudeErrorSound(browser)).map((e) => "[claude error sound] " + e));
    all.push(...(await smokeLaneReachesBill(browser)).map((e) => "[bill lane] " + e));
  } finally {
    // the collected failures print first: no body or cleanup error may hide them
    if (all.length) console.error("Cards smoke failed:\n- " + all.join("\n- "));
    closeErrors.push(...(await runCleanup([() => browser.close()])));
  }

  if (all.length || closeErrors.length) process.exit(1);
  console.log(
    "Cards smoke OK · privacy, daily stats, Live dedupe, fastest replay, demo usage total, snooze sound, Insights guard"
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
