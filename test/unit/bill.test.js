/**
 * Unit tests for dashboard/bill.js. Browser IIFE run in a vm sandbox against the real
 * dashboard/bill-math.js, with stub elements and a shared state object, so the usage
 * accumulation, snapshot rules, bill painting, and the daily baseline are covered
 * without a browser.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const ROOT = path.resolve(__dirname, "..", "..", "dashboard");

function makeEl() {
  const attrs = {};
  return {
    textContent: "",
    style: {},
    className: "",
    id: "",
    attrs,
    setAttribute: (k, v) => (attrs[k] = String(v))
  };
}

function load(overrides) {
  const mathSandbox = { window: {} };
  vm.createContext(mathSandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "bill-math.js"), "utf8"), mathSandbox);
  const billMath = mathSandbox.window.WorkshopBillMath;

  const billEls = {};
  for (const key of ["opus", "fable", "sonnet", "haiku", "explorer", "researcher"]) {
    billEls[key + "In"] = makeEl();
    billEls[key + "Out"] = makeEl();
    billEls[key + "Cost"] = makeEl();
  }
  billEls.explorerName = makeEl();
  billEls.researcherName = makeEl();
  for (const key of [
    "sessionTotal",
    "allOpus",
    "multiplier",
    "savingsNote",
    "illustrative",
    "shareOpus",
    "shareFable",
    "shareSonnet",
    "shareHaiku"
  ]) {
    billEls[key] = makeEl();
  }

  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "bill.js"), "utf8"), sandbox, {
    filename: "bill.js"
  });
  const mod = sandbox.window.WorkshopBill;
  assert.ok(mod, "bill.js must expose window.WorkshopBill");

  const state = { calls: 0, subs: 0, liveSubs: {}, usage: billMath.emptyUsage() };
  const seen = { sparks: [], tokens: [], subs: [], mode: "demo", cards: null, cardNames: false };

  const deps = Object.assign(
    {
      state,
      billEls,
      hud: {
        sessionCost: makeEl(),
        tokens: makeEl(),
        subs: makeEl(),
        effort: makeEl()
      },
      advisorCallsEl: makeEl(),
      billMath,
      getMode: () => seen.mode,
      cardNames: () => seen.cardNames,
      cards: () => seen.cards,
      tipSpark: (role) => seen.sparks.push(role)
    },
    overrides || {}
  );
  mod.init(deps);
  return { mod, state, billEls, seen, billMath, deps };
}

test("render paints every model row and the hud totals", () => {
  const t = load();
  t.state.usage.opus = { in: 1000000, out: 0 };
  t.state.usage.haiku = { in: 0, out: 1000000 };
  t.mod.render();
  assert.equal(t.billEls.opusIn.textContent, "1.0M");
  assert.equal(t.billEls.opusCost.textContent, "$4.00");
  assert.equal(t.billEls.haikuOut.textContent, "1.0M");
  assert.equal(t.billEls.haikuCost.textContent, "$0.50");
  assert.equal(t.billEls.sessionTotal.textContent, "$4.50");
  assert.equal(t.deps.hud.sessionCost.textContent, "$4.50");
});

test("render shows the all-Opus comparison and the multiplier", () => {
  const t = load();
  /* Everything on Haiku is much cheaper than the same tokens on Opus. */
  t.state.usage.haiku = { in: 1000000, out: 1000000 };
  t.mod.render();
  assert.equal(t.billEls.sessionTotal.textContent, "$0.60");
  assert.equal(t.billEls.allOpus.textContent, "$24.00");
  assert.match(t.billEls.multiplier.textContent, /^~\d/, "a real multiplier is shown");
  assert.match(t.billEls.savingsNote.textContent, /vs all-Opus/);
});

test("render with no usage shows n/a rather than a bogus multiplier", () => {
  const t = load();
  t.mod.render();
  assert.equal(t.billEls.sessionTotal.textContent, "$0.00");
  assert.equal(t.billEls.multiplier.textContent, "n/a");
  assert.match(t.billEls.savingsNote.textContent, /savings vs all-Opus/);
});

