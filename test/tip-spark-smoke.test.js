/**
 * Tip spark position (#54): while tip-pop runs, the spark must stay at its
 * home position on the stage, not jump to the SVG origin.
 * - motion allowed: pause the pop animation at ~30% and compare the spark's
 *   on-screen centre with its home point
 * - reduced motion: no animation, the spark sits at its home point
 */
"use strict";

process.env.BRIDGE_TEST = "1";

const path = require("path");
const { pathToFileURL } = require("url");
const { chromium } = require("playwright");
const { mkTmp, rmTmp, rmTmpAll, runCleanup } = require("./helpers/tmp");

const ROOT = path.resolve(__dirname, "..");
const HTML = path.join(ROOT, "model-routing-dashboard.html");
const FILE_URL = pathToFileURL(HTML).href;

/* Browser temp and profile output stay inside the project (.scratch/test-tmp/). */
const SCRATCH = mkTmp("tip-spark-smoke-");
process.env.TEMP = SCRATCH;
process.env.TMP = SCRATCH;
process.env.TMPDIR = SCRATCH;

// close and cleanup errors; any of them fails the run at the end of main()
const closeErrors = [];

/** Runs in the page: catches the first spark, pauses it near 30%, reports offsets. */
function probeSpark(mode) {
  return new Promise(function (resolve) {
    var layer = document.getElementById("sparksLayer");
    if (!layer) return resolve({ error: "no sparksLayer" });
    var done = false;
    function finish(spark) {
      if (done) return;
      done = true;
      observer.disconnect();
      var anims = spark.getAnimations ? spark.getAnimations() : [];
      var pop = anims.find(function (a) {
        return a.animationName === "tip-pop";
      });
      var duration = 650;
      if (pop && mode === "motion") {
        pop.pause();
        pop.currentTime = duration * 0.3;
      }
      /* Home point: sum of translate(x y) attributes from the spark up to the layer. */
      var hx = 0;
      var hy = 0;
      for (var n = spark; n && n !== layer; n = n.parentNode) {
        var t = n.getAttribute && n.getAttribute("transform");
        var m = t && /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)\s*\)/.exec(t);
        if (m) {
          hx += parseFloat(m[1]);
          hy += parseFloat(m[2]);
        }
      }
      /* Home centre of the group sits about 6 units above its anchor (circle + text). */
      var ctm = layer.getScreenCTM();
      var pt = layer.ownerSVGElement.createSVGPoint();
      pt.x = hx;
      pt.y = hy - 6;
      var home = pt.matrixTransform(ctm);
      var r = spark.getBoundingClientRect();
      resolve({
        animations: anims.length,
        popAnimations: pop ? 1 : 0,
        centreX: r.left + r.width / 2,
        centreY: r.top + r.height / 2,
        homeX: home.x,
        homeY: home.y,
        dx: r.left + r.width / 2 - home.x,
        dy: r.top + r.height / 2 - home.y
      });
    }
    var observer = new MutationObserver(function (muts) {
      muts.forEach(function (m) {
        m.addedNodes.forEach(function (node) {
          if (node.nodeType !== 1) return;
          var el =
            node.classList && node.classList.contains("tip-spark")
              ? node
              : node.querySelector && node.querySelector(".tip-spark");
          if (el) finish(el);
        });
      });
    });
    observer.observe(layer, { childList: true, subtree: true });
    window.__sparkProbeCancel = function () {
      observer.disconnect();
    };
  });
}

