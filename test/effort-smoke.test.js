/**
 * Browser smoke for the real effort on the five cards and the HUD chip: a real bridge with a
 * planted Claude Code home and Chromium. Live connect (hello), an effort-only change, History
 * replay, a new session, Cursor, Demo, and the card head at the narrowest window width. All is
 * read through the DOM. The browser profile, the planted home and the event log live under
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

const SCRATCH = mkTmp("effort-smoke-");
const HOME = path.join(SCRATCH, "home");
const PROFILE = path.join(SCRATCH, "profile");
const LOG_DIR = path.join(SCRATCH, "app-data");
const PROJECT = path.join(HOME, ".claude", "projects", "enc-demo");

const SLOTS = ["opus", "advisor", "worker", "explorer", "researcher"];
const NONE = "–";
/* A valid word of the longest length: shown as text, next to the scout pill. */
const LONG = "abcdefghijkl";
/* electron/main.js minWidth, and a usual desktop width. */
const WIDTHS = [720, 1280];
const WAIT = 20000;

/** A parsed line with its own time and, for a child, the sidechain fields. */
function stamped(line, ms, extra) {
  return JSON.stringify({ ...JSON.parse(line), timestamp: new Date(ms).toISOString(), ...extra });
}

const append = (file, lines) => fs.appendFileSync(file, lines.join("\n") + "\n");

/** An assistant line with no content: it carries an effort and makes no row. */
const effortOnly = (effort, extra) =>
  stamped(
    L.assistant([], { effort, usage: { input_tokens: 0, output_tokens: 0 } }),
    Date.now(),
    extra
  );

const childFile = (session, agentId) =>
  path.join(PROJECT, session, "subagents", "agent-" + agentId + ".jsonl");

/**
 * A session with one finished subagent per entry of `children` ([agentType, effort]) and
 * `reads` Lead rows without an effort after the first one, which carries `lead`. With `busy`,
 * the first child also has that many rows and the Lead acts after them: the newest row is then
 * the Lead's, while the last one read is a child's.
 */
function plant(name, startMs, lead, children, reads, busy = 0) {
  let t = startMs;
  const at = (line, extra) => stamped(line, (t += 100), extra);
  const read = (i, opts) =>
    at(L.assistant([L.toolUse(`toolu_${name}_r${i}`, "Read", { file_path: "a.txt" })], opts));
  const lines = [
    at(JSON.stringify({ type: "user", cwd: "/srv/proj-demo", sessionId: L.SESSION })),
    at(L.userTurn("start")),
    read("first", { effort: lead })
  ];
  children.forEach(([type, effort], i) => {
    const agentId = name + "a" + i;
    const toolUseId = `toolu_${name}_${i}`;
    lines.push(at(L.assistant([L.agentCall(toolUseId, type, "sonnet")])));
    lines.push(at(L.agentResult(toolUseId, agentId)));
    const file = childFile(name, agentId);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const side = { isSidechain: true, agentId };
    append(file, [
      at(L.userTurn("child"), side),
      at(L.assistant([{ type: "text", text: "x" }], { effort }), side),
      ...Array.from({ length: i ? 0 : busy }, (_x, n) => {
        const call = L.toolUse(`toolu_${name}_c${n}`, "Read", { file_path: "a.txt" });
        return at(L.assistant([call]), side);
      })
    ]);
    fs.writeFileSync(
      file.replace(/jsonl$/, "meta.json"),
      JSON.stringify({ agentType: type, toolUseId })
    );
  });
  for (let i = 0; i < reads; i++) lines.push(read(i));
  children.forEach((_child, i) =>
    lines.push(at(L.notification(`toolu_${name}_${i}`, name + "a" + i, "completed")))
  );
  if (busy) lines.push(read("last"));
  const file = path.join(PROJECT, name + ".jsonl");
  fs.mkdirSync(PROJECT, { recursive: true });
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return file;
}