test("render splits the cost share across the four billed buckets", () => {
  const t = load();
  t.state.usage.opus = { in: 1000000, out: 0 }; // $4
  t.state.usage.haiku = { in: 0, out: 1000000 }; // $0.50
  t.mod.render();
  const opus = parseFloat(t.billEls.shareOpus.style.width);
  const haiku = parseFloat(t.billEls.shareHaiku.style.width);
  assert.ok(opus > 80 && opus < 90, `opus share should dominate, got ${opus}`);
  assert.ok(Math.abs(opus + haiku - 100) < 0.01, "shares should sum to 100%");
});

test("addUsage accumulates into the model bucket and sparks the station", () => {
  const t = load();
  t.mod.addUsage({ role: "worker", in: 100, out: 50 });
  assert.equal(t.state.usage.sonnet.in, 100);
  assert.equal(t.state.usage.sonnet.out, 50);
  assert.deepEqual(t.seen.sparks, ["worker"]);
});

test("addUsage attributes explorer/researcher to both the model and their own row", () => {
  const t = load();
  t.mod.addUsage({ role: "explorer", in: 10, out: 2 });
  assert.equal(t.state.usage.haiku.in, 10, "billed as Haiku");
  assert.equal(t.state.usage.explorer.in, 10, "and tracked in its own row");
  t.mod.addUsage({ role: "researcher", in: 5, out: 1 });
  assert.equal(t.state.usage.haiku.in, 15);
  assert.equal(t.state.usage.researcher.in, 5);
});

test("a roleless haiku row is attributed to explorer", () => {
  const t = load();
  t.mod.addUsage({ model: "haiku", in: 7, out: 3 });
  assert.equal(t.state.usage.haiku.in, 7);
  assert.equal(t.state.usage.explorer.in, 7, "no role means explorer");
});

test("addUsage ignores empty and zero rows", () => {
  const t = load();
  t.mod.addUsage(null);
  t.mod.addUsage({ role: "worker", in: 0, out: 0 });
  t.mod.addUsage({ role: "worker" });
  assert.equal(t.state.usage.sonnet.in, 0);
  assert.deepEqual(t.seen.sparks, [], "nothing to spark for a zero row");
});

test("addUsage says whether tokens were counted", () => {
  const t = load();
  assert.equal(t.mod.addUsage({ role: "worker", in: 1, out: 0 }), true);
  assert.equal(t.mod.addUsage({ role: "worker", in: 0, out: 0 }), false);
  assert.equal(t.mod.addUsage(null), false);
});

test("addUsage with skipSpark counts the tokens and leaves the dot to the caller", () => {
  const t = load();
  assert.equal(t.mod.addUsage({ role: "worker", in: 3, out: 1 }, { skipSpark: true }), true);
  assert.equal(t.state.usage.sonnet.in, 3);
  assert.deepEqual(t.seen.sparks, []);
});

test("sparkRoleFor maps roles and models onto the five stations", () => {
  const t = load();
  assert.equal(t.mod.sparkRoleFor("advisor", "opus"), "advisor");
  assert.equal(t.mod.sparkRoleFor("", "fable"), "advisor");
  assert.equal(t.mod.sparkRoleFor("worker", "opus"), "worker");
  assert.equal(t.mod.sparkRoleFor("", "sonnet"), "worker");
  assert.equal(t.mod.sparkRoleFor("explorer", "haiku"), "explorer");
  assert.equal(t.mod.sparkRoleFor("researcher", "haiku"), "researcher");
  assert.equal(t.mod.sparkRoleFor("parent", "opus"), "opus");
  assert.equal(t.mod.sparkRoleFor("parent", "sonnet"), "opus", "a Sonnet Lead is still the Lead");
  assert.equal(t.mod.sparkRoleFor("parent", "haiku"), "opus");
  assert.equal(t.mod.sparkRoleFor("parent", "fable"), "opus");
  assert.equal(t.mod.sparkRoleFor("", "unknown"), "opus");
});

