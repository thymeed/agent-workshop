/**
 * Direct unit tests for dashboard/bill-math.js. The module is a browser IIFE, so it is
 * loaded here in a vm sandbox with a stub `window` - no browser, no bridge, no DOM.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const SOURCE = path.resolve(__dirname, "..", "..", "dashboard", "bill-math.js");

function load() {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(SOURCE, "utf8"), sandbox, { filename: SOURCE });
  assert.ok(sandbox.window.WorkshopBillMath, "bill-math.js must expose window.WorkshopBillMath");
  return sandbox.window.WorkshopBillMath;
}

const M = load();

test("exposes the full expected surface", () => {
  for (const key of [
    "RATES",
    "MODEL_KEYS",
    "emptyUsage",
    "usageGrandTotal",
    "formatTokens",
    "formatMoney",
    "normalizeModel",
    "bucketCost",
    "usageParts",
    "addParts",
    "bucketInput",
    "rateKeyFor",
    "csvCell",
    "summaryToCsv"
  ]) {
    assert.ok(key in M, `missing export: ${key}`);
  }
});

test("emptyUsage zeroes every bucket and is independent per call", () => {
  const a = M.emptyUsage();
  assert.deepEqual(Object.keys(a).sort(), [...M.MODEL_KEYS].sort());
  for (const k of M.MODEL_KEYS) {
    /* Compare primitives: the module's objects come from a vm realm, so a strict
       deep-equal against a host-realm literal fails on the prototype. */
    assert.equal(a[k].in, 0, `${k}.in must start at 0`);
    assert.equal(a[k].out, 0, `${k}.out must start at 0`);
  }
  const b = M.emptyUsage();
  a.opus.in = 5;
  assert.equal(b.opus.in, 0, "emptyUsage must not share bucket objects between calls");
});

test("usageGrandTotal sums input+output and skips Haiku sublines", () => {
  assert.equal(M.usageGrandTotal(null), 0);
  assert.equal(M.usageGrandTotal({}), 0);
  const usage = M.emptyUsage();
  usage.opus = { in: 100, out: 200 };
  usage.sonnet = { in: 10, out: 20 };
  assert.equal(M.usageGrandTotal(usage), 330);
  usage.explorer = { in: 9999, out: 9999 };
  usage.researcher = { in: 9999, out: 9999 };
  assert.equal(M.usageGrandTotal(usage), 330, "explorer/researcher must not double-count");
});

test("usageGrandTotal tolerates junk values", () => {
  assert.equal(
    M.usageGrandTotal({ opus: { in: "12", out: null }, fable: { in: undefined, out: "3" } }),
    15
  );
  assert.equal(M.usageGrandTotal({ opus: null }), 0);
});

test("formatTokens switches at 1000 and 1e6", () => {
  assert.equal(M.formatTokens(0), "0");
  assert.equal(M.formatTokens(999), "999");
  assert.equal(M.formatTokens(1000), "1K");
  assert.equal(M.formatTokens(1500), "2K");
  assert.equal(M.formatTokens(999999), "1000K");
  assert.equal(M.formatTokens(1000000), "1.0M");
  assert.equal(M.formatTokens(1500000), "1.5M");
  assert.equal(M.formatTokens(-5), "0", "negatives clamp to 0");
  assert.equal(M.formatTokens(undefined), "0");
});

test("formatMoney uses three decimals under a cent and clamps junk", () => {
  assert.equal(M.formatMoney(0), "$0.00");
  assert.equal(M.formatMoney(1.5), "$1.50");
  assert.equal(M.formatMoney(0.005), "$0.005");
  assert.equal(M.formatMoney(0.01), "$0.01");
  assert.equal(M.formatMoney(-3), "$0.00");
  assert.equal(M.formatMoney(NaN), "$0.00");
  assert.equal(M.formatMoney(Infinity), "$0.00");
});

test("normalizeModel prefers an explicit model over the role", () => {
  assert.equal(M.normalizeModel("opus", "worker"), "opus", "explicit model wins");
  assert.equal(M.normalizeModel("HAIKU"), "haiku", "case-insensitive");
  assert.equal(M.normalizeModel("", "parent"), "opus");
  assert.equal(M.normalizeModel("", "advisor"), "fable");
  assert.equal(M.normalizeModel("", "worker"), "sonnet");
  assert.equal(M.normalizeModel("", "explorer"), "haiku");
  assert.equal(M.normalizeModel("", "researcher"), "haiku");
  assert.equal(M.normalizeModel("", "mystery"), "opus", "unknown role falls back to opus");
  assert.equal(M.normalizeModel(null, null), "opus");
});

