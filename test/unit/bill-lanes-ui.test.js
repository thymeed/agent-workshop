/**
 * Session Bill lanes in the DOM: wire events -> the real bill.js addUsage -> lane rows.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const W = require("../../lib/claude-code-wire");

const ROOT = path.resolve(__dirname, "..", "..", "dashboard");
const KEYS = ["opus", "fable", "sonnet", "haiku", "explorer", "researcher"];

/** Just enough DOM for a table body. innerHTML is deliberately absent. */
function makeEl() {
  const el = {
    textContent: "",
    className: "",
    hidden: false,
    style: {},
    attrs: {},
    children: [],
    parentNode: null,
    setAttribute: (k, v) => (el.attrs[k] = String(v)),
    appendChild: (c) => el.insertBefore(c, null),
    insertBefore(c, ref) {
      if (c.parentNode) c.parentNode.removeChild(c);
      const at = ref ? el.children.indexOf(ref) : el.children.length;
      el.children.splice(at, 0, c);
      c.parentNode = el;
      return c;
    },
    removeChild(c) {
      el.children.splice(el.children.indexOf(c), 1);
      c.parentNode = null;
      return c;
    },
    get nextSibling() {
      const p = el.parentNode;
      return (p && p.children[p.children.indexOf(el) + 1]) || null;
    },
    ownerDocument: { createElement: () => makeEl() }
  };
  return el;
}