test("setUsageSnapshot replaces the table and keeps the Haiku max rule", () => {
  const t = load();
  t.mod.addUsage({ role: "worker", in: 999, out: 999 });
  t.mod.setUsageSnapshot(
    {
      opus: { in: 100, out: 10 },
      explorer: { in: 40, out: 4 },
      researcher: { in: 30, out: 3 },
      haiku: { in: 5, out: 1 }
    },
    "opus"
  );
  assert.equal(t.state.usage.sonnet.in, 0, "the snapshot replaces prior usage");
  assert.equal(t.state.usage.opus.in, 100);
  assert.equal(t.state.usage.haiku.in, 70, "haiku is the max of sublines and explicit");
  assert.equal(t.state.usage.haiku.out, 7);
  assert.deepEqual(
    t.seen.sparks,
    ["worker", "opus"],
    "the snapshot sparks its explicit role (after the earlier addUsage)"
  );
});

test("a null snapshot clears the table", () => {
  const t = load();
  t.state.usage.opus = { in: 500, out: 500 };
  t.mod.setUsageSnapshot(null);
  assert.equal(t.state.usage.opus.in, 0);
});

test("setCalls and setSubs update state and their elements", () => {
  const t = load();
  t.mod.setCalls(3);
  assert.equal(t.state.calls, 3);
  assert.equal(t.deps.advisorCallsEl.textContent, "3");
  t.mod.setSubs(2);
  assert.equal(t.state.subs, 2);
  assert.equal(t.deps.hud.subs.textContent, "2");
});

test("setEffort writes the chip view's text and tooltip and defaults to a dash", () => {
  const t = load();
  const chip = makeEl();
  t.deps.hud.effort.parentElement = chip;
  t.mod.setEffort({ text: "high", tip: "Lead effort · high", detail: "Recorded." });
  assert.equal(t.deps.hud.effort.textContent, "high");
  assert.deepEqual(chip.attrs, {
    "data-tip": "Lead effort · high",
    "data-tip-detail": "Recorded."
  });
  for (const none of [undefined, null, {}, { text: "" }, "mixed"]) {
    t.deps.hud.effort.textContent = "stale";
    t.mod.setEffort(none);
    assert.equal(t.deps.hud.effort.textContent, "–", JSON.stringify(none));
  }
});

test("demo daily tokens accrue from the usage delta, not the absolute total", () => {
  const t = load();
  const added = [];
  t.seen.cards = {
    addTokens: (n) => added.push(n),
    syncLiveSubs: () => {}
  };
  t.mod.addUsage({ role: "worker", in: 1000, out: 0 });
  assert.deepEqual(added, [1000], "first row adds its own delta");
  t.mod.addUsage({ role: "worker", in: 500, out: 0 });
  assert.deepEqual(added, [1000, 500], "second row adds only the new tokens");
});

test("live mode routes tokens per station and syncs subs instead of the demo total", () => {
  const t = load();
  const tokens = [];
  const subs = [];
  t.seen.mode = "live";
  t.seen.cards = {
    addTokens: (n, role) => tokens.push([n, role]),
    syncLiveSubs: (n) => subs.push(n)
  };
  t.mod.addUsage({ role: "advisor", in: 10, out: 5 });
  assert.deepEqual(tokens, [[15, "advisor"]], "live tokens are role-attributed");
  t.mod.setSubs(4);
  assert.deepEqual(subs, [4], "live sub count is pushed to the cards module");
});

test("resetUsage zeroes the table and repaints", () => {
  const t = load();
  t.state.usage.opus = { in: 1000, out: 1000 };
  t.mod.resetUsage();
  assert.equal(t.state.usage.opus.in, 0);
  assert.equal(t.billEls.opusCost.textContent, "$0.00");
  assert.equal(t.billEls.sessionTotal.textContent, "$0.00");
});