/** The words, lit bars and tooltips of the five cards and the chip, as the page shows them. */
function readEffort(page) {
  return page.evaluate((slots) => {
    const tipOf = (el) => ({
      tip: el.getAttribute("data-tip"),
      detail: el.getAttribute("data-tip-detail")
    });
    const cards = {};
    for (const slot of slots) {
      const box = document.querySelector("#card-" + slot + " .effort");
      const bars = [...box.querySelectorAll(".effort-bars span")];
      cards[slot] = {
        word: box.querySelector(".effort-word").textContent,
        lit: bars.filter((b) => getComputedStyle(b).backgroundColor !== "rgba(255, 255, 255, 0.08)")
          .length,
        ...tipOf(box)
      };
    }
    const chip = document.getElementById("hudEffort");
    return { cards, chip: { word: chip.textContent, ...tipOf(chip.parentElement) } };
  }, SLOTS);
}

async function main() {
  const errors = [];
  const closeErrors = [];
  const now = Date.now();
  const older = plant("older", now - 24 * 3600 * 1000, "medium", [["worker", "max"]], 0);
  fs.utimesSync(older, (now - 24 * 3600 * 1000) / 1000, (now - 24 * 3600 * 1000) / 1000);
  const live = plant(
    "live",
    now - 3600 * 1000,
    "xhigh",
    [
      ["worker", "low"],
      ["researcher", LONG]
    ],
    45,
    45
  );
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.mkdirSync(PROFILE, { recursive: true });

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
  let ctx = null;
  try {
    const api = async (p) => (await fetch(`http://127.0.0.1:${port}${p}`)).json();
    /* The bridge has read everything before the page connects: only hello can tell the Lead's. */
    const until = async (fn, what) => {
      const end = Date.now() + WAIT;
      while (!(await fn())) {
        if (Date.now() > end) throw new Error("timed out: " + what);
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    const bridgeEfforts = async () => (await api("/api/status")).efforts || {};
    await until(async () => {
      const e = await bridgeEfforts();
      const events = (await api("/api/events")).events;
      return e.opus === "xhigh" && e.worker === "low" && e.explorer === LONG && events.length > 45;
    }, "the bridge to read the live session");

    ctx = await chromium.launchPersistentContext(PROFILE, {
      env: { ...process.env, TEMP: tmp, TMP: tmp },
      viewport: { width: 1280, height: 900 }
    });
    const page = ctx.pages()[0] || (await ctx.newPage());
    page.on("pageerror", (e) => errors.push("page error: " + e.message));
    /* Keeps the page's stream, and counts its rows and models events. */
    await page.addInitScript(() => {
      window.__models = [];
      window.__rows = 0;
      const Real = window.EventSource;
      window.EventSource = class extends Real {
        constructor(...args) {
          super(...args);
          window.__es = this;
          this.addEventListener("models", (e) => window.__models.push(String(e.data)));
          this.addEventListener("message", () => window.__rows++);
        }
      };
    });

    /* The bridge resets the page before it answers a switch: the buttons stay busy until then. */
    const switched = () =>
      page.waitForFunction(
        () => !document.querySelector("#sourceClaude[aria-disabled], #sourceCursor[aria-disabled]"),
        null,
        { timeout: WAIT }
      );

    const chipWords = [];
    /** Waits until words (cards, then chip) read `want`, then checks bars against the words. */
    const expect = async (what, want) => {
      try {
        await page.waitForFunction(
          ([slots, w]) =>
            slots.every(
              (s, i) => document.querySelector("#card-" + s + " .effort-word").textContent === w[i]
            ) && document.getElementById("hudEffort").textContent === w[5],
          [SLOTS, want],
          { timeout: WAIT }
        );
      } catch (_e) {
        const got = await readEffort(page);
        const words = SLOTS.map((s) => got.cards[s].word).concat(got.chip.word);
        throw new Error(`${what}: want ${want.join(" ")}, got ${words.join(" ")}`);
      }
      const got = await readEffort(page);
      chipWords.push(got.chip.word);
      const BARS = { low: 1, medium: 3, high: 4, xhigh: 5, max: 6 };
      SLOTS.forEach((s) => {
        const c = got.cards[s];
        if (c.lit !== (BARS[c.word] || 0))
          errors.push(`${what}: ${s} "${c.word}" has ${c.lit} lit bars`);
      });
      return got;
    };
    const tips = (what, got, pattern) => {
      for (const [name, v] of [...Object.entries(got.cards), ["chip", got.chip]]) {
        if (!pattern.test(v.detail || "") || !(v.tip || "").includes(v.word))
          errors.push(`${what}: ${name} tooltip ${v.tip} / ${v.detail}`);
      }
    };
    /** The card head at both widths: nothing overlaps or leaves its card. */
    const fits = async (what) => {
      /* The cards live in the Stations drawer. */
      await page.click("#drawerStations > summary");
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        const bad = await page.evaluate((slots) => {
          const out = [];
          for (const slot of slots) {
            const card = document.getElementById("card-" + slot);
            const c = card.getBoundingClientRect();
            if (!c.width) out.push(slot + ": the card is not on screen");
            const kids = [...card.querySelectorAll(".card-head > div:first-child > div")];
            kids.push(...card.querySelectorAll(".card-head .effort, .card-head .readonly-pill"));
            const boxes = kids
              .map((k) => ({ name: k.className, r: k.getBoundingClientRect() }))
              .filter((b) => b.r.width > 0);
            boxes.forEach((a, i) => {
              if (a.r.left < c.left - 0.5 || a.r.right > c.right + 0.5)
                out.push(slot + ": " + a.name + " leaves the card");
              boxes.slice(i + 1).forEach((b) => {
                const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
                const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
                if (x > 0.5 && y > 0.5) out.push(slot + ": " + a.name + " overlaps " + b.name);
              });
            });
          }
          return out;
        }, SLOTS);
        bad.forEach((m) => errors.push(`${what} at ${width}px: ${m}`));
      }
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.click("#drawerStations > summary");
    };

    // ---- a. Live connect: hello supplies the Lead's effort, the planner has none ----
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded", timeout: WAIT });
    const rows = (await api("/api/events")).events;
    const acting = rows.filter((e) => e.source !== "bridge" && e.actor !== "none");
    const acted = acting.reduce((a, b) => (Date.parse(b.iso) >= Date.parse(a.iso) ? b : a));
    if (rows.slice(-40).some((e) => e.effort === "xhigh"))
      errors.push("setup: the Lead's effort is still in the connect backlog");
    const roleWord = { parent: "xhigh", worker: "low", researcher: LONG, explorer: LONG };
    const actorWord = roleWord[acted.actor === "parent" ? "parent" : acted.role];
    /* Every backlog row moves the chip: all of them must be in before it is judged. */
    await page.waitForFunction((n) => window.__rows >= n, Math.min(40, rows.length), {
      timeout: WAIT
    });
    const first = await expect("connect", ["xhigh", NONE, "low", LONG, NONE, actorWord]);
    tips("connect (known)", { cards: { opus: first.cards.opus }, chip: first.chip }, /newest/);
    if (!/No effort recorded yet/.test(first.cards.advisor.detail))
      errors.push("planner tooltip: " + first.cards.advisor.detail);

    /* One evaluate, restored before it returns: no repaint can run in between. */
    const painted = await page.evaluate((slots) => {
      const out = {};
      for (const slot of slots) {
        const bars = document.querySelector("#card-" + slot + " .effort-bars");
        const was = bars.getAttribute("data-level");
        out[slot] = {};
        for (const level of ["low", "medium", "high", "xhigh", "max"]) {
          bars.setAttribute("data-level", level);
          out[slot][level] = [...bars.querySelectorAll("span")].map(
            (b) => getComputedStyle(b).backgroundColor
          );
        }
        if (was === null) bars.removeAttribute("data-level");
        else bars.setAttribute("data-level", was);
      }
      return out;
    }, SLOTS);
    /* Lit from the left, cool to hot, the same on every card. */
    const LEVELS = {
      low: [1, "rgb(79, 107, 255)"],
      medium: [3, "rgb(20, 232, 166)"],
      high: [4, "rgb(255, 225, 26)"],
      xhigh: [5, "rgb(255, 106, 19)"],
      max: [6, "rgb(255, 31, 75)"]
    };
    for (const [level, [count, color]] of Object.entries(LEVELS)) {
      const want = Array.from({ length: 6 }, (_, i) =>
        i < count ? color : "rgba(255, 255, 255, 0.08)"
      );
      for (const s of SLOTS) {
        if (painted[s][level].join() !== want.join())
          errors.push(`bar colors: ${s} ${level} is ${painted[s][level].join(" / ")}`);
      }
    }

    // a row's own effort is not a Live source: the bridge's map stays
    await page.evaluate(() =>
      window.__cursorAgentsDashTest.applyLiveEvent({
        role: "parent",
        effort: "low",
        message: "row"
      })
    );
    await expect("a row with another effort", ["xhigh", NONE, "low", LONG, NONE, "xhigh"]);

    // ---- b. a line that changes only the effort ----
    const workerFile = childFile("live", "livea0");
    const side = { isSidechain: true, agentId: "livea0" };
    append(workerFile, [
      stamped(L.assistant([{ type: "text", text: "x" }], { effort: "low" }), Date.now(), side)
    ]);
    await expect("the worker acts", ["xhigh", NONE, "low", LONG, NONE, "low"]);
    const rowsBefore = (await api("/api/events")).events.length;
    append(workerFile, [effortOnly("medium", side)]);
    await expect("effort only", ["xhigh", NONE, "medium", LONG, NONE, "medium"]);
    if ((await api("/api/events")).events.length !== rowsBefore)
      errors.push("setup: the effort-only line made a row");
    await fits("medium and a 12-letter word");

    // ---- c. History replay of the older session ----
    await page.click("#viewHistory");
    await page.waitForFunction(
      () => document.getElementById("claudeHistorySession").options.length === 3,
      null,
      { timeout: WAIT }
    );
    const olderId = await page.evaluate(
      () => document.getElementById("claudeHistorySession").options[2].value
    );
    const events = (await api("/api/claude/session?id=" + encodeURIComponent(olderId))).events;
    await page.selectOption("#claudeHistorySession", olderId);
    /* The Play button is there before the session is: Play on an empty one does nothing. */
    await page.waitForFunction(
      (n) => {
        const meta = document.querySelector("#historyReplayHost [data-scrubber-meta]");
        return !!meta && meta.textContent.endsWith("/ " + n);
      },
      events.length,
      { timeout: WAIT }
    );
    await page.click("#historyReplayHost [data-replay-play]");
    await page.waitForFunction(() => window.__cursorAgentsDashTest.isReplaySessionActive(), null, {
      timeout: WAIT
    });
    await page.click("#historyReplayHost [data-replay-pause]");
    const seek = (index) =>
      page.evaluate(
        ([evs, i]) => window.__cursorAgentsDashTest.replaySeek(evs, i, "scrub"),
        [events, index]
      );
    const dashes = [NONE, NONE, NONE, NONE, NONE, NONE];
    await seek(0);
    await expect("replay start", dashes);
    await seek(events.length - 1);
    const lastActed = events.filter((e) => e.source !== "bridge" && e.actor !== "none").pop();
    const replayed = [
      "medium",
      NONE,
      "max",
      NONE,
      NONE,
      lastActed.actor !== "parent" && lastActed.role === "worker" ? "max" : "medium"
    ];
    await expect("replay end", replayed);
    await seek(0);
    await expect("scrubbed back", dashes);
    await seek(events.length - 1);
    await expect("replay end again", replayed);
    const seenModels = await page.evaluate(() => window.__models.length);
    append(live, [effortOnly("max")]);
    await page.waitForFunction(
      (n) => window.__models.slice(n).some((m) => /"opus":"max"/.test(m)),
      seenModels,
      { timeout: WAIT }
    );
    await expect("a Live change during the replay", replayed);
    await page.click("#viewStage");
    await expect("after the replay", ["max", NONE, "medium", LONG, NONE, "medium"]);

    // ---- d. a new session ----
    const modelsBefore = await page.evaluate(() => window.__models.length);
    const newer = plant("next", Date.now(), "low", [["planner", "xhigh"]], 0);
    fs.utimesSync(newer, Date.now() / 1000 + 60, Date.now() / 1000 + 60);
    await until(async () => (await bridgeEfforts()).advisor === "xhigh", "the new session");
    const nextRows = (await api("/api/events")).events;
    const nextActed = nextRows.filter((e) => e.source !== "bridge" && e.actor !== "none").pop();
    const nextWord = nextActed.actor !== "parent" && nextActed.role === "advisor" ? "xhigh" : "low";
    const fresh = ["low", "xhigh", NONE, NONE, NONE, nextWord];
    /* models follows the new session's rows, so the chip has stopped moving */
    await page.waitForFunction(
      (n) => window.__models.slice(n).some((m) => /"advisor":"xhigh"/.test(m)),
      modelsBefore,
      { timeout: WAIT }
    );
    await expect("new session", fresh);

    // a reset drops the old efforts at once, before any models event
    const atReset = await page.evaluate((slots) => {
      const data = JSON.stringify({ ok: true, source: "claude-code" });
      window.__es.dispatchEvent(new MessageEvent("reset", { data }));
      return slots
        .map((s) => document.querySelector("#card-" + s + " .effort-word").textContent)
        .concat(document.getElementById("hudEffort").textContent);
    }, SLOTS);
    if (atReset.join() !== dashes.join()) errors.push("on reset: " + atReset.join(" "));
    await page.reload({ waitUntil: "domcontentloaded", timeout: WAIT });
    await expect("reloaded", fresh);

    // ---- e. Cursor and back; first as a bridge reporting Cursor shows it, with no restart ----
    await page.evaluate(() => window.WorkshopSource.applySource("cursor"));
    tips("Cursor shown", await expect("Cursor shown", dashes), /do not record/);
    await page.evaluate(() => window.WorkshopSource.applySource("claude-code"));
    await expect("Claude Code shown", fresh);
    await page.click("#sourceCursor", { force: true });
    await switched();
    await page.waitForFunction(
      () => document.getElementById("hudSourceValue").textContent === "Cursor",
      null,
      { timeout: WAIT }
    );
    tips("Cursor", await expect("Cursor", dashes), /do not record/);
    await page.click("#sourceClaude", { force: true });
    await switched();
    await expect("back from Cursor", fresh);

    // ---- f. Demo ----
    await page.click("#modeDemo");
    const samples = ["high", "high", "medium", "low", "low"];
    tips("Demo", await expect("Demo before Play", [...samples, NONE]), /sample/);
    /* The Demo moves on by itself: record what the chip reads instead of polling it. */
    await page.evaluate(() => {
      const chip = document.getElementById("hudEffort");
      const box = chip.parentElement;
      const now = () => ({
        word: chip.textContent,
        tip: box.getAttribute("data-tip"),
        detail: box.getAttribute("data-tip-detail")
      });
      let last = JSON.stringify(now());
      window.__chip = [];
      new MutationObserver(() => {
        const next = now();
        if (JSON.stringify(next) !== last) window.__chip.push(next);
        last = JSON.stringify(next);
      }).observe(box, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    await page.click("#demoBtn");
    await page.waitForFunction(
      () => {
        const words = window.__chip.map((c) => c.word);
        const high = words.indexOf("high");
        return high >= 0 && words.slice(high).some((w) => w === "medium" || w === "low");
      },
      null,
      { timeout: WAIT }
    );
    const recorded = await page.evaluate(() => window.__chip.slice());
    if (recorded[0].word !== samples[0]) errors.push("Demo first step: " + recorded[0].word);
    for (const chip of recorded) {
      chipWords.push(chip.word);
      if (!samples.includes(chip.word)) errors.push("Demo chip read " + chip.word);
      tips("Demo step", { cards: {}, chip }, /sample/);
    }
    const playing = await readEffort(page);
    const shown = SLOTS.map((s) => playing.cards[s].word).join();
    if (shown !== samples.join()) errors.push("Demo cards while playing: " + shown);
    await page.click("#modeLive");
    await expect("back to Live", fresh);

    // g. the old chip words never showed
    const old = chipWords.filter((w) => ["mixed", "live", "done"].includes(w));
    if (old.length) errors.push("the chip read " + old.join(","));
  } catch (e) {
    errors.push(e.message);
  } finally {
    try {
      if (ctx) await ctx.close();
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
    if (errors.length) console.error("effort-smoke FAILED:\n - " + errors.join("\n - "));
    for (const e of closeErrors) console.error("cleanup:", e);
  }
  if (errors.length || closeErrors.length) process.exit(1);
  console.log("effort-smoke OK · cards and chip show each agent's effort in every mode");
}

main().catch((err) => {
  console.error(err);
  const rmError = rmTmpAll([SCRATCH]); // a failed setup never reached the run's own cleanup
  if (rmError) console.error("cleanup:", rmError);
  process.exit(1);
});