function load(opts = {}) {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  for (const file of ["bill-math.js", "bill.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), sandbox, { filename: file });
  }
  const mod = sandbox.window.WorkshopBill;
  const billMath = sandbox.window.WorkshopBillMath;
  const body = makeEl();
  const billEls = {};
  for (const key of KEYS) {
    const tr = body.appendChild(makeEl());
    tr.key = key;
    const cells = [0, 1, 2, 3, 4].map(() => tr.appendChild(makeEl()));
    billEls[key + "Name"] = cells[0];
    billEls[key + "In"] = cells[1];
    billEls[key + "Out"] = cells[2];
    billEls[key + "Cost"] = cells[4];
  }
  for (const key of ["sessionTotal", "allOpus", "multiplier", "savingsNote"]) {
    billEls[key] = makeEl();
  }
  for (const key of ["shareOpus", "shareFable", "shareSonnet", "shareHaiku"]) {
    billEls[key] = makeEl();
  }
  const state = { subs: 0, usage: billMath.emptyUsage() };
  const view = { cardNames: opts.cardNames !== false };
  mod.init({
    state,
    billEls,
    billMath,
    hud: {},
    getMode: () => "live",
    cardNames: () => view.cardNames,
    cards: () => null,
    tipSpark: () => {}
  });
  /* The lane rows shown under one model row, as [label, in, out, cost]. */
  function lanes(key) {
    const out = [];
    let i = body.children.findIndex((r) => r.key === key) + 1;
    for (; i < body.children.length && !body.children[i].key; i++) {
      const c = body.children[i].children;
      out.push([c[0].textContent, c[1].textContent, c[2].textContent, c[4].textContent]);
    }
    return out;
  }
  const labels = (key) => lanes(key).map((l) => l[0]);
  const legacy = () => ["explorer", "researcher"].map((k) => billEls[k + "Name"].parentNode.hidden);
  return { mod, state, billEls, billMath, body, lanes, labels, legacy, view };
}

/** One usage row as app.js hands it to the Bill. `n` 0 is the parent. */
function row(n, role, model, input, out = 0) {
  return W.eventFromRow({
    role,
    source: n ? "subagent:" + n : "session",
    usage: { model, role, in: input, out, cacheRead: 0, cacheWrite: 0, promptTokens: input }
  }).usage;
}

test("mixed models: lanes are labelled by role, main first, in place of the legacy rows", () => {
  const t = load();
  /* a subagent is seen before the parent: main still comes first */
  t.mod.addUsage(row(1, "reviewer", "opus", 1000000));
  t.mod.addUsage(row(0, "parent", "opus", 2000000));
  t.mod.addUsage(row(2, "worker", "opus", 10));
  t.mod.addUsage(row(3, "reviewer", "opus", 10));
  t.mod.addUsage(row(4, "planner", "sonnet", 10));
  t.mod.addUsage(row(5, "researcher", "haiku", 200000, 1000000));
  t.mod.addUsage(row(6, "mystery", "haiku", 10));

  assert.deepEqual(t.labels("opus"), ["main", "reviewer 1", "worker 1", "reviewer 2"]);
  assert.deepEqual(t.labels("sonnet"), ["planner 1"]);
  assert.deepEqual(t.labels("haiku"), ["researcher 1", "subagent 1"]);
  assert.deepEqual(t.labels("fable"), []);
  assert.deepEqual(t.lanes("opus")[0], ["main", "2.0M", "0", "$8.00"]);
  assert.deepEqual(t.lanes("opus")[1], ["reviewer 1", "1.0M", "0", "$4.00"]);
  assert.equal(t.lanes("haiku")[0][2], "1.0M");
  assert.deepEqual(t.legacy(), [true, true]);

  /* a long-prompt lane is priced at the long tier, like its model row */
  const m = t.billMath;
  const lane = t.state.usage.haiku.lanes[0];
  assert.ok(lane.long.in > 0, "fixture reaches the long tier");
  assert.equal(t.lanes("haiku")[0][3], m.formatMoney(m.bucketCost("haiku", lane)));

  /* repainting reuses the rows; a reset removes them and brings the legacy rows back */
  const count = t.body.children.length;
  t.mod.render();
  assert.equal(t.body.children.length, count);
  t.mod.resetUsage();
  assert.equal(t.body.children.length, KEYS.length);
  assert.deepEqual(t.legacy(), [true, true]);
});

test("15 instances: main, 12 lanes, other (3), summing to the model row", () => {
  const t = load();
  t.mod.addUsage(row(0, "parent", "opus", 1000000));
  for (let n = 1; n <= 15; n++) t.mod.addUsage(row(n, "worker", "opus", 1000000));
  const names = Array.from({ length: 12 }, (_, i) => "worker " + (i + 1));
  assert.deepEqual(t.labels("opus"), ["main", ...names, "other (3)"]);
  assert.deepEqual(t.lanes("opus")[13], ["other (3)", "3.0M", "0", "$12.00"]);
  const dollars = t.lanes("opus").reduce((n, l) => n + Number(l[3].slice(1)), 0);
  assert.equal(dollars, 64);
  assert.equal(t.billEls.opusCost.textContent, "$64.00");

  const snap = t.mod.snapshot();
  t.mod.resetUsage();
  t.mod.restore(snap);
  assert.equal(t.labels("opus")[13], "other (3)");
});

test("rows without a lane (Demo, Cursor) keep the legacy sub-rows and add no rows", () => {
  const t = load({ cardNames: false });
  t.mod.render();
  t.mod.addUsage({ role: "explorer", in: 100, out: 5 });
  t.mod.addUsage({ role: "researcher", in: 200, out: 5 });
  assert.equal(t.body.children.length, KEYS.length);
  assert.deepEqual(t.legacy(), [false, false]);
  assert.equal(t.billEls.explorerIn.textContent, "100");
  assert.equal(t.billEls.researcherIn.textContent, "200");
  assert.equal(t.billEls.haikuIn.textContent, "300");
});

test("one instance, exactly 12, then 13: other appears only past the cap", () => {
  const t = load();
  t.mod.addUsage(row(1, "worker", "opus", 10));
  assert.deepEqual(t.labels("opus"), ["worker 1"]);
  for (let n = 2; n <= 12; n++) t.mod.addUsage(row(n, "worker", "opus", 10));
  assert.equal(t.labels("opus").length, 12);
  assert.equal(t.labels("opus")[11], "worker 12");
  t.mod.addUsage(row(13, "worker", "opus", 10));
  assert.equal(t.labels("opus")[12], "other (1)");
});

/** An inline sidechain row: its lane id is the literal "other", not a folded instance. */
function inlineRow(model, input) {
  return {
    model,
    role: "worker",
    in: input,
    out: 0,
    cacheRead: 0,
    cacheWrite: 0,
    promptTokens: input,
    lane: "other"
  };
}

test("2 subagents show no other lane", () => {
  const t = load();
  t.mod.addUsage(row(0, "parent", "opus", 100));
  t.mod.addUsage(row(1, "worker", "opus", 10));
  t.mod.addUsage(row(2, "worker", "opus", 10));
  assert.deepEqual(t.labels("opus"), ["main", "worker 1", "worker 2"]);
});

test("13 subagents show other (1); 15 show other (3)", () => {
  const t13 = load();
  for (let n = 1; n <= 13; n++) t13.mod.addUsage(row(n, "worker", "opus", 10));
  assert.equal(t13.labels("opus")[12], "other (1)");
  const t15 = load();
  for (let n = 1; n <= 15; n++) t15.mod.addUsage(row(n, "worker", "opus", 10));
  assert.equal(t15.labels("opus")[12], "other (3)");
});

test("sidechain rows mixed with 13 subagents give the same other (1)", () => {
  const t = load();
  for (let n = 1; n <= 13; n++) t.mod.addUsage(row(n, "worker", "opus", 10));
  t.mod.addUsage(inlineRow("opus", 5));
  t.mod.addUsage(inlineRow("opus", 5));
  assert.equal(t.labels("opus")[12], "other (1)");
  assert.equal(t.billEls.opusCost.textContent !== "", true);
});

test("2 subagents plus sidechain rows show plain other, with the sidechain usage kept", () => {
  const t = load();
  t.mod.addUsage(row(1, "worker", "opus", 10));
  t.mod.addUsage(row(2, "worker", "opus", 10));
  t.mod.addUsage(inlineRow("opus", 40));
  assert.deepEqual(t.labels("opus"), ["worker 1", "worker 2", "other"]);
  assert.deepEqual(t.lanes("opus")[2], ["other", "40", "0", t.lanes("opus")[2][3]]);
  const bucket = t.state.usage.opus;
  const sum = bucket.lanes.reduce((n, l) => n + l.in, 0);
  assert.equal(sum, bucket.in);
  assert.equal(bucket.in, 60);
});

test("a subagent lane id takes 1 to 6 digits, no fewer and no more", () => {
  const m = load().billMath;
  const idsFor = (lane) => {
    const bucket = m.emptyBucket();
    m.addLane(bucket, { lane, role: "worker" }, m.usageParts({ in: 10 }));
    return Array.from(bucket.lanes || [], (l) => l.id);
  };
  for (const id of ["subagent:1", "subagent:12345", "subagent:123456"]) {
    assert.deepEqual(idsFor(id), [id]);
  }
  for (const id of ["subagent:1234567", "subagent:", "xsubagent:1"]) {
    assert.deepEqual(idsFor(id), [], id);
  }
});

test("a sidechain other lane does not take one of the 12 subagent places", () => {
  const t = load();
  for (let n = 1; n <= 11; n++) t.mod.addUsage(row(n, "worker", "opus", 10));
  t.mod.addUsage(inlineRow("opus", 5));
  t.mod.addUsage(row(12, "worker", "opus", 10));
  const names = Array.from({ length: 12 }, (_, i) => "worker " + (i + 1));
  assert.deepEqual(t.labels("opus"), [...names, "other"]);
});

test("a sidechain row before 13 subagents: 12 lanes and other (1), its usage kept", () => {
  const t = load();
  t.mod.addUsage(inlineRow("opus", 40));
  for (let n = 1; n <= 13; n++) t.mod.addUsage(row(n, "worker", "opus", 10));
  const names = Array.from({ length: 12 }, (_, i) => "worker " + (i + 1));
  assert.deepEqual(t.labels("opus"), [...names, "other (1)"]);
  assert.equal(t.lanes("opus")[12][1], "50");
  const bucket = t.state.usage.opus;
  assert.equal(
    bucket.lanes.reduce((n, l) => n + l.in, 0),
    170
  );
  assert.equal(bucket.in, 170);
  assert.equal(t.billEls.opusIn.textContent, "170");
});

test("the Bill grid tooltip says how each source splits its rows", () => {
  const html = fs.readFileSync(path.join(ROOT, "..", "model-routing-dashboard.html"), "utf8");
  const table = /<table[^>]*class="bill-grid"[^>]*>/.exec(html);
  assert.ok(table, "the bill grid table is in the page");
  const detail = /data-tip-detail="([^"]*)"/.exec(table[0]);
  assert.ok(detail, "the bill grid has a tooltip detail");
  assert.equal(
    detail[1],
    "In = uncached + cache read + cache write · each part × its published rate · " +
      "Claude Code lists a lane per agent; Cursor and Demo split Haiku into explorer + researcher"
  );
});