test("resetDemoTotal re-baselines so the next sync reports the accumulated total", () => {
  const t = load();
  const added = [];
  t.seen.cards = { addTokens: (n) => added.push(n), syncLiveSubs: () => {} };
  t.mod.addUsage({ role: "worker", in: 1000, out: 0 });
  assert.deepEqual(added, [1000]);
  /* Re-baselining alone makes the next sync treat the whole accumulated table as the
     delta. Callers that also zero the table (setMode -> resetUsage) are unaffected. */
  t.mod.resetDemoTotal();
  t.mod.addUsage({ role: "worker", in: 250, out: 0 });
  assert.deepEqual(added, [1000, 1250], "the accumulated total becomes the next delta");
  assert.equal(t.state.usage.sonnet.in, 1250, "usage itself is untouched");
});

test("replaceUsage swaps the table and re-baselines the daily counter", () => {
  const t = load();
  const math = t.billMath;
  const next = math.emptyUsage();
  next.opus = { in: 2000, out: 0 };
  const added = [];
  t.seen.cards = { addTokens: (n) => added.push(n), syncLiveSubs: () => {} };
  t.mod.replaceUsage(next);
  assert.equal(t.state.usage.opus.in, 2000, "table swapped in");
  assert.deepEqual(added, [2000], "daily baseline re-derived from scratch");
});

test("snapshot and restore: round trip, reuse, and a snapshot is a copy", () => {
  const t = load();
  t.state.usage.opus = { in: 1000, out: 500 };
  t.state.usage.explorer = { in: 40, out: 2 };
  const snap = t.mod.snapshot();
  /* later live changes must not leak into the snapshot */
  t.mod.addUsage({ role: "worker", in: 9000, out: 1 });
  assert.equal(snap.usage.sonnet.in, 0, "a snapshot is a copy");
  t.mod.resetUsage();
  assert.equal(t.state.usage.opus.in, 0, "the replay reset zeroed the table");
  t.mod.restore(snap);
  assert.deepEqual({ ...t.state.usage.opus }, { in: 1000, out: 500 });
  assert.deepEqual({ ...t.state.usage.explorer }, { in: 40, out: 2 });
  assert.equal(t.state.usage.sonnet.in, 0, "what arrived after the snapshot is gone");
  assert.equal(t.billEls.opusIn.textContent, "1K", "the table is repainted");
  /* restoring twice is safe, and later changes do not edit the snapshot */
  t.mod.addUsage({ role: "parent", model: "opus", in: 1, out: 0 });
  t.mod.restore(snap);
  t.mod.restore(snap);
  assert.deepEqual({ ...t.state.usage.opus }, { in: 1000, out: 500 });
  t.mod.restore(null);
  assert.deepEqual(
    { ...t.state.usage.opus },
    { in: 1000, out: 500 },
    "a missing snapshot is a no-op"
  );
});

test("restore puts the demo baseline back with the table", () => {
  const t = load();
  const added = [];
  t.seen.cards = { addTokens: (n) => added.push(n), syncLiveSubs: () => {} };
  t.mod.replaceUsage(Object.assign(t.billMath.emptyUsage(), { opus: { in: 300, out: 0 } }));
  const snap = t.mod.snapshot();
  t.mod.resetUsage();
  t.mod.restore(snap);
  t.mod.syncDailyStats();
  assert.deepEqual(added, [300], "no extra delta: the baseline came back with the table");
});

/* ---- Prompt-cache billing (issue #51) ---- */