test("bucketCost applies published per-million rates", () => {
  assert.equal(M.bucketCost("opus", { in: 1000000, out: 0 }), 4);
  assert.equal(M.bucketCost("opus", { in: 0, out: 1000000 }), 20);
  assert.equal(M.bucketCost("haiku", { in: 1000000, out: 1000000 }), 0.1 + 0.5);
  assert.equal(M.bucketCost("fable", { in: 1000000, out: 0 }), 8);
  assert.equal(M.bucketCost("fable", { in: 0, out: 1000000 }), 40);
  assert.equal(
    M.bucketCost("unknown-model", { in: 1000000, out: 0 }),
    4,
    "unknown model bills as opus"
  );
  const half = M.bucketCost("sonnet", { in: 500000, out: 500000 });
  assert.ok(Math.abs(half - (1 + 5)) < 1e-9, `expected 6, got ${half}`);
});

test("rateKeyFor maps the Haiku sublines onto the Haiku rate", () => {
  assert.equal(M.rateKeyFor("opus"), "opus");
  assert.equal(M.rateKeyFor("explorer"), "haiku");
  assert.equal(M.rateKeyFor("researcher"), "haiku");
});

test("sessionCostTotal sums only the four billed buckets", () => {
  assert.equal(M.sessionCostTotal(null), 0);
  assert.equal(M.sessionCostTotal({}), 0);
  const u = M.emptyUsage();
  u.opus = { in: 1000000, out: 0 };
  u.haiku = { in: 0, out: 1000000 };
  assert.ok(Math.abs(M.sessionCostTotal(u) - (4 + 0.5)) < 1e-9, "opus in + haiku out");
  u.explorer = { in: 5000000, out: 5000000 };
  u.researcher = { in: 5000000, out: 5000000 };
  assert.ok(
    Math.abs(M.sessionCostTotal(u) - (4 + 0.5)) < 1e-9,
    "explorer/researcher must not be billed on top of Haiku"
  );
});

test("buildSessionSummary takes its inputs explicitly and is pure", () => {
  const u = M.emptyUsage();
  u.opus = { in: 1000000, out: 1000000 };
  const ctx = {
    usage: u,
    mode: "live",
    projectId: "proj-1",
    projectLabel: "Proj One",
    disclaimer: "Estimates - not official invoices",
    advisorCalls: 3,
    subagents: 2,
    activity: [{ t: "00:01", role: "worker", kind: "edit", path: "a.js", detail: "d" }]
  };
  const s = M.buildSessionSummary(ctx);

  assert.deepEqual(Object.keys(s), [
    "generatedAt",
    "mode",
    "projectId",
    "projectLabel",
    "disclaimer",
    "totals",
    "models",
    "advisorCalls",
    "subagents",
    "activity"
  ]);
  assert.equal(s.mode, "live");
  assert.equal(s.projectId, "proj-1");
  assert.equal(s.advisorCalls, 3);
  assert.equal(s.subagents, 2);
  assert.equal(s.activity.length, 1);
  assert.equal(s.activity[0].path, "a.js");
  assert.equal(s.models.length, 6);
  assert.equal(s.totals.inputTokens, 1000000);
  assert.ok(Math.abs(s.totals.estimatedCostUsd - 24) < 1e-6, "1M opus in + 1M out = $24");

  const s2 = M.buildSessionSummary(ctx);
  assert.deepEqual(s2.totals, s.totals, "same inputs must give the same totals");
  assert.deepEqual(s2.models, s.models);
  assert.deepEqual(s2.activity, s.activity);
});

test("buildSessionSummary defaults safely with no context", () => {
  const s = M.buildSessionSummary();
  assert.equal(s.mode, "demo");
  assert.equal(s.projectId, null);
  assert.equal(s.projectLabel, null);
  assert.equal(s.advisorCalls, 0);
  assert.equal(s.subagents, 0);
  assert.equal(s.activity.length, 0, "no context means no activity rows");
  assert.equal(s.totals.estimatedCostUsd, 0);
  assert.equal(s.models.length, 6);
  for (const row of s.models) assert.equal(row.estimatedCostUsd, 0);
  assert.ok(typeof s.disclaimer === "string");
});