async function runCase(browser, mode) {
  const context = await browser.newContext({
    reducedMotion: mode === "motion" ? "no-preference" : "reduce",
    viewport: { width: 1400, height: 900 }
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  try {
    await page.goto(FILE_URL, { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.waitForSelector("#demoBtn", { timeout: 5000 });
    const probe = page.evaluate(probeSpark, mode);
    await page.click("#demoBtn");
    let timer;
    const noSpark = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ error: "no spark within 20 s" }), 20000);
    });
    const result = await Promise.race([probe, noSpark]).finally(() => clearTimeout(timer));
    if (result.error) errors.push(mode + ": " + result.error);
    else {
      if (mode === "motion" && result.popAnimations !== 1) {
        errors.push("motion: no tip-pop animation on the spark");
      }
      const off = Math.hypot(result.dx, result.dy);
      if (off > 12) {
        errors.push(
          mode +
            ": spark centre (" +
            result.centreX.toFixed(1) +
            ", " +
            result.centreY.toFixed(1) +
            ") is " +
            off.toFixed(1) +
            " px from home (" +
            result.homeX.toFixed(1) +
            ", " +
            result.homeY.toFixed(1) +
            ")"
        );
      }
      console.log(mode + ": offset " + off.toFixed(1) + " px, animations " + result.animations);
    }
  } finally {
    await page
      .evaluate(() => window.__sparkProbeCancel && window.__sparkProbeCancel())
      .catch(() => {});
    closeErrors.push(...(await runCleanup([() => context.close()])));
  }
  return errors;
}

/** Runs in the page: what each kind of row puts on the stage, read right after the row. */
function probeActions() {
  const api = window.__cursorAgentsDashTest;
  const sparks = document.getElementById("sparksLayer");
  const crates = document.getElementById("cratesLayer");
  const sonnet = { model: "sonnet", role: "parent", in: 100, out: 10 };
  const handoff = {
    role: "worker",
    kind: "delegates",
    message: "delegates · worker · task text",
    active: ["worker"],
    route: "delegates",
    routeTo: "worker"
  };
  const thinking = { role: "worker", kind: "status", message: "thinking", active: ["worker"] };
  const rows = {
    leadUsage: {
      role: "parent",
      kind: "message",
      message: "reply",
      active: ["opus"],
      usage: sonnet
    },
    workerNoUsage: thinking,
    leadTool: {
      role: "parent",
      kind: "status",
      message: "read · a.js",
      active: ["opus"],
      activity: { kind: "read", path: "a.js", detail: "" }
    },
    bridgeLine: { role: "parent", message: "bridge online", active: [], source: "bridge" },
    catchUp: Object.assign({}, thinking, { active: [], replay: true }),
    prompt: {
      role: "parent",
      kind: "message",
      message: "task / turn · task text",
      active: ["opus"],
      usage: sonnet,
      actor: "none"
    },
    spawned: Object.assign({}, handoff, {
      message: "spawned · task text",
      usage: Object.assign({}, sonnet, { role: "worker" }),
      actor: "none"
    }),
    cursorHandoff: Object.assign({}, handoff, { usage: sonnet, actor: "parent" }),
    cursorHandoffNoUsage: Object.assign({}, handoff, { usage: null, actor: "parent" }),
    claudeHandoff: Object.assign({}, handoff, { role: "parent", type: "spawn" }),
    finished: {
      role: "worker",
      kind: "status",
      type: "done",
      message: "Worker finished · completed",
      active: ["worker"]
    },
    replayUsage: Object.assign({}, thinking, {
      usage: Object.assign({}, sonnet, { role: "worker" })
    }),
    replayNoUsage: thinking,
    unknownActor: Object.assign({}, thinking, { actor: "other" })
  };
  const out = {};
  Object.keys(rows).forEach(function (name) {
    sparks.innerHTML = "";
    crates.innerHTML = "";
    document.querySelectorAll(".route-token").forEach((el) => el.remove());
    const before = api.demoUsageTokenTotal();
    api.applyLiveEvent(Object.assign({ source: "session", ts: "12:00:00" }, rows[name]), {
      replay: name.indexOf("replay") === 0
    });
    out[name] = {
      dots: Array.from(sparks.children).map(function (g) {
        return g.getAttribute("transform") + (g.querySelector("text") ? " $" : "");
      }),
      crates: crates.querySelectorAll(".crate").length,
      tokens: api.demoUsageTokenTotal() - before,
      routes: document.querySelectorAll(".route-token").length
    };
  });
  return out;
}

async function openPage(browser, init) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  if (init) await page.addInitScript(init);
  await page.goto(FILE_URL, { waitUntil: "domcontentloaded", timeout: 15000 });
  await page.waitForFunction(() => !!window.__cursorAgentsDashTest, null, { timeout: 15000 });
  return { context, page };
}