test("(a) Bill IN for an Opus row is uncached + cache read + cache write; $ uses cache rates", () => {
  const t = load();
  t.mod.addUsage({
    model: "opus",
    role: "parent",
    in: 48,
    cacheRead: 116000,
    cacheWrite: 3000,
    out: 17000
  });
  assert.equal(t.state.usage.opus.in, 48);
  assert.equal(t.state.usage.opus.cacheRead, 116000);
  assert.equal(t.state.usage.opus.cacheWrite, 3000);
  assert.equal(t.billEls.opusIn.textContent, "119K", "48 + 116000 + 3000 = 119048");
  assert.equal(t.billEls.opusOut.textContent, "17K");
  /* 0.000192 + 0.0232 + 0.015 + 0.34 = 0.378392 */
  assert.equal(t.billEls.opusCost.textContent, "$0.38");
  assert.ok(Math.abs(t.billMath.sessionCostTotal(t.state.usage) - 0.378392) < 1e-12);
  /* the row's tip lists the three parts */
  assert.equal(t.billEls.opusIn.attrs["data-tip"], "Opus input");
  assert.equal(
    t.billEls.opusIn.attrs["data-tip-detail"],
    "uncached 48 · cache read 116K · cache write 3K"
  );
});

test("(b) Bill prices a Sonnet row with cache at the Sonnet cache rates", () => {
  const t = load();
  t.mod.addUsage({ role: "worker", in: 88, cacheRead: 60000, cacheWrite: 2000, out: 47000 });
  assert.equal(t.billEls.sonnetIn.textContent, "62K");
  /* 0.000176 + 0.006 + 0.005 + 0.47 = 0.481176 */
  assert.equal(t.billEls.sonnetCost.textContent, "$0.48");
  assert.ok(Math.abs(t.billMath.sessionCostTotal(t.state.usage) - 0.481176) < 1e-12);
});

test("(c) a no-cache Bill row costs what it did before", () => {
  const t = load();
  t.mod.addUsage({ model: "opus", role: "parent", in: 1000, out: 500 });
  assert.equal(
    t.billMath.sessionCostTotal(t.state.usage),
    (1000 / 1000000) * 4 + (500 / 1000000) * 20
  );
  assert.equal(
    t.billEls.opusIn.attrs["data-tip-detail"],
    "uncached 1K · cache read 0 · cache write 0"
  );
});

test("a row with only cache tokens is not dropped as empty", () => {
  const t = load();
  t.mod.addUsage({ model: "opus", role: "parent", in: 0, out: 0, cacheRead: 5000 });
  assert.equal(t.state.usage.opus.cacheRead, 5000);
  assert.deepEqual(t.seen.sparks, ["opus"]);
});

test("(e) Bill: later output-only rows of a long Haiku request bill at the long rate", () => {
  const t = load();
  t.mod.addUsage({
    model: "haiku",
    role: "explorer",
    in: 10,
    cacheRead: 95000,
    cacheWrite: 5000,
    out: 5,
    promptTokens: 100010
  });
  t.mod.addUsage({ model: "haiku", role: "explorer", out: 195, promptTokens: 100010 });
  t.mod.addUsage({ model: "haiku", role: "explorer", out: 700, promptTokens: 100010 });
  /* (10*$0.50 + 95000*$0.05 + 5000*$0.625 + 900*$2.50) / 1M = 0.01013 */
  assert.ok(Math.abs(t.billMath.sessionCostTotal(t.state.usage) - 0.01013) < 1e-12);
  /* the explorer sub-row shows the same cost, and is not billed on top */
  assert.equal(t.billEls.explorerCost.textContent, t.billEls.haikuCost.textContent);
  assert.equal(t.billEls.sessionTotal.textContent, t.billEls.haikuCost.textContent);
});

test("(g) the daily counters include cache tokens", () => {
  const t = load();
  const live = [];
  t.seen.mode = "live";
  t.seen.cards = { addTokens: (n, role) => live.push([n, role]), syncLiveSubs: () => {} };
  t.mod.addUsage({
    model: "haiku",
    role: "explorer",
    in: 1,
    cacheRead: 2000,
    cacheWrite: 300,
    out: 4
  });
  assert.deepEqual(live, [[2305, "explorer"]], "live daily tokens = in + cache + out");

  const d = load();
  const demo = [];
  d.seen.cards = { addTokens: (n) => demo.push(n), syncLiveSubs: () => {} };
  d.mod.addUsage({ role: "worker", in: 10, cacheRead: 1000, cacheWrite: 90, out: 5 });
  assert.deepEqual(demo, [1105], "demo daily delta = in + cache + out");
});

