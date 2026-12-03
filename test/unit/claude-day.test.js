/**
 * dashboard/claude-day.js: when the day total is asked for, and which answers reach the bench.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SOURCE = path.resolve(__dirname, "..", "..", "dashboard", "claude-day.js");

function load() {
  const window = {};
  vm.runInNewContext(fs.readFileSync(SOURCE, "utf8"), { window, Promise });
  return window.ClaudeDay;
}

function harness() {
  const ClaudeDay = load();
  const h = { calls: [], asked: [], timers: [], active: true, project: "p1" };
  const cards = {
    setDayTotalMode: (on) => h.calls.push(["mode", on]),
    setDayTotal: (b) => h.calls.push(["total", b.tokens])
  };
  h.day = ClaudeDay.create({
    cards: () => cards,
    fetchTotal: () => new Promise((resolve, reject) => h.asked.push({ resolve, reject })),
    active: () => h.active,
    projectId: () => h.project,
    setTimeout: (fn, ms) => {
      const t = { fn, ms, live: true };
      h.timers.push(t);
      return t;
    },
    clearTimeout: (t) => (t.live = false)
  });
  h.pending = (ms) => h.timers.filter((t) => t.live && t.ms === ms);
  h.totals = () => h.calls.filter((c) => c[0] === "total").map((c) => c[1]);
  return h;
}
const body = (tokens, projectId = "p1") => ({ ok: true, projectId, tokens });
const settle = () => new Promise((r) => setImmediate(r));

test("Live on Claude Code asks, and the answer turns the day total on", async () => {
  const h = harness();
  h.day.sync();
  assert.strictEqual(h.asked.length, 1);
  assert.deepStrictEqual(h.totals(), []);
  h.asked[0].resolve(body(15));
  await settle();
  assert.deepStrictEqual(h.calls.slice(-2), [
    ["mode", true],
    ["total", 15]
  ]);
});

test("not Live on Claude Code: nothing is asked and no timer runs", () => {
  const h = harness();
  h.active = false;
  h.day.sync();
  h.day.liveRow();
  assert.strictEqual(h.asked.length, 0);
  assert.strictEqual(h.timers.length, 0);
});

test("a late answer after a project switch or after leaving is dropped", async () => {
  const h = harness();
  h.day.sync();
  h.project = "p2";
  h.day.sync();
  h.asked[0].resolve(body(1));
  await settle();
  assert.deepStrictEqual(h.totals(), []);
  h.active = false;
  h.day.sync();
  h.asked[1].resolve(body(2, "p2"));
  await settle();
  assert.deepStrictEqual(h.totals(), []);
  assert.deepStrictEqual(h.calls[h.calls.length - 1], ["mode", false]);
});

test("a refusal, a failure and another project's body leave the bench alone", async () => {
  const h = harness();
  h.day.sync();
  h.asked[0].resolve(null);
  h.day.sync();
  h.asked[1].reject(new Error("away"));
  h.day.sync();
  h.asked[2].resolve(body(3, "p9"));
  await settle();
  assert.deepStrictEqual(h.totals(), []);
});

test("live rows share one delayed request; the minute tick asks again", () => {
  const h = harness();
  h.day.sync();
  h.day.liveRow();
  h.day.liveRow();
  assert.strictEqual(h.pending(15000).length, 1);
  h.pending(15000)[0].fn();
  assert.strictEqual(h.asked.length, 2);
  assert.strictEqual(h.pending(60000).length, 1);
  h.pending(60000)[0].fn();
  assert.strictEqual(h.asked.length, 3);
});

test("leaving cancels both timers", () => {
  const h = harness();
  h.day.sync();
  h.day.liveRow();
  h.active = false;
  h.day.sync();
  assert.strictEqual(h.timers.filter((t) => t.live).length, 0);
});