test("a lane row's In tip names the lane and lists that lane's own input parts", () => {
  const t = load();
  const send = (n, input, cacheRead, cacheWrite) =>
    t.mod.addUsage(
      W.eventFromRow({
        role: "worker",
        source: "subagent:" + n,
        usage: {
          model: "opus",
          role: "worker",
          in: input,
          out: 0,
          cacheRead,
          cacheWrite,
          promptTokens: input + cacheRead + cacheWrite
        }
      }).usage
    );
  send(1, 11, 22, 33);
  send(2, 100, 200, 300);
  const at = t.body.children.findIndex((r) => r.key === "opus");
  const tip = (i) => t.body.children[at + i].children[1].attrs;
  assert.equal(tip(1)["data-tip"], "worker 1 input");
  assert.equal(tip(1)["data-tip-detail"], "uncached 11 · cache read 22 · cache write 33");
  assert.equal(tip(2)["data-tip"], "worker 2 input");
  assert.equal(tip(2)["data-tip-detail"], "uncached 100 · cache read 200 · cache write 300");
});

test("Claude Code with no usage hides the legacy Haiku sub-rows", () => {
  const t = load();
  t.mod.render();
  assert.deepEqual(t.legacy(), [true, true]);
  assert.equal(t.billEls.explorerName.parentNode.hidden, true);
});