test("no double counting: explorer tokens land in Haiku once and never in the total twice", () => {
  const t = load();
  t.mod.addUsage({
    model: "haiku",
    role: "explorer",
    in: 10,
    cacheRead: 5000,
    cacheWrite: 7,
    out: 3
  });
  t.mod.addUsage({ model: "haiku", role: "researcher", in: 20, cacheRead: 6000, out: 4 });
  const u = t.state.usage;
  assert.equal(u.haiku.cacheRead, 11000, "Haiku holds both sub-rows once");
  assert.equal(u.explorer.cacheRead, 5000);
  assert.equal(u.researcher.cacheRead, 6000);
  assert.equal(t.billMath.usageGrandTotal(u), 5020 + 6024);
  assert.equal(t.billMath.sessionCostTotal(u), t.billMath.bucketCost("haiku", u.haiku));
});

test("setUsageSnapshot and restore keep cache parts; an old snapshot without them still loads", () => {
  const t = load();
  t.mod.setUsageSnapshot({
    opus: { in: 1, out: 2, cacheRead: 30, cacheWrite: 40 },
    explorer: { in: 5, out: 0, cacheRead: 100, cacheWrite: 0 },
    haiku: { in: 1, out: 0, cacheRead: 1, cacheWrite: 1 }
  });
  assert.equal(t.state.usage.opus.cacheRead, 30);
  assert.equal(t.state.usage.opus.cacheWrite, 40);
  assert.equal(t.state.usage.haiku.cacheRead, 100, "Haiku max rule per part");
  const snap = t.mod.snapshot();
  t.mod.resetUsage();
  t.mod.restore(snap);
  assert.equal(t.state.usage.opus.cacheRead, 30);
  /* a snapshot from before cache billing: in/out only */
  t.mod.restore({ usage: { opus: { in: 10, out: 0 } }, demoTotal: 0 });
  t.mod.addUsage({ model: "opus", role: "parent", in: 1, cacheRead: 2, cacheWrite: 3 });
  assert.equal(t.state.usage.opus.cacheRead, 2, "missing fields read as 0, never NaN");
  assert.equal(t.billEls.opusIn.textContent, "16");
});

test("untrusted usage rows: junk cache fields add 0 and never make the Bill NaN", () => {
  const t = load();
  for (const junk of [NaN, -5, "7", undefined, Infinity, {}]) {
    t.mod.addUsage({
      model: "opus",
      role: "parent",
      in: 1,
      out: 1,
      cacheRead: junk,
      cacheWrite: junk,
      promptTokens: junk
    });
  }
  assert.equal(t.state.usage.opus.cacheRead, 0);
  assert.equal(t.state.usage.opus.cacheWrite, 0);
  assert.equal(t.billEls.sessionTotal.textContent, "$0.000");
  assert.ok(Number.isFinite(t.billMath.sessionCostTotal(t.state.usage)));
});

test("setUsageSnapshot: the Haiku row takes an explorer's long share", () => {
  const t = load();
  t.mod.setUsageSnapshot({
    explorer: {
      in: 150000,
      out: 1000,
      cacheRead: 0,
      cacheWrite: 0,
      long: { in: 150000, out: 1000, cacheRead: 0, cacheWrite: 0 }
    }
  });
  assert.equal(t.state.usage.haiku.long.in, 150000, "long share copied to Haiku");
  assert.equal(t.state.usage.haiku.long.out, 1000);
  /* priced at the long rates: 150000 x 0.50 + 1000 x 2.50 per 1M = 0.0775 */
  const cost = t.billMath.sessionCostTotal(t.state.usage);
  assert.ok(Math.abs(cost - 0.0775) < 1e-12, String(cost));
});