test("summaryToCsv round-trips a built summary", () => {
  const u = M.emptyUsage();
  u.sonnet = { in: 250000, out: 250000 };
  const s = M.buildSessionSummary({ usage: u, disclaimer: "estimates" });
  const lines = M.summaryToCsv(s).trim().split("\n");
  assert.equal(lines[0], "model,inputTokens,outputTokens,estimatedCostUsd");
  assert.equal(lines[1], "opus,0,0,0");
  const total = lines.find((l) => l.startsWith("TOTAL (excl. explorer/researcher; in Haiku),"));
  assert.ok(total, "TOTAL row present");
  assert.equal(total.split(",")[1], "250000");
  assert.equal(total.split(",")[2], "250000");
  assert.ok(
    lines.some((l) => l.includes("estimates")),
    "disclaimer carried into the CSV note"
  );
});

test("csvCell quotes only when needed and doubles inner quotes", () => {
  assert.equal(M.csvCell("plain"), "plain");
  assert.equal(M.csvCell(42), "42");
  assert.equal(M.csvCell(null), "");
  assert.equal(M.csvCell(undefined), "");
  assert.equal(M.csvCell("a,b"), '"a,b"');
  assert.equal(M.csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(M.csvCell("line\nbreak"), '"line\nbreak"');
});

test("summaryToCsv emits a stable header, one row per model, a TOTAL, and the note", () => {
  const summary = {
    disclaimer: "Estimates · not official invoices",
    models: [
      { model: "opus", inputTokens: 10, outputTokens: 20, estimatedCostUsd: 0.00044 },
      { model: "haiku", inputTokens: 1, outputTokens: 2, estimatedCostUsd: 0.0000011 }
    ],
    totals: { inputTokens: 11, outputTokens: 22, estimatedCostUsd: 0.0004411 }
  };
  const lines = M.summaryToCsv(summary).trim().split("\n");
  assert.equal(lines[0], "model,inputTokens,outputTokens,estimatedCostUsd");
  assert.equal(lines[1], "opus,10,20,0.00044");
  assert.equal(lines[2], "haiku,1,2,0.0000011");
  assert.equal(lines[3], "TOTAL (excl. explorer/researcher; in Haiku),11,22,0.0004411");
  assert.ok(
    lines.some((l) => l.startsWith("note,")),
    "note row must be present"
  );
  assert.ok(
    M.summaryToCsv(summary).endsWith("\n"),
    "CSV must be newline-terminated for spreadsheets"
  );
});

/* ---- Prompt-cache billing (issue #51). Rates per 1M tokens from the pricing page cited
   next to RATES in dashboard/bill-math.js. ---- */

test("RATES hold explicit cache rates and the Haiku long tier (no multipliers)", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(M.RATES)), {
    opus: { in: 4, cacheWrite: 5, cacheRead: 0.2, out: 20 },
    fable: { in: 8, cacheWrite: 10, cacheRead: 0.2, out: 40 },
    sonnet: { in: 2, cacheWrite: 2.5, cacheRead: 0.1, out: 10 },
    haiku: { in: 0.1, cacheWrite: 0.125, cacheRead: 0.01, out: 0.5 }
  });
  assert.deepEqual(JSON.parse(JSON.stringify(M.LONG_RATES)), {
    haiku: { in: 0.5, cacheWrite: 0.625, cacheRead: 0.05, out: 2.5 }
  });
  assert.equal(M.LONG_PROMPT_TOKENS, 100000);
});

/** One bucket holding the given rows, added the way the Bill adds them. */
function bucketOf(rows) {
  const b = M.emptyUsage().opus;
  for (const r of rows) M.addParts(b, M.usageParts(r));
  return b;
}

test("(a) Opus row with cache: IN is the sum of the three parts, cost uses the cache rates", () => {
  const b = bucketOf([{ in: 48, cacheRead: 116000, cacheWrite: 3000, out: 17000 }]);
  assert.equal(M.bucketInput(b), 48 + 116000 + 3000);
  /* 48*$4 + 116000*$0.20 + 3000*$5 + 17000*$20, per 1M
     = 0.000192 + 0.0232 + 0.015 + 0.34 = 0.378392 */
  assert.ok(Math.abs(M.bucketCost("opus", b) - 0.378392) < 1e-12);
});

