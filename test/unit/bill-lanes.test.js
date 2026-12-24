/**
 * Session Bill lanes, data layer: parser rows -> wire events -> bill-math. Each model row is
 * split into the parent's "main" lane plus one lane per subagent instance.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const P = require("../../lib/claude-code-parse");
const W = require("../../lib/claude-code-wire");
const L = require("../helpers/claude-lines");
const I = require("../../lib/claude-code-ingest");
const { mkTmp, rmTmp, runCleanup } = require("../helpers/tmp");

const SOURCE = path.resolve(__dirname, "..", "..", "dashboard", "bill-math.js");
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(SOURCE, "utf8"), sandbox, { filename: SOURCE });
const M = sandbox.window.WorkshopBillMath;

const EOL = String.fromCharCode(10);
const PARTS = ["in", "out", "cacheRead", "cacheWrite"];

/** One assistant usage event as the bridge serves it. `n` 0 is the parent. */
function event(state, n, model, input, id) {
  const raw = JSON.parse(
    L.assistant([{ type: "text", text: "x" }], {
      id,
      model,
      usage: { input_tokens: input, output_tokens: 10, cache_read_input_tokens: 5 }
    })
  );
  if (n) Object.assign(raw, { isSidechain: true, agentId: "agent" + n });
  const rows = P.parseLine(raw, state, {
    source: n ? "subagent:" + n : "session",
    meta: n ? { agentType: "reviewer" } : undefined
  });
  return W.eventFromRow(rows.find((r) => r.usage));
}

/** Feed events the way the Bill does: the model row, then its lane. */
function bill(events) {
  const usage = M.emptyUsage();
  for (const ev of events) {
    const key = M.normalizeModel(ev.usage.model, ev.usage.role);
    const parts = M.usageParts(ev.usage);
    M.addParts(usage[key], parts);
    M.addLane(usage[key], ev.usage, parts);
  }
  return usage;
}

const ids = (bucket) => Array.from(bucket.lanes || [], (l) => l.id);

function assertLanesSum(bucket) {
  for (const part of PARTS) {
    const sum = (bucket.lanes || []).reduce((n, l) => n + l[part], 0);
    assert.equal(sum, bucket[part], part);
    const long = (bucket.lanes || []).reduce((n, l) => n + l.long[part], 0);
    assert.equal(long, bucket.long[part], "long " + part);
  }
}

test("mixed models: main and each subagent instance get their own lane per model row", () => {
  const st = P.createState();
  const usage = bill([
    event(st, 0, "claude-opus-5-5", 100, "m1"),
    event(st, 1, "claude-opus-5-5", 200, "m2"),
    event(st, 2, "claude-sonnet-5-5", 300, "m3"),
    event(st, 3, "claude-haiku-5-5", 400, "m4"),
    event(st, 4, "claude-haiku-5-5", 200000, "m5"),
    event(st, 1, "claude-opus-5-5", 50, "m6")
  ]);
  assert.deepEqual(ids(usage.opus), ["main", "subagent:1"]);
  assert.deepEqual(ids(usage.sonnet), ["subagent:2"]);
  assert.deepEqual(ids(usage.haiku), ["subagent:3", "subagent:4"]);
  assert.equal(usage.opus.lanes[1].in, 250);
  assert.equal(usage.opus.lanes[1].role, usage.sonnet.lanes[0].role);
  assert.equal(usage.opus.lanes[0].role, "parent");
  for (const key of ["opus", "sonnet", "haiku"]) assertLanesSum(usage[key]);
});

test("12 instances keep a lane; the 13th onward fold into other; main is not counted", () => {
  const st = P.createState();
  const subs = (count) =>
    Array.from({ length: count }, (_, i) =>
      event(st, i + 1, "claude-opus-5-5", 10, "c" + count + "_" + i)
    );
  const first12 = Array.from({ length: 12 }, (_, i) => "subagent:" + (i + 1));
  assert.deepEqual(ids(bill(subs(1)).opus), ["subagent:1"]);
  assert.deepEqual(ids(bill(subs(12)).opus), first12);

  const events = [event(st, 0, "claude-opus-5-5", 7, "p"), ...subs(14)];
  /* later rows: a kept instance stays in its lane, a folded one stays in other */
  events.push(event(st, 1, "claude-opus-5-5", 20, "late1"));
  events.push(event(st, 14, "claude-opus-5-5", 30, "late14"));
  /* the cap is per model */
  events.push(event(st, 15, "claude-sonnet-5-5", 10, "s15"));
  const usage = bill(events);
  assert.deepEqual(ids(usage.opus), ["main", ...first12, "other"]);
  assert.equal(usage.opus.lanes[1].in, 30);
  assert.equal(usage.opus.lanes[13].in, 10 + 10 + 30);
  assert.deepEqual(ids(usage.sonnet), ["subagent:15"]);
  assertLanesSum(usage.opus);

  /* the parent arriving after the cap is full still gets main */
  const late = bill([...subs(13), event(st, 0, "claude-opus-5-5", 7, "p2")]);
  assert.deepEqual(ids(late.opus), [...first12, "other", "main"]);
});