test("Claude Code with only non-Haiku usage hides the legacy Haiku sub-rows", () => {
  const t = load();
  t.mod.addUsage(row(0, "parent", "opus", 1000));
  t.mod.addUsage(row(1, "worker", "sonnet", 10));
  t.mod.render();
  assert.deepEqual(t.legacy(), [true, true]);
});

test("Claude Code hides the legacy sub-rows after a reset too", () => {
  const t = load();
  t.mod.addUsage(row(5, "researcher", "haiku", 200));
  t.mod.resetUsage();
  assert.deepEqual(t.legacy(), [true, true]);
});

test("switching source alone (syncLabels) shows the legacy rows off Claude Code and hides them back", () => {
  const t = load({ cardNames: false });
  t.mod.render();
  assert.deepEqual(t.legacy(), [false, false]);
  t.view.cardNames = true;
  t.mod.syncLabels();
  assert.deepEqual(t.legacy(), [true, true]);
  t.view.cardNames = false;
  t.mod.syncLabels();
  assert.deepEqual(t.legacy(), [false, false]);
});

test("Demo and Cursor hide the legacy sub-rows only when Haiku lanes exist", () => {
  const t = load({ cardNames: false });
  t.mod.render();
  assert.deepEqual(t.legacy(), [false, false]);
  t.mod.addUsage(row(5, "researcher", "haiku", 200));
  assert.deepEqual(t.legacy(), [true, true]);
  t.mod.resetUsage();
  assert.deepEqual(t.legacy(), [false, false]);
});