test("(b) Sonnet row with cache is priced at the Sonnet cache rates", () => {
  const b = bucketOf([{ in: 88, cacheRead: 60000, cacheWrite: 2000, out: 47000 }]);
  assert.equal(M.bucketInput(b), 62088);
  /* 88*$2 + 60000*$0.10 + 2000*$2.50 + 47000*$10, per 1M
     = 0.000176 + 0.006 + 0.005 + 0.47 = 0.481176 */
  assert.ok(Math.abs(M.bucketCost("sonnet", b) - 0.481176) < 1e-12);
});

test("(c) a no-cache row costs exactly what in*rate + out*rate cost before", () => {
  for (const [key, inn, out] of [
    ["opus", 1000, 500],
    ["fable", 1234567, 7654321],
    ["sonnet", 3, 7],
    ["haiku", 99999, 12345]
  ]) {
    const was = (inn / 1000000) * M.RATES[key].in + (out / 1000000) * M.RATES[key].out;
    assert.equal(M.bucketCost(key, { in: inn, out }), was, key);
    assert.equal(M.bucketCost(key, bucketOf([{ in: inn, out }])), was, key + " via addParts");
  }
  assert.equal(M.bucketCost("unknown-model", { in: 1000000 }), 4, "unknown model bills as opus");
});

test("(e) Haiku long tier: a request over 100000 prompt tokens is long on every row", () => {
  /* first row carries the prompt; the later rows of the same request carry output only */
  const long = bucketOf([
    { in: 10, cacheRead: 95000, cacheWrite: 5000, out: 5, promptTokens: 100010 },
    { in: 0, out: 195, promptTokens: 100010 },
    { in: 0, out: 700, promptTokens: 100010 }
  ]);
  /* (10*$0.50 + 95000*$0.05 + 5000*$0.625 + 900*$2.50) / 1M = 0.01013 */
  assert.ok(Math.abs(M.bucketCost("haiku", long) - 0.01013) < 1e-12);
  /* an output-only row of that request alone: 1000 * $2.50 / 1M, not $0.50 */
  const outOnly = bucketOf([{ out: 1000, promptTokens: 100010 }]);
  assert.ok(Math.abs(M.bucketCost("haiku", outOnly) - 0.0025) < 1e-15);
  /* the long split is kept whatever the model, but only Haiku has a long rate */
  assert.equal(M.bucketCost("opus", outOnly), (1000 / 1000000) * 20);
});

test("(e) Haiku tier boundary: exactly 100000 is standard, 100001 is long", () => {
  const at = (promptTokens) => M.bucketCost("haiku", bucketOf([{ out: 1000, promptTokens }]));
  assert.ok(Math.abs(at(100000) - 0.0005) < 1e-15, "100000 is standard");
  assert.ok(Math.abs(at(100001) - 0.0025) < 1e-15, "100001 is long");
  /* without promptTokens the row's own in + cacheRead + cacheWrite decide */
  const own = (row) => M.bucketCost("haiku", bucketOf([row]));
  assert.equal(own({ in: 100000 }), (100000 / 1000000) * 0.1, "own 100000 is standard");
  assert.ok(
    Math.abs(own({ in: 1, cacheRead: 99999, cacheWrite: 1 }) - (0.5 + 99999 * 0.05 + 0.625) / 1e6) <
      1e-15,
    "own 100001 is long"
  );
});

test("untrusted cache fields and promptTokens: NaN, negative, string or missing read as 0", () => {
  for (const junk of [NaN, -5, "7", undefined, null, Infinity, -Infinity, {}, "abc"]) {
    const p = M.usageParts({
      in: 10,
      out: 10,
      cacheRead: junk,
      cacheWrite: junk,
      promptTokens: junk
    });
    assert.equal(p.cacheRead, 0, String(junk));
    assert.equal(p.cacheWrite, 0, String(junk));
    assert.equal(p.long, false, "junk promptTokens never makes a row long: " + String(junk));
    const cost = M.bucketCost("haiku", bucketOf([{ in: 10, out: 10, cacheRead: junk }]));
    assert.ok(Number.isFinite(cost) && cost >= 0, String(junk));
    assert.equal(cost, (10 / 1000000) * 0.1 + (10 / 1000000) * 0.5);
  }
  /* a string promptTokens is not a number: the row's own size decides (short here) */
  assert.equal(M.usageParts({ out: 5, promptTokens: "200000" }).long, false);
  /* a bucket with junk fields prices finite and non-negative */
  const cost = M.bucketCost("opus", {
    in: -1,
    out: NaN,
    cacheRead: "x",
    cacheWrite: -Infinity,
    long: { in: 5, out: "y", cacheRead: -3, cacheWrite: NaN }
  });
  assert.ok(Number.isFinite(cost) && cost >= 0);
  assert.equal(M.bucketCost("haiku", null), 0);
  assert.equal(M.bucketCost("haiku", {}), 0);
});