test("Cursor and Demo rows (no lane) add no lanes; totals ignore lanes", () => {
  const usage = M.emptyUsage();
  for (const row of [
    { role: "explorer", in: 10, out: 2 },
    { model: "haiku", in: 10, out: 2, lane: "" },
    null
  ]) {
    M.addLane(usage.haiku, row, M.usageParts(row));
  }
  assert.equal(usage.haiku.lanes, undefined);

  const st = P.createState();
  const withLanes = bill([event(st, 1, "claude-opus-5-5", 100, "t1")]);
  const without = JSON.parse(JSON.stringify(withLanes));
  delete without.opus.lanes;
  assert.equal(M.sessionCostTotal(withLanes), M.sessionCostTotal(without));
  assert.equal(M.usageGrandTotal(withLanes), M.usageGrandTotal(without));
});

test("a lane id or role that is not a fixed shape never reaches a lane or an event", () => {
  const usage = M.emptyUsage();
  const bad = ["/home/user/proj-demo", "subagent:", "subagent:1234567", "agent1", 5, "main "];
  for (const lane of bad) M.addLane(usage.opus, { lane, in: 1 }, M.usageParts({ in: 1 }));
  assert.equal(usage.opus.lanes, undefined);
  M.addLane(usage.opus, { lane: "main", role: "/home/user" }, M.usageParts({ in: 1 }));
  assert.equal(usage.opus.lanes[0].role, "");
  M.addLane(usage.sonnet, { lane: "main" }, M.usageParts({}));
  assert.equal(usage.sonnet.lanes, undefined, "an empty row takes no lane");

  const lane = (source, role) =>
    W.eventFromRow({ role, source, usage: { model: "opus", role, in: 1 } }).usage.lane;
  assert.equal(lane("session", "parent"), "main");
  assert.equal(lane("subagent:3", "parent"), "subagent:3");
  assert.equal(lane("session", "worker"), "other", "an inline sidechain is not main");
  assert.equal(lane("/home/user/proj-demo", "worker"), "other");
});

test("15 instances: main + 12 lanes + other (3) sum exactly to the model row", () => {
  const st = P.createState();
  const events = [event(st, 0, "claude-opus-5-5", 1000, "p")];
  for (let n = 1; n <= 15; n++) events.push(event(st, n, "claude-opus-5-5", n, "a" + n));
  /* more rows from folded instances do not raise the count */
  events.push(event(st, 13, "claude-opus-5-5", 100, "again13"));
  const { opus } = bill(events);
  assert.equal(opus.lanes.length, 14);
  assert.equal(opus.lanes[0].id, "main");
  assert.equal(opus.lanes[13].id, "other");
  assert.equal(opus.lanes[13].count, 3);
  assert.equal(opus.in, 1000 + 120 + 100, "the model row stays inclusive");
  assert.equal(opus.out, 170);
  assert.equal(opus.cacheRead, 85);
  assert.equal(opus.lanes[13].in, 13 + 14 + 15 + 100);
  assertLanesSum(opus);
  /* the count survives the Bill's snapshot copy */
  const copy = JSON.parse(JSON.stringify(opus));
  M.addLane(copy, { lane: "subagent:14", in: 1 }, M.usageParts({ in: 1 }));
  assert.equal(copy.lanes[13].count, 3);
});

test("lane numbering stays stable across a /clear in the same session", async () => {
  const dir = mkTmp("bill-lanes-");
  let cleanupErrors = [];
  try {
    const sub = path.join(dir, "s1", "subagents");
    fs.mkdirSync(sub, { recursive: true });
    const parent = path.join(dir, "s1.jsonl");
    const usageLine = (id, input, agent) => {
      const raw = JSON.parse(
        L.assistant([{ type: "text", text: "x" }], {
          id,
          model: "claude-opus-5-5",
          usage: { input_tokens: input, output_tokens: 10 }
        })
      );
      if (agent) Object.assign(raw, { isSidechain: true, agentId: agent });
      return JSON.stringify(raw);
    };
    const append = (file, lines) =>
      fs.appendFileSync(file, lines.map((l) => l + EOL).join(""), "utf8");
    const child = (name) => path.join(sub, "agent-" + name + ".jsonl");

    let t = Date.now();
    const ingest = I.createClaudeCodeIngest({ projectDir: dir, now: () => t });
    const events = [];
    const poll = () => {
      for (let i = 0; i < 5; i++) {
        t += 31000;
        for (const row of ingest.poll()) {
          if (row.usage) events.push(W.eventFromRow(row));
        }
      }
    };

    append(parent, [usageLine("p1", 1)]);
    append(child("b1"), [usageLine("c1", 10, "b1")]);
    append(child("b2"), [usageLine("c2", 20, "b2")]);
    poll();

    /* the real post-/clear shapes: caveat, command, stdout */
    append(parent, [L.localCommandCaveat(), L.clearCommand(), L.localCommandStdout()]);
    /* the new child sorts before the older ones, so numbering by name order would show */
    append(child("a0"), [usageLine("c3", 30, "a0")]);
    append(child("b1"), [usageLine("c4", 5, "b1")]);
    poll();

    const { opus } = bill(events);
    assert.deepEqual(ids(opus), ["main", "subagent:1", "subagent:2", "subagent:3"]);
    assert.deepEqual(
      Array.from(opus.lanes, (l) => l.in),
      [1, 10 + 5, 20, 30]
    );
    assertLanesSum(opus);
  } finally {
    cleanupErrors = await runCleanup([() => rmTmp(dir)]);
  }
  assert.deepEqual(cleanupErrors, []);
});