function diff(got, want) {
  return Object.keys(want)
    .filter((k) => JSON.stringify(got[k]) !== JSON.stringify(want[k]))
    .map((k) => k + ": got " + JSON.stringify(got[k]) + ", want " + JSON.stringify(want[k]));
}

async function runActions(browser) {
  const { context, page } = await openPage(browser);
  try {
    const got = await page.evaluate(probeActions);
    const lead = "translate(180 122)";
    const worker = "translate(500 252)";
    const row = (dots, crates, tokens, routes) => ({ dots, crates, tokens, routes: routes || 0 });
    return diff(got, {
      leadUsage: row([lead + " $"], 1, 110),
      workerNoUsage: row([worker], 1, 0),
      leadTool: row([lead], 1, 0),
      bridgeLine: row([], 0, 0),
      catchUp: row([], 0, 0),
      prompt: row([], 0, 110),
      spawned: row([], 0, 110, 1),
      cursorHandoff: row([lead + " $"], 1, 110, 1),
      cursorHandoffNoUsage: row([lead], 1, 0, 1),
      claudeHandoff: row([lead], 1, 0, 1),
      finished: row([worker], 1, 0),
      replayUsage: row([worker + " $"], 0, 110),
      replayNoUsage: row([], 0, 0),
      unknownActor: row([worker], 1, 0)
    });
  } finally {
    closeErrors.push(...(await runCleanup([() => context.close()])));
  }
}

/** Runs before the page's scripts: records every sound cue the page asks for. */
function recordCues() {
  window.__cues = [];
  let sound;
  Object.defineProperty(window, "WorkshopSound", {
    configurable: true,
    get: () => sound,
    set: (v) => {
      sound = v;
      const real = v.play;
      v.play = function (name) {
        window.__cues.push(String(name));
        return real.apply(this, arguments);
      };
    }
  });
}

/* Its own page: crates cleared by an earlier probe keep animating and would still "pop". */
async function runSounds(browser) {
  const { context, page } = await openPage(browser, recordCues);
  try {
    const got = {};
    const cases = {
      quietRow: null,
      usageRow: { model: "sonnet", role: "worker", in: 100, out: 10 }
    };
    for (const name of Object.keys(cases)) {
      const crates = await page.evaluate(
        ([message, usage]) => {
          window.__cues.length = 0;
          window.__cursorAgentsDashTest.applyLiveEvent({
            source: "session",
            ts: "12:00:00",
            role: "worker",
            message,
            active: ["worker"],
            usage
          });
          return document.querySelectorAll("#cratesLayer .crate").length;
        },
        [name, cases[name]]
      );
      await page.waitForFunction(() => !document.querySelector("#cratesLayer .crate"), null, {
        timeout: 20000
      });
      got[name] = { crates, cues: await page.evaluate(() => window.__cues.slice()) };
    }
    return diff(got, {
      quietRow: { crates: 1, cues: [] },
      usageRow: { crates: 1, cues: ["spark"] }
    });
  } finally {
    closeErrors.push(...(await runCleanup([() => context.close()])));
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const all = [];
  try {
    all.push(...(await runCase(browser, "motion")));
    all.push(...(await runCase(browser, "reduced")));
    all.push(...(await runActions(browser)));
    all.push(...(await runSounds(browser)));
  } finally {
    // the test's own failures print first: no body or cleanup error may hide them
    if (all.length) console.error("Tip spark smoke failed:\n- " + all.join("\n- "));
    closeErrors.push(...(await runCleanup([() => browser.close(), () => rmTmp(SCRATCH)])));
  }
  if (all.length || closeErrors.length) process.exit(1);
  console.log("Tip spark smoke OK · sparks sit at home; live actions show on their agent");
}

main().catch((err) => {
  console.error(err);
  const rmError = rmTmpAll([SCRATCH]); // a failed setup never reached the run's own cleanup
  if (rmError) console.error("cleanup:", rmError);
  process.exit(1);
});