test("a Reviewer row on Opus counts on the Opus row only", () => {
  const t = load();
  t.mod.addUsage({ model: "opus", role: "researcher", in: 1000, out: 100 });
  assert.equal(t.state.usage.opus.in, 1000, "billed as Opus");
  assert.equal(t.state.usage.researcher.in, 0, "not on the Haiku researcher subline");
  assert.equal(t.state.usage.haiku.in, 0, "no Haiku tokens");
  const ref = load();
  ref.mod.addUsage({ model: "opus", role: "parent", in: 1000, out: 100 });
  assert.equal(
    t.billMath.sessionCostTotal(t.state.usage),
    ref.billMath.sessionCostTotal(ref.state.usage),
    "session total is the same as an Opus row"
  );
});

test("a researcher row on Haiku still lands on the researcher subline", () => {
  const t = load();
  t.mod.addUsage({ model: "haiku", role: "researcher", in: 5, out: 1 });
  assert.equal(t.state.usage.researcher.in, 5);
  assert.equal(t.state.usage.haiku.in, 5);
  const ref = load();
  ref.mod.addUsage({ model: "haiku", role: "explorer", in: 5, out: 1 });
  assert.equal(
    t.billMath.sessionCostTotal(t.state.usage),
    ref.billMath.sessionCostTotal(ref.state.usage),
    "session total unchanged"
  );
});

test("a roleless haiku row still lands on explorer, not researcher", () => {
  const t = load();
  t.mod.addUsage({ model: "haiku", in: 7, out: 3 });
  assert.equal(t.state.usage.explorer.in, 7);
  assert.equal(t.state.usage.researcher.in, 0);
  assert.equal(t.state.usage.haiku.in, 7);
});

test("an explorer row on Opus is not a Haiku subline either", () => {
  const t = load();
  t.mod.addUsage({ model: "opus", role: "explorer", in: 40, out: 4 });
  assert.equal(t.state.usage.explorer.in, 0);
  assert.equal(t.state.usage.haiku.in, 0);
  assert.equal(t.state.usage.opus.in, 40);
});

test("a Reviewer row on Opus survives snapshot, restore and setUsageSnapshot", () => {
  const t = load();
  t.mod.addUsage({ model: "opus", role: "researcher", in: 1000, out: 100 });
  const snap = t.mod.snapshot();
  t.mod.resetUsage();
  t.mod.restore(snap);
  assert.equal(t.state.usage.opus.in, 1000, "restore keeps the Opus row");
  assert.equal(t.state.usage.researcher.in, 0, "restore keeps the subline at zero");
  assert.equal(t.state.usage.haiku.in, 0);
  t.mod.setUsageSnapshot(snap.usage);
  assert.equal(t.state.usage.haiku.in, 0, "setUsageSnapshot does not lift Haiku from the Opus row");
  assert.equal(t.state.usage.opus.in, 1000);
});

test("sub-row names follow the source: Claude Code researcher/reviewer, else explorer/researcher", () => {
  const t = load();
  t.seen.cardNames = true;
  t.mod.render();
  assert.equal(t.billEls.explorerName.textContent, "researcher");
  assert.equal(t.billEls.researcherName.textContent, "reviewer");
  assert.equal(t.billEls.explorerIn.attrs["data-tip"], "researcher input");
  assert.equal(t.billEls.researcherIn.attrs["data-tip"], "reviewer input");
  t.seen.cardNames = false;
  t.mod.syncLabels();
  assert.equal(t.billEls.explorerName.textContent, "explorer");
  assert.equal(t.billEls.researcherName.textContent, "researcher");
  assert.equal(t.billEls.explorerIn.attrs["data-tip"], "explorer input");
  assert.equal(t.billEls.researcherIn.attrs["data-tip"], "researcher input");
});

test("syncLabels tolerates a page without the sub-row name cells", () => {
  const t = load();
  delete t.billEls.explorerName;
  delete t.billEls.researcherName;
  t.seen.cardNames = true;
  assert.doesNotThrow(() => t.mod.syncLabels());
  assert.equal(t.billEls.explorerIn.attrs["data-tip"], "researcher input");
});