test("no double counting: every token lands in exactly one part", () => {
  const b = bucketOf([{ in: 48, cacheRead: 116000, cacheWrite: 3000, out: 17000 }]);
  assert.equal(b.in, 48, "uncached only");
  assert.equal(b.cacheRead, 116000, "cache read only");
  assert.equal(b.cacheWrite, 3000, "cache write only");
  assert.equal(b.out, 17000);
  assert.equal(M.bucketInput(b), 119048, "IN = the three parts once each");
  const one = (f, n) => (n / 1000000) * M.RATES.opus[f];
  const parts =
    one("in", 48) + one("cacheRead", 116000) + one("cacheWrite", 3000) + one("out", 17000);
  assert.ok(Math.abs(M.bucketCost("opus", b) - parts) < 1e-15);
});

test("(g) usageGrandTotal counts cache tokens once and skips the Haiku sublines", () => {
  const u = M.emptyUsage();
  M.addParts(u.opus, M.usageParts({ in: 48, cacheRead: 116000, cacheWrite: 3000, out: 17000 }));
  M.addParts(u.haiku, M.usageParts({ in: 1, cacheRead: 20, cacheWrite: 300, out: 4000 }));
  M.addParts(u.explorer, M.usageParts({ in: 1, cacheRead: 20, cacheWrite: 300, out: 4000 }));
  assert.equal(M.usageGrandTotal(u), 119048 + 17000 + 321 + 4000);
});

test("sessionCostTotal prices cache tokens; explorer/researcher add nothing", () => {
  const u = M.emptyUsage();
  M.addParts(u.opus, M.usageParts({ in: 48, cacheRead: 116000, cacheWrite: 3000, out: 17000 }));
  M.addParts(u.haiku, M.usageParts({ in: 10, cacheRead: 200000, out: 50 }));
  M.addParts(u.researcher, M.usageParts({ in: 10, cacheRead: 200000, out: 50 }));
  const total = M.sessionCostTotal(u);
  assert.equal(total, M.bucketCost("opus", u.opus) + M.bucketCost("haiku", u.haiku));
  u.researcher = M.emptyUsage().researcher;
  assert.equal(M.sessionCostTotal(u), total, "sublines are never billed on top of Haiku");
});

test("session summary: inputTokens is the total input, cache parts in their own fields", () => {
  const u = M.emptyUsage();
  M.addParts(u.opus, M.usageParts({ in: 48, cacheRead: 116000, cacheWrite: 3000, out: 17000 }));
  const s = M.buildSessionSummary({ usage: u, generatedAt: "x" });
  const opus = s.models.find((m) => m.model === "opus");
  assert.equal(opus.inputTokens, 119048);
  assert.equal(opus.cacheReadTokens, 116000);
  assert.equal(opus.cacheWriteTokens, 3000);
  assert.equal(opus.outputTokens, 17000);
  assert.equal(opus.estimatedCostUsd, 0.378392);
  assert.equal(s.totals.inputTokens, 119048);
  assert.equal(s.totals.cacheReadTokens, 116000);
  assert.equal(s.totals.cacheWriteTokens, 3000);
  assert.equal(s.totals.estimatedCostUsd, 0.378392);
  const lines = M.summaryToCsv(s).trim().split("\n");
  assert.equal(lines[0], "model,inputTokens,outputTokens,estimatedCostUsd");
  assert.equal(lines[1], "opus,119048,17000,0.378392", "CSV input includes cache");
  assert.equal(lines[7], "TOTAL (excl. explorer/researcher; in Haiku),119048,17000,0.378392");
});

test("a promptTokens smaller than the row's own prompt parts never lowers the tier", () => {
  assert.equal(M.usageParts({ in: 150000, out: 10, promptTokens: 10 }).long, true);
  assert.equal(M.usageParts({ in: 10, cacheRead: 100001, promptTokens: 5 }).long, true);
  /* a larger promptTokens still lifts an output-only row */
  assert.equal(M.usageParts({ out: 10, promptTokens: 100001 }).long, true);
  assert.equal(M.usageParts({ in: 10, out: 10, promptTokens: 20 }).long, false);
});
