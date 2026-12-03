/**
 * Tip spark position (#54): while tip-pop runs, the spark must stay at its
 * home position on the stage, not jump to the SVG origin.
 * - motion allowed: pause the pop animation at ~30% and compare the spark's
 *   on-screen centre with its home point
 * - reduced motion: no animation, the spark sits at its home point
 */
"use strict";

process.env.BRIDGE_TEST = "1";

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..");
const HTML = path.join(ROOT, "model-routing-dashboard.html");
const FILE_URL = pathToFileURL(HTML).href;

/* Browser temp and profile output stay inside the project (.scratch/). */
const SCRATCH = path.join(ROOT, ".scratch", "tip-spark-smoke");
fs.mkdirSync(SCRATCH, { recursive: true });
process.env.TEMP = SCRATCH;
process.env.TMP = SCRATCH;
process.env.TMPDIR = SCRATCH;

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
    const result = await Promise.race([
      probe,
      new Promise((resolve) => setTimeout(() => resolve({ error: "no spark within 20 s" }), 20000))
    ]);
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
    await context.close();
  }
  return errors;
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const all = [];
  try {
    all.push(...(await runCase(browser, "motion")));
    all.push(...(await runCase(browser, "reduced")));
  } finally {
    await browser.close();
    fs.rmSync(SCRATCH, { recursive: true, force: true });
  }
  if (all.length) {
    console.error("Tip spark smoke failed:\n- " + all.join("\n- "));
    process.exit(1);
  }
  console.log("Tip spark smoke OK · motion and reduced-motion sparks sit at home");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
