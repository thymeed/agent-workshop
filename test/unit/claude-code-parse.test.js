/**
 * Tests for lib/claude-code-parse.js. Fixture tests use the sanitized real-shape sessions
 * (all text is "S1", cost-state numbers are zeroed). Per-model token tests use small
 * hand-built lines, labelled SYNTHETIC. Nothing here touches disk except reading fixtures.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const P = require("../../lib/claude-code-parse");

const WIN = path.join(__dirname, "..", "fixtures", "claude-code", "real", "C--proj-demo");
const WSL = path.join(__dirname, "..", "fixtures", "claude-code", "real", "-home-user-demo");
const SUB = path.join(WIN, "s1", "subagents");

const lines = (file) =>
  fs.readFileSync(file, "utf8").split("\n").map(P.parseJsonLine).filter(Boolean);
const readMeta = (n) => JSON.parse(fs.readFileSync(path.join(SUB, n), "utf8"));

function parseSession() {
  const state = P.createState();
  const rows = [];
  const feed = (file, opts) => {
    for (const o of lines(file)) rows.push(...P.parseLine(o, state, opts));
  };
  feed(path.join(WIN, "s1.jsonl"), { source: "s1.jsonl" });
  for (const a of ["a1", "a2"]) {
    feed(path.join(SUB, `agent-${a}.jsonl`), {
      source: `agent-${a}.jsonl`,
      meta: readMeta(`agent-${a}.meta.json`)
    });
  }
  return { state, rows };
}

/* SYNTHETIC builders */
const asst = (id, model, usage, blocks, extra) => ({
  type: "assistant",
  isSidechain: false,
  timestamp: "2026-01-01T00:00:00.000Z",
  sessionId: "sess",
  uuid: "u-" + Math.random(),
  message: { id, model, role: "assistant", content: blocks, usage },
  ...extra
});
const u = (inn, out, cr, cw) => ({
  input_tokens: inn,
  output_tokens: out,
  cache_read_input_tokens: cr || 0,
  cache_creation_input_tokens: cw || 0
});
const text = [{ type: "text", text: "SECRET-REPLY" }];

const OPUS = "claude-opus-5-5";
const effortLine = (effort, blocks, extra, model) =>
  asst("e", model || OPUS, u(1, 1), blocks || text, { effort, ...extra });

test("effort: every row of an assistant line carries it", () => {
  const state = P.createState();
  const blocks = [
    { type: "thinking", thinking: "x" },
    ...text,
    { type: "tool_use", id: "toolu_r", name: "Read", input: { file_path: "a.js" } },
    { type: "tool_use", id: "toolu_w", name: "Agent", input: { subagent_type: "worker" } }
  ];
  const rows = P.parseLine(effortLine("high", blocks), state);
  assert.deepEqual(
    rows.map((r) => r.effort),
    ["high", "high", "high", "high"]
  );
  const only = P.parseLine(effortLine("low", []), P.createState());
  assert.deepEqual(
    only.map((r) => [r.message, r.effort]),
    [["working", "low"]]
  );
});

test("effort: a malformed value gives no key and leaves the remembered one", () => {
  const state = P.createState();
  for (const ok of ["a", "abcdefghijkl", "medium"]) {
    assert.equal(P.parseLine(effortLine(ok), state)[0].effort, ok);
    assert.equal(state.roleModels.effort.parent, ok);
  }
  const bad = [undefined, null, 3, {}, ["high"], "", "Medium", " medium", "abcdefghijklm"];
  bad.push("high" + String.fromCharCode(10), "hi" + String.fromCharCode(0x200b) + "gh");
  bad.push("/home/user", "<b>x</b>");
  for (const value of bad) {
    const rows = P.parseLine(effortLine(value), state);
    assert.equal(rows.length, 1);
    assert.equal("effort" in rows[0], false, JSON.stringify(value));
    assert.equal(state.roleModels.effort.parent, "medium", JSON.stringify(value));
  }
});

test("effort: any real model counts, also one the app does not know", () => {
  for (const model of [OPUS, "claude-mythos-5", "gpt-6"]) {
    const state = P.createState();
    const rows = P.parseLine(effortLine("high", text, {}, model), state);
    assert.equal(rows[0].effort, "high", model);
    assert.deepEqual(state.roleModels.effort, { parent: "high" }, model);
  }
});

test("effort: a line without a real model gives no key and no change in the map", () => {
  const none = [undefined, null, 3, {}, "", "   ", "<synthetic>", " <other>", "inherit", "Auto"];
  for (const model of none) {
    const state = P.createState();
    P.parseLine(effortLine("low"), state);
    const line = effortLine("high");
    line.message.model = model;
    const rows = P.parseLine(line, state);
    assert.equal(rows.length, 1);
    assert.equal("effort" in rows[0], false, JSON.stringify(model));
    assert.deepEqual(state.roleModels.effort, { parent: "low" }, JSON.stringify(model));
  }
});

test("effort: a user line is ignored, also one that names a model", () => {
  const state = P.createState();
  const user = P.parseLine(
    { type: "user", effort: "high", message: { role: "user", model: OPUS, content: "task" } },
    state
  );
  assert.equal(user.length, 1);
  assert.equal("effort" in user[0], false);
  assert.deepEqual(state.roleModels.effort, {});
});

test("effort: parent and child keep their own, the delegates row carries the parent's", () => {
  const state = P.createState();
  const call = { type: "tool_use", id: "toolu_w", name: "Agent", input: {} };
  call.input.subagent_type = "worker";
  const delegate = P.parseLine(effortLine("high", [call]), state)[0];
  assert.equal(delegate.kind, "delegates");
  assert.equal(delegate.effort, "high");
  assert.deepEqual(state.roleModels.effort, { parent: "high" });
  const child = { isSidechain: true, agentId: "agent1" };
  const meta = { meta: { agentType: "worker" } };
  const row = P.parseLine(effortLine("low", text, child), state, meta)[0];
  assert.equal(row.effort, "low");
  assert.deepEqual(state.roleModels.effort, { parent: "high", worker: "low" });
  P.parseLine(effortLine("max"), state);
  P.parseLine(effortLine(undefined), state);
  assert.deepEqual(state.roleModels.effort, { parent: "max", worker: "low" });
});

test("fixtures: Agent calls become spawn rows with the right role and model", () => {
  const { rows } = parseSession();
  const spawns = rows.filter((r) => r.type === "spawn" && r.kind === "delegates" && !r.agentId);
  const byTool = Object.fromEntries(spawns.map((r) => [r.toolUseId, r]));
  assert.equal(spawns.length, 2);
  const planner = byTool[readMeta("agent-a1.meta.json").toolUseId];
  const worker = byTool[readMeta("agent-a2.meta.json").toolUseId];
  assert.equal(planner.childRole, "planner");
  assert.equal(planner.routeTo, "planner");
  assert.equal(worker.childRole, "worker");
  assert.equal(worker.modelRaw, "sonnet");
  assert.equal(worker.modelLabel, "Sonnet"); // alias gets its family label
  assert.equal(planner.modelRaw, null); // no model on the call
});

test("fixtures: child files link to their spawn row through meta.toolUseId", () => {
  const { rows } = parseSession();
  for (const a of ["a1", "a2"]) {
    const meta = readMeta(`agent-${a}.meta.json`);
    const child = rows.filter((r) => r.agentId === a && r.type === "spawn");
    assert.equal(child.length, 1, a);
    assert.equal(child[0].toolUseId, meta.toolUseId);
    assert.equal(child[0].role, meta.agentType);
    // every row of that child file carries the same link and role
    for (const r of rows.filter((x) => x.agentId === a)) {
      assert.equal(r.toolUseId, meta.toolUseId);
      assert.equal(r.role, meta.agentType);
    }
  }
  // the planner child ran on the model the parent's Agent result resolved
  const a1 = rows.find((r) => r.agentId === "a1" && r.type === "spawn");
  assert.equal(a1.modelRaw, "claude-opus-5-5");
  assert.equal(a1.modelLabel, "Opus");
});

test("fixtures: each task-notification is emitted once despite enqueue, remove and attachment", () => {
  const { rows } = parseSession();
  const done = rows.filter((r) => r.type === "done");
  assert.equal(done.length, 2);
  assert.deepEqual(done.map((r) => r.agentId).sort(), ["a1", "a2"]);
  const a1 = done.find((r) => r.agentId === "a1");
  assert.equal(a1.subagentTokens, 65901);
  assert.equal(a1.toolUses, 15);
  assert.equal(a1.durationMs, 242239);
  assert.equal(a1.role, "planner");
  assert.equal(a1.statusKnown, true);
});

test("fixtures: rows carry real timestamps and never any transcript text", () => {
  const { rows } = parseSession();
  assert.ok(rows.length > 20);
  for (const r of rows) {
    assert.ok(!Number.isNaN(Date.parse(r.ts)));
    assert.ok(r.ts.startsWith("2026-01-01"), "real timestamp, not now()");
    // every free-text field in the fixtures is "S1": only a tool path may carry it
    const probe = r.activity ? { ...r, message: "", activity: null } : r;
    assert.ok(!JSON.stringify(probe).includes("S1"), JSON.stringify(r));
  }
});

test("fixtures: whole WSL file, including the cut-off tail, parses without throwing", () => {
  const raw = fs.readFileSync(path.join(WSL, "s1.jsonl"), "utf8").split("\n");
  const state = P.createState();
  let parsed = 0;
  let cut = 0;
  for (const l of raw) {
    const o = P.parseJsonLine(l);
    if (!o) {
      if (l.trim()) cut++;
      continue;
    }
    parsed++;
    assert.ok(Array.isArray(P.parseLine(o, state)));
  }
  assert.equal(cut, 1, "exactly the cut-off line is skipped");
  assert.ok(parsed > 3);
});

test("fixtures: the oversize (>8192) line does not throw and makes only a plain turn row", () => {
  const big = fs
    .readFileSync(path.join(WIN, "s1.jsonl"), "utf8")
    .split("\n")
    .find((l) => l.length > 8192);
  const rows = P.parseLine(P.parseJsonLine(big), P.createState());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].message, "task / turn");
  assert.ok(JSON.stringify(rows).length < 1000);
});

test("SYNTHETIC: usage counts once per message.id at the final (last) value", () => {
  const state = P.createState();
  const rows = [];
  // same id on three block lines; usage grows 3 -> 3 -> 2381 output tokens
  for (const out of [3, 3, 2381]) {
    rows.push(
      ...P.parseLine(asst("m1", "claude-opus-5-5", u(2, out, 100, 50), text), state, {
        source: "p.jsonl"
      })
    );
  }
  const total = rows.reduce((n, r) => n + (r.usage ? r.usage.out : 0), 0);
  assert.equal(total, 2381);
  assert.deepEqual(P.usageTotals(state), {
    opus: { in: 2, out: 2381, cacheRead: 100, cacheWrite: 50 }
  });
  // a replay of the final line adds nothing
  const again = P.parseLine(asst("m1", "claude-opus-5-5", u(2, 2381, 100, 50), text), state);
  assert.equal(again[0].usage, null);
  assert.equal(P.usageTotals(state).opus.out, 2381);
});

test("SYNTHETIC: per-model totals split by message.model; partial usage never shrinks or throws", () => {
  const state = P.createState();
  P.parseLine(asst("a", "claude-opus-5-5", u(10, 20), text), state);
  P.parseLine(asst("b", "claude-sonnet-5-5", u(1, 2, 3, 4), text), state);
  P.parseLine(asst("c", "claude-haiku-5-5", u(5, 6), text), state);
  // partial-usage line: only output_tokens, then a line with fewer tokens than before
  P.parseLine(asst("a", "claude-opus-5-5", { output_tokens: 5 }, text), state);
  P.parseLine(asst("d", "claude-haiku-5-5", { output_tokens: 7 }, text), state);
  const t = P.usageTotals(state);
  assert.deepEqual(t.opus, { in: 10, out: 20, cacheRead: 0, cacheWrite: 0 });
  assert.deepEqual(t.sonnet, { in: 1, out: 2, cacheRead: 3, cacheWrite: 4 });
  assert.deepEqual(t.haiku, { in: 5, out: 13, cacheRead: 0, cacheWrite: 0 });
});

test("SYNTHETIC: usage rides the first row of a line only; usage-only line gets a working row", () => {
  const state = P.createState();
  const two = asst("m", "claude-opus-5-5", u(1, 9), [
    { type: "thinking", thinking: "SECRET-THINK" },
    { type: "text", text: "SECRET-REPLY" }
  ]);
  const rows = P.parseLine(two, state);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].usage.out, 9);
  assert.equal(rows[1].usage, null);
  const bare = P.parseLine(asst("n", "claude-opus-5-5", u(1, 4), []), state);
  assert.equal(bare.length, 1);
  assert.equal(bare[0].message, "working");
  assert.equal(bare[0].usage.model, "opus");
  assert.ok(!JSON.stringify([rows, bare]).includes("SECRET"));
});

test("SYNTHETIC: tool rows keep kind and path, drop patterns and prompts", () => {
  const state = P.createState();
  const tools = [
    { type: "tool_use", id: "t1", name: "Bash", input: {} },
    { type: "tool_use", id: "t2", name: "Read", input: { file_path: "/a/b.js" } },
    { type: "tool_use", id: "t3", name: "Grep", input: { pattern: "SECRET-PATTERN" } },
    { type: "tool_use", id: "t4", name: "mcp__x__thing", input: { q: "SECRET-Q" } }
  ];
  const rows = P.parseLine(asst("m", "claude-opus-5-5", u(1, 1), tools), state);
  assert.deepEqual(
    rows.map((r) => r.message),
    ["run · Bash", "read · /a/b.js", "search · Grep", "tool · mcp__x__thing"]
  );
  assert.ok(!JSON.stringify(rows).includes("SECRET"));
});

test("SYNTHETIC: roles outside the five map by resolved model", () => {
  assert.equal(P.resolveRole("planner"), "planner");
  assert.equal(P.resolveRole("Reviewer"), "reviewer");
  assert.equal(P.resolveRole("Explore", "claude-haiku-5-5"), "researcher");
  assert.equal(P.resolveRole("general-purpose", "sonnet"), "worker");
  assert.equal(P.resolveRole("custom", "claude-opus-5-5"), "planner");
  assert.equal(P.resolveRole("custom", ""), "worker");
  assert.equal(P.resolveRole("custom", "inherit"), "worker");
  assert.equal(P.resolveRole("lead"), "parent");
});

test("SYNTHETIC: Agent call with an unrecognized type and placeholder model", () => {
  const call = {
    type: "tool_use",
    id: "tX",
    name: "Agent",
    input: {
      subagent_type: "Explore",
      model: "inherit",
      prompt: "SECRET-PROMPT",
      description: "SECRET-D"
    }
  };
  const rows = P.parseLine(asst("m", "claude-opus-5-5", u(1, 1), [call]), P.createState());
  assert.equal(rows[0].childRole, "worker");
  assert.equal(rows[0].modelRaw, null);
  assert.equal(rows[0].message, "delegates · Explore");
  assert.ok(!JSON.stringify(rows).includes("SECRET"));
});

test("SYNTHETIC: notification dedupe is per tool-use id; unknown status is flagged; failures are errors", () => {
  const state = P.createState();
  const note = (id, status) => ({
    type: "queue-operation",
    operation: "enqueue",
    timestamp: "2026-01-01T00:00:00.000Z",
    content: `<task-notification><task-id>x</task-id><tool-use-id>${id}</tool-use-id><status>${status}</status><result>SECRET-RESULT</result></task-notification>`
  });
  assert.equal(P.parseLine(note("t1", "completed"), state)[0].type, "done");
  assert.deepEqual(P.parseLine(note("t1", "completed"), state), []);
  assert.equal(P.parseLine(note("t2", "failed"), state)[0].type, "error");
  const weird = P.parseLine(note("t3", "exploded"), state)[0];
  assert.equal(weird.type, "turn");
  assert.equal(weird.statusKnown, false);
  assert.ok(!JSON.stringify(weird).includes("SECRET"));
  // a notification with no tool-use id is ignored, not guessed at
  assert.deepEqual(
    P.parseLine(
      { type: "queue-operation", content: "<task-notification></task-notification>" },
      state
    ),
    []
  );
});

test("bad, empty and unknown input never throws", () => {
  const state = P.createState();
  const inputs = [
    null,
    undefined,
    0,
    "str",
    [],
    {},
    { type: "assistant" },
    { type: "assistant", message: "x" },
    { type: "assistant", message: { content: "x", usage: "bad" } },
    { type: "assistant", message: { content: [null, 1, {}, { type: "tool_use" }] } },
    { type: "user", message: { content: [null] } },
    { type: "queue-operation", content: 5 },
    { type: "totally-new-line-type", x: 1 },
    { type: "cost-state", modelUsage: {} }
  ];
  for (const i of inputs) assert.ok(Array.isArray(P.parseLine(i, state)), JSON.stringify(i));
  assert.deepEqual(P.parseLine({ type: "assistant", message: { content: [] } }, null), []);
  assert.deepEqual(P.parseLine({ type: "mode" }, state), []);
  assert.deepEqual(P.parseLine({ type: "cost-state" }, state), []);
  assert.equal(P.parseJsonLine(""), null);
  assert.equal(P.parseJsonLine('{"type":"cost-state","k":'), null);
  assert.equal(P.parseJsonLine("[1]"), null);
  assert.equal(P.parseMeta("x"), null);
  assert.equal(P.parseMeta(null), null);
});

test("child spawn row: first user line only, once, prompt not copied; meta alone is enough", () => {
  const state = P.createState();
  // a1-like: pickedEffortModel is sonnet but the child ran opus; it must not label the spawn
  const meta = { agentType: "reviewer", toolUseId: "tR", pickedEffortModel: "claude-sonnet-5-5" };
  const first = {
    type: "user",
    isSidechain: true,
    agentId: "ag",
    parentUuid: null,
    timestamp: "2026-01-01T00:00:00.000Z",
    message: { role: "user", content: "SECRET-PROMPT" }
  };
  const rows = P.parseLine(first, state, { meta });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].role, "reviewer");
  assert.equal(rows[0].toolUseId, "tR");
  assert.equal(rows[0].modelLabel, null, "no known model: null, never the effort pick");
  assert.ok(!JSON.stringify(rows).includes("Sonnet"));
  assert.ok(!JSON.stringify(rows).includes("SECRET"));
  assert.deepEqual(P.parseLine(first, state, { meta }), [], "second sight emits nothing");
});

test("fixtures: a1 child parsed before the parent never claims Sonnet; its own model picks the role", () => {
  const meta = readMeta("agent-a1.meta.json");
  assert.equal(meta.pickedEffortModel, "claude-sonnet-5-5");
  const state = P.createState();
  const rows = [];
  for (const o of lines(path.join(SUB, "agent-a1.jsonl"))) {
    rows.push(...P.parseLine(o, state, { source: "agent-a1.jsonl", meta }));
  }
  const spawn = rows.find((r) => r.type === "spawn");
  assert.ok(spawn);
  assert.ok(!/sonnet/i.test(String(spawn.modelLabel) + String(spawn.modelRaw)));
  // unknown agent type: the line's own model (opus) decides the role, not meta
  const odd = { ...meta, agentType: "Explore", model: "claude-haiku-5-5" };
  const row = P.parseLine(
    {
      type: "assistant",
      isSidechain: true,
      agentId: "zz",
      timestamp: "2026-01-01T00:00:00.000Z",
      message: { id: "mz", model: "claude-opus-5-5", content: text, usage: u(1, 1) }
    },
    P.createState(),
    { meta: odd }
  );
  assert.equal(row[0].role, "planner");
});

test("SYNTHETIC: usage that drops then recovers for one message.id is not double counted", () => {
  const state = P.createState();
  const rows = [];
  for (const usage of [u(0, 20), { output_tokens: 5 }, u(0, 20)]) {
    rows.push(...P.parseLine(asst("m1", "claude-opus-5-5", usage, text), state));
  }
  assert.equal(P.usageTotals(state).opus.out, 20);
  assert.equal(
    rows.reduce((n, r) => n + (r.usage ? r.usage.out : 0), 0),
    20
  );
});

test("SYNTHETIC: full usage, a partial line, then the full line again counts every field once", () => {
  const state = P.createState();
  const rows = [];
  for (const usage of [
    u(2, 50, 100, 25),
    { output_tokens: 10, input_tokens: 1 },
    u(2, 50, 100, 25)
  ]) {
    rows.push(...P.parseLine(asst("m1", "claude-opus-5-5", usage, text), state));
  }
  assert.deepEqual(P.usageTotals(state), {
    opus: { in: 2, out: 50, cacheRead: 100, cacheWrite: 25 }
  });
  const sum = (k) => rows.reduce((n, r) => n + (r.usage ? r.usage[k] : 0), 0);
  assert.equal(sum("out"), 50);
  assert.equal(sum("in"), 2);
  assert.equal(sum("cacheRead"), 100);
  assert.equal(sum("cacheWrite"), 25);
});

test("SYNTHETIC: usage on a line with no message.id is not counted (a repeat would double count)", () => {
  const state = P.createState();
  for (let i = 0; i < 2; i++) {
    const rows = P.parseLine(asst(undefined, "claude-opus-5-5", u(2, 50, 1, 1), text), state);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].usage, null);
  }
  assert.deepEqual(P.usageTotals(state), {});
  // a line with an id is still counted
  P.parseLine(asst("m1", "claude-opus-5-5", u(2, 50), text), state);
  assert.equal(P.usageTotals(state).opus.out, 50);
});

test("SYNTHETIC: a notice falls back to its task-id when the call has no agentId yet", () => {
  const state = P.createState();
  // the Agent call is known but its result (which carries the agentId) was never seen
  P.parseLine(agentCall("tN", { subagent_type: "worker" }), state);
  const row = P.parseLine(
    noteWith("<task-id>ag9</task-id><tool-use-id>tN</tool-use-id><status>completed</status>"),
    state
  )[0];
  assert.equal(row.agentId, "ag9");
  // once the result links the call to an agent, that id wins
  P.parseLine(agentCall("tM", { subagent_type: "worker" }), state);
  P.parseLine(agentResult("tM", "agM"), state);
  const linked = P.parseLine(
    noteWith("<task-id>other</task-id><tool-use-id>tM</tool-use-id><status>completed</status>"),
    state
  )[0];
  assert.equal(linked.agentId, "agM");
});

test("SYNTHETIC: an unknown model name is capped at 40 characters and loses tag-like text", () => {
  const call = (model) =>
    P.parseLine(
      asst("ml", "claude-opus-5-5", u(1, 1), [
        { type: "tool_use", id: "tl", name: "Agent", input: { subagent_type: "worker", model } }
      ]),
      P.createState()
    )[0];
  const long = call("my-model-" + "x".repeat(200));
  assert.equal(long.modelLabel.length, 40);
  assert.ok(long.message.length < 80);
  const tagged = call("<img src=x onerror=alert(1)>evil");
  assert.equal(tagged.modelLabel, "evil");
  assert.ok(!tagged.message.includes("<"));
  // exactly 40 is kept whole
  assert.equal(call("a".repeat(40)).modelLabel, "a".repeat(40));
  // known families keep their short label
  assert.equal(call("claude-opus-5-5").modelLabel, "Opus");
});

test("SYNTHETIC: meta.toolUseId wins over the parent result's agent link; the link is the fallback", () => {
  const state = P.createState();
  P.parseLine(agentCall("tParent", { subagent_type: "planner" }), state);
  P.parseLine(agentCall("tMeta", { subagent_type: "reviewer" }), state);
  P.parseLine(agentResult("tParent", "agL"), state);
  // meta names tMeta although the parent result linked agL to tParent
  const withMeta = P.parseLine(childUser("agL"), state, {
    meta: { agentType: "reviewer", toolUseId: "tMeta" }
  });
  assert.equal(withMeta[0].toolUseId, "tMeta");
  assert.equal(withMeta[0].role, "reviewer");
  // no meta: the parent result's link is used
  const s2 = P.createState();
  P.parseLine(agentCall("tParent", { subagent_type: "planner" }), s2);
  P.parseLine(agentResult("tParent", "agL"), s2);
  const noMeta = P.parseLine(childUser("agL"), s2);
  assert.equal(noMeta[0].toolUseId, "tParent");
  assert.equal(noMeta[0].role, "planner");
});

test("SYNTHETIC: a child user line with a parentUuid is not a spawn", () => {
  const line = (parentUuid) => ({ ...childUser("agP"), parentUuid });
  const state = P.createState();
  assert.deepEqual(P.parseLine(line("some-uuid"), state, { meta: { toolUseId: "tP" } }), []);
  // it did not use up the spawn: the real first line still emits one
  const first = P.parseLine(line(null), state, { meta: { toolUseId: "tP" } });
  assert.equal(first.length, 1);
  assert.equal(first[0].type, "spawn");
});

test("SYNTHETIC: only a trailing :line, :line:col or :line-line suffix may carry a colon in a path", () => {
  for (const ok of ["src/a.ts:1", "src/a.ts:1:2", "src/a.ts:10-20", "src/a.ts:1:2-9"]) {
    assert.equal(toolRows("Read", { file_path: ok })[0].activity.path, ok, ok);
  }
  // one colon group too many, or a non-digit suffix, is hidden
  for (const bad of ["src/a.ts:1:2:3", "src/a.ts:1:2-9:4", "src/a.ts:1x", "src/a.ts:-5"]) {
    assert.equal(toolRows("Read", { file_path: bad })[0].message, "read · Read", bad);
  }
});

test("SYNTHETIC: token counts are floored to whole numbers; negative, NaN and text count 0", () => {
  const state = P.createState();
  const rows = P.parseLine(
    asst(
      "mr",
      "claude-opus-5-5",
      {
        input_tokens: 1.9,
        output_tokens: 2.7,
        cache_read_input_tokens: -4,
        cache_creation_input_tokens: "7"
      },
      text
    ),
    state
  );
  assert.deepEqual(rows[0].usage, {
    model: "opus",
    role: "parent",
    in: 1,
    out: 2,
    cacheRead: 0,
    cacheWrite: 0,
    promptTokens: 1
  });
  // 0.9 floors to 0: nothing to count
  assert.equal(
    P.parseLine(asst("mz", "claude-opus-5-5", { output_tokens: 0.9 }, text), state)[0].usage,
    null
  );
  const n = nt(
    "<tool-use-id>t</tool-use-id><status>completed</status><usage><subagent_tokens>12.9</subagent_tokens><tool_uses>-3</tool_uses><duration_ms>abc</duration_ms></usage>"
  );
  assert.equal(n.subagentTokens, 12);
  assert.equal(n.toolUses, 0);
  assert.equal(n.durationMs, 0);
});

test("SYNTHETIC: notificationType maps all six failure words to error, completed to done, the rest unknown", () => {
  for (const s of ["failed", "error", "killed", "stopped", "cancelled", "canceled"]) {
    assert.deepEqual(P.notificationType(s), { type: "error", known: true }, s);
  }
  assert.deepEqual(P.notificationType("completed"), { type: "done", known: true });
  for (const s of ["", "running", "Failed", "exploded"]) {
    assert.deepEqual(P.notificationType(s), { type: "turn", known: false }, s);
  }
});

const noteWith = (inner) => ({
  type: "queue-operation",
  operation: "enqueue",
  timestamp: "2026-01-01T00:00:00.000Z",
  content: `<task-notification>${inner}</task-notification>`
});

test("SYNTHETIC: notification fields are read from the header and the last usage block only", () => {
  // (i) a result quoting usage tags cannot win over the real usage block
  const a = P.parseTaskNotification(
    noteWith(
      "<tool-use-id>t1</tool-use-id><status>completed</status><result><subagent_tokens>999999</subagent_tokens></result><usage><subagent_tokens>5</subagent_tokens></usage>"
    ).content
  );
  assert.equal(a.subagentTokens, 5);
  // (ii) a missing header status/id is not taken from the result text
  const state = P.createState();
  const rows = P.parseLine(
    noteWith("<tool-use-id>t1</tool-use-id><result>x <status>SECRET RESULT</status></result>"),
    state
  );
  assert.equal(rows.length, 1);
  assert.ok(!rows[0].message.toLowerCase().includes("secret"));
  assert.equal(rows[0].message, "Worker finished · unknown");
  assert.equal(
    P.parseTaskNotification(noteWith("<result><tool-use-id>t9</tool-use-id></result>").content),
    null
  );
  // (iii) an unknown status shows as "unknown" and is length-capped
  const odd = P.parseLine(
    noteWith(`<tool-use-id>t2</tool-use-id><status>${"x".repeat(500)}</status>`),
    state
  )[0];
  assert.equal(odd.statusKnown, false);
  assert.equal(odd.message, "Worker finished · unknown");
  assert.ok(
    P.parseTaskNotification(
      noteWith(`<tool-use-id>t</tool-use-id><status>${"x".repeat(500)}</status>`).content
    ).status.length <= 40
  );
});

test("SYNTHETIC: notification dedupe key is id|status|numbers", () => {
  const state = P.createState();
  const body = (status, tokens) =>
    `<tool-use-id>t1</tool-use-id><status>${status}</status><usage><subagent_tokens>${tokens}</subagent_tokens></usage>`;
  assert.equal(P.parseLine(noteWith(body("completed", 7)), state).length, 1);
  // enqueue, remove and queued_command copies are byte-identical: no new row
  assert.deepEqual(P.parseLine(noteWith(body("completed", 7)), state), []);
  assert.deepEqual(
    P.parseLine(
      {
        type: "queue-operation",
        operation: "remove",
        content: noteWith(body("completed", 7)).content
      },
      state
    ),
    []
  );
  assert.deepEqual(
    P.parseLine(
      {
        type: "attachment",
        attachment: { type: "queued_command", prompt: noteWith(body("completed", 7)).content }
      },
      state
    ),
    []
  );
  // a real second notice with a different status or numbers emits
  assert.equal(P.parseLine(noteWith(body("failed", 7)), state).length, 1);
  assert.equal(P.parseLine(noteWith(body("completed", 8)), state).length, 1);
});

test("SYNTHETIC: WebFetch keeps host and path only; query, fragment and userinfo never reach a row", () => {
  const fetchRows = (url) =>
    P.parseLine(
      asst("mw", "claude-opus-5-5", u(1, 1), [
        { type: "tool_use", id: "w", name: "WebFetch", input: { url, prompt: "SECRET-P" } }
      ]),
      P.createState()
    );
  const rows = fetchRows("https://user:pw@x.test/a?token=SECRET#frag");
  const json = JSON.stringify(rows);
  assert.ok(!json.includes("SECRET") && !json.includes("pw@") && !json.includes("frag"));
  assert.ok(rows[0].message.includes("https://x.test/a"));
  assert.equal(rows[0].activity.path, "https://x.test/a");
  const bad = fetchRows("not a url?token=SECRET");
  assert.ok(!JSON.stringify(bad).includes("SECRET"));
  assert.equal(bad[0].message, "read · WebFetch");
});

test("SYNTHETIC: secrets in url paths (Slack webhook, Telegram bot token) never reach a row", () => {
  const slack = "https://hooks.slack.com/services/T0SECRETA/B0SECRETB/xSECRETCx";
  const tele = "https://api.telegram.org/bot123456789:AAHSECRETTOKEN/sendMessage";
  for (const [url, shown] of [
    [slack, "https://hooks.slack.com/services"],
    [tele, "https://api.telegram.org"]
  ]) {
    for (const name of ["WebFetch", "Read"]) {
      const rows = toolRows(name, { url });
      const json = JSON.stringify(rows);
      assert.ok(!json.includes("SECRET") && !json.includes("123456789"), url);
      assert.ok(!json.includes("B0") && !json.includes("AAH"), url);
      assert.equal(rows[0].activity.path, shown, url);
    }
  }
  // a normal url still shows host and first segment; deeper segments are dropped
  assert.equal(
    toolRows("WebFetch", { url: "https://docs.x.test/guide/intro/part" })[0].activity.path,
    "https://docs.x.test/guide"
  );
  // a segment that is not a plain word (digits, or over 20 characters) is host only
  assert.equal(
    toolRows("WebFetch", { url: "https://x.test/v2/a" })[0].activity.path,
    "https://x.test"
  );
  assert.equal(
    toolRows("WebFetch", { url: "https://x.test/" + "a".repeat(21) + "/b" })[0].activity.path,
    "https://x.test"
  );
  assert.equal(
    toolRows("WebFetch", { url: "https://x.test/" + "a".repeat(20) })[0].activity.path,
    "https://x.test/" + "a".repeat(20)
  );
});

/* ---- round 3: allowlist urls, one-pass notice parsing, remembered child family ---- */

const toolRows = (name, input) =>
  P.parseLine(
    asst("mt", "claude-opus-5-5", u(1, 1), [{ type: "tool_use", id: "x", name, input }]),
    P.createState()
  );

test("SYNTHETIC: only http(s) urls survive; every other scheme gives a bare tool name", () => {
  for (const url of [
    "data:text/plain,SECRETBLOB",
    "data:text/html;base64,U0VDUkVU",
    "javascript:alert('SECRET')",
    "mailto:SECRETUSER@x.test?subject=SECRET",
    "blob:https://x.test/SECRET",
    "about:blank#SECRET",
    "file:///home/SECRET/x",
    "//SECRET"
  ]) {
    const rows = toolRows("WebFetch", { url });
    assert.equal(rows[0].message, "read · WebFetch", url);
    assert.ok(!JSON.stringify(rows).includes("SECRET"), url);
  }
  const ok = toolRows("WebFetch", { url: "http://x.test:8080/a/b?q=SECRET" });
  assert.equal(ok[0].activity.path, "http://x.test:8080/a"); // first path segment only
  const long = toolRows("WebFetch", { url: "https://x.test/" + "a".repeat(500) });
  assert.ok(long[0].activity.path.length <= 120);
});

test("SYNTHETIC: a very long host is cut to 120 characters, not dropped", () => {
  const shown = toolRows("WebFetch", { url: "https://" + "h".repeat(200) + ".test/guide" })[0]
    .activity.path;
  assert.ok(shown.startsWith("https://hhh"));
  assert.equal(shown.length, 120);
  // cut by safeUrl itself: the later display cut would leave 119 characters plus an ellipsis
  assert.equal(shown, "https://" + "h".repeat(112));
});

test("SYNTHETIC: an all-letters first segment is shown (deliberate tradeoff)", () => {
  // The letters-only rule cannot tell a word from a letters-only key, so a short
  // all-letters segment is shown. Digits, colons, anything longer than 20 characters
  // and further segments are dropped (see the tests above).
  assert.equal(
    toolRows("WebFetch", { url: "https://x.test/abcdefghij" })[0].activity.path,
    "https://x.test/abcdefghij"
  );
});

test("SYNTHETIC: a url key on any tool, any name case, is sanitized before it reaches a row", () => {
  const url = "https://x.test/a?SECRET";
  for (const name of ["webfetch", "WebSearch", "Read", "Grep", "mcp__x__y"]) {
    for (const input of [{ url }, { arguments: { url } }, { file_path: url }, { path: url }]) {
      const rows = toolRows(name, input);
      assert.ok(!JSON.stringify(rows).includes("SECRET"), name + JSON.stringify(input));
    }
  }
  assert.equal(toolRows("WebSearch", { url })[0].activity.path, "https://x.test/a");
  assert.equal(toolRows("Read", { url })[0].activity.path, "https://x.test/a");
  assert.equal(toolRows("webfetch", { url })[0].message, "read · https://x.test/a");
  assert.equal(toolRows("Read", { file_path: "C:\\a\\b.js" })[0].activity.path, "C:\\a\\b.js");
});

const nt = (inner) => P.parseTaskNotification(`<task-notification>${inner}</task-notification>`);

test("SYNTHETIC: usage quoted inside a result is never read, even with no real usage block", () => {
  const a = nt(
    "<tool-use-id>t</tool-use-id><status>completed</status><result><usage><subagent_tokens>999</subagent_tokens></usage></result>"
  );
  assert.equal(a.subagentTokens, 0);
  assert.equal(a.status, "completed");
});

test("SYNTHETIC: quoted usage inside a result loses to the real top-level usage after it", () => {
  const a = nt(
    "<tool-use-id>t</tool-use-id><result>x <usage><subagent_tokens>999</subagent_tokens><tool_uses>9</tool_uses></usage></result><usage><subagent_tokens>5</subagent_tokens><duration_ms>7</duration_ms></usage>"
  );
  assert.equal(a.subagentTokens, 5);
  assert.equal(a.toolUses, 0, "the quoted block does not leak into the real one");
  assert.equal(a.durationMs, 7);
  // two top-level usage blocks: the last wins
  const b = nt(
    "<tool-use-id>t</tool-use-id><usage><subagent_tokens>1</subagent_tokens></usage><usage><subagent_tokens>2</subagent_tokens></usage>"
  );
  assert.equal(b.subagentTokens, 2);
});

test("SYNTHETIC: a result quoting usage AFTER the real usage block cannot replace it", () => {
  const a = nt(
    "<tool-use-id>t</tool-use-id><usage><subagent_tokens>5</subagent_tokens></usage><result><usage><subagent_tokens>999</subagent_tokens></usage></result>"
  );
  assert.equal(a.subagentTokens, 5);
});

test("SYNTHETIC: ids and status inside summary, note or result are ignored", () => {
  for (const block of ["summary", "note", "result"]) {
    const quoted = `<${block}><task-id>FAKE</task-id><tool-use-id>FAKE</tool-use-id><status>completed</status></${block}>`;
    assert.equal(nt(quoted), null, block + " alone gives no id");
    const n = nt(`${quoted}<tool-use-id>real</tool-use-id>`);
    assert.equal(n.toolUseId, "real", block);
    assert.equal(n.taskId, "", block);
    assert.equal(n.status, "", block);
  }
});

test("SYNTHETIC: an unclosed result swallows the rest of the notice", () => {
  const n = nt(
    "<tool-use-id>t</tool-use-id><result>oops <status>completed</status><usage><subagent_tokens>9</subagent_tokens></usage>"
  );
  assert.equal(n.toolUseId, "t");
  assert.equal(n.status, "");
  assert.equal(n.subagentTokens, 0);
  // an unclosed result before the id means there is no id at all
  assert.equal(nt("<result>x<tool-use-id>t</tool-use-id>"), null);
});

test("SYNTHETIC: odd case and reordered top-level tags still read sensibly", () => {
  const n = nt(
    "<USAGE><Subagent_Tokens>4</Subagent_Tokens></USAGE><STATUS> Completed </STATUS><Tool-Use-Id>t9</Tool-Use-Id><task-id>k</task-id><RESULT>q</RESULT>"
  );
  assert.deepEqual(
    [n.toolUseId, n.taskId, n.status, n.subagentTokens],
    ["t9", "k", "completed", 4]
  );
  // a mismatched or malformed tag is not read
  assert.equal(nt("<tool-use-id>t<status>completed</status>"), null);
});

test("SYNTHETIC: a 5 MB notice is parsed in linear time", () => {
  const MB5 = 5 * 1024 * 1024;
  const head = "<tool-use-id>t</tool-use-id><status>completed</status>";
  const shapes = {
    lt: "<".repeat(MB5),
    openStatus: "<status>".repeat(MB5 / 8),
    unclosedResult: head + "<result>" + "<usage>".repeat(MB5 / 7),
    manyUsage: head + "<usage></usage>".repeat(MB5 / 15),
    longValue: "<status>" + "a".repeat(MB5),
    manyResults: "<result>x</result>".repeat(Math.floor(MB5 / 18)) + head,
    halfTags: "<status".repeat(Math.floor(MB5 / 7))
  };
  for (const [name, inner] of Object.entries(shapes)) {
    const t0 = process.hrtime.bigint();
    nt(inner);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    // a quadratic walk over 5 MB takes minutes; the slack covers slow CI runners
    assert.ok(ms < 2000, `${name} took ${ms}ms`);
  }
  assert.equal(nt(shapes.manyResults).toolUseId, "t");
});

test("SYNTHETIC: dedupe key cannot be forged by a delimiter inside the id or status", () => {
  const state = P.createState();
  const body = (id, status) => `<tool-use-id>${id}</tool-use-id><status>${status}</status>`;
  // ids are limited to [A-Za-z0-9_-], so a delimiter can only ride in the status
  assert.equal(P.parseLine(noteWith(body("a", "b|c")), state).length, 1);
  assert.equal(P.parseLine(noteWith(body("a-b", "c")), state).length, 1, "no collision");
  assert.equal(P.parseLine(noteWith(body("a", "b")), state).length, 1, "no collision");
  assert.deepEqual(P.parseLine(noteWith(body("a", "b|c")), state), []);
});

test("SYNTHETIC: a notice differing only in durationMs emits a second row", () => {
  const state = P.createState();
  const body = (ms) =>
    `<tool-use-id>t1</tool-use-id><status>completed</status><usage><duration_ms>${ms}</duration_ms></usage>`;
  assert.equal(P.parseLine(noteWith(body(10)), state).length, 1);
  assert.deepEqual(P.parseLine(noteWith(body(10)), state), []);
  assert.equal(P.parseLine(noteWith(body(11)), state).length, 1);
});

/* child family memory */
const child = (agentId, model, id) => ({
  type: "assistant",
  isSidechain: true,
  agentId,
  timestamp: "2026-01-01T00:00:00.000Z",
  message: { id, model, role: "assistant", content: text, usage: u(1, 1) }
});
const agentCall = (id, input) =>
  asst("mp" + id, "claude-opus-5-5", u(1, 1), [
    { type: "tool_use", id, name: "Agent", input: { subagent_type: "Explore", ...input } }
  ]);
const agentResult = (id, agentId, resolvedModel) => ({
  type: "user",
  timestamp: "2026-01-01T00:00:00.000Z",
  toolUseResult: { agentId, ...(resolvedModel ? { resolvedModel } : {}) },
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "x" }] }
});
const doneNote = (id) => noteWith(`<tool-use-id>${id}</tool-use-id><status>completed</status>`);

test("SYNTHETIC: Explore child's assistant rows (parsed before its parent) and its notice all say researcher; no spawn line is fed", () => {
  const state = P.createState();
  const meta = { agentType: "Explore", toolUseId: "tE" }; // no model on meta or call
  const rows = [
    ...P.parseLine(child("ag", "claude-haiku-5-5", "m1"), state, { meta }),
    // later rows name no usable model: they use the remembered family (haiku)
    ...P.parseLine(child("ag", "<synthetic>", "m2"), state, { meta }),
    ...P.parseLine(child("ag", undefined, "m3"), state, { meta })
  ];
  P.parseLine(agentCall("tE", {}), state);
  P.parseLine(agentResult("tE", "ag"), state);
  rows.push(...P.parseLine(doneNote("tE"), state));
  assert.equal(rows.length, 4);
  assert.deepEqual(
    rows.map((r) => r.role),
    ["researcher", "researcher", "researcher", "researcher"]
  );
  assert.equal(rows[3].type, "done");
});

test("SYNTHETIC: without a remembered family the same child falls back to worker (what the memory prevents)", () => {
  const state = P.createState();
  const rows = P.parseLine(child("ag", undefined, "m3"), state, {
    meta: { agentType: "Explore", toolUseId: "tE" }
  });
  assert.equal(rows[0].role, "worker");
});

test("SYNTHETIC: the child's own remembered model beats a later resolvedModel; resolvedModel replaces meta and call", () => {
  const state = P.createState();
  const meta = { agentType: "Explore", toolUseId: "tR" };
  P.parseLine(child("ag", "claude-haiku-5-5", "m1"), state, { meta });
  P.parseLine(agentCall("tR", {}), state);
  P.parseLine(agentResult("tR", "ag", "claude-opus-5-5"), state);
  const later = P.parseLine(child("ag", undefined, "m2"), state, { meta });
  assert.equal(later[0].role, "researcher", "own model (haiku) outranks resolvedModel (opus)");
  assert.equal(P.parseLine(doneNote("tR"), state)[0].role, "researcher");
  // no own model yet: resolvedModel replaces the remembered meta model
  const s2 = P.createState();
  const meta2 = { agentType: "Explore", toolUseId: "tQ", model: "claude-haiku-5-5" };
  assert.equal(P.parseLine(childUser("ag2"), s2, { meta: meta2 })[0].role, "researcher");
  P.parseLine(agentCall("tQ", { model: "sonnet" }), s2);
  P.parseLine(agentResult("tQ", "ag2", "claude-opus-5-5"), s2);
  assert.equal(P.parseLine(child("ag2", undefined, "m1"), s2, { meta: meta2 })[0].role, "planner");
  assert.equal(P.parseLine(doneNote("tQ"), s2)[0].role, "planner");
});

test("SYNTHETIC: resolvedModel beats the call's input.model", () => {
  const state = P.createState();
  P.parseLine(agentCall("tM", { model: "haiku" }), state);
  P.parseLine(agentResult("tM", "ag2", "claude-opus-5-5"), state);
  const rows = P.parseLine(child("ag2", undefined, "m1"), state, {
    meta: { agentType: "Explore", toolUseId: "tM" }
  });
  assert.equal(rows[0].role, "planner");
  assert.equal(P.parseLine(doneNote("tM"), state)[0].role, "planner");
  // and with no resolvedModel the call's model is what counts
  const s2 = P.createState();
  P.parseLine(agentCall("tN", { model: "haiku" }), s2);
  assert.equal(P.parseLine(doneNote("tN"), s2)[0].role, "researcher");
});

const childUser = (agentId) => ({
  type: "user",
  isSidechain: true,
  agentId,
  parentUuid: null,
  timestamp: "2026-01-01T00:00:00.000Z",
  message: { role: "user", content: "SECRET-PROMPT" }
});

test("SYNTHETIC: spawn row falls back to worker when no model is named; later rows and the notice follow the child's own model", () => {
  const state = P.createState();
  const meta = { agentType: "Explore", toolUseId: "tS" }; // no model on call or meta
  P.parseLine(agentCall("tS", {}), state);
  P.parseLine(agentResult("tS", "ag"), state);
  const rows = [
    ...P.parseLine(childUser("ag"), state, { meta }),
    ...P.parseLine(child("ag", "claude-haiku-5-5", "m1"), state, { meta }),
    ...P.parseLine(child("ag", undefined, "m2"), state, { meta }),
    ...P.parseLine(doneNote("tS"), state)
  ];
  assert.deepEqual(
    rows.map((r) => [r.type, r.role]),
    [
      ["spawn", "worker"],
      ["turn", "researcher"],
      ["turn", "researcher"],
      ["done", "researcher"]
    ]
  );
});

test("SYNTHETIC: a child's own model outranks meta, call and resolvedModel on every row kind", () => {
  const state = P.createState();
  const meta = { agentType: "Explore", toolUseId: "tO", model: "claude-haiku-5-5" };
  // spawn line first: only meta (haiku) is known, so it is remembered at the lowest rank
  const spawn = P.parseLine(childUser("ag"), state, { meta });
  assert.equal(spawn[0].role, "researcher");
  const rows = [
    ...P.parseLine(child("ag", "claude-opus-5-5", "m1"), state, { meta }),
    ...P.parseLine(child("ag", undefined, "m2"), state, { meta }),
    ...P.parseLine(child("ag", "claude-haiku-5-5", "m3"), state, { meta }) // first own sticks
  ];
  P.parseLine(agentCall("tO", { model: "haiku" }), state);
  P.parseLine(agentResult("tO", "ag", "claude-sonnet-5-5"), state);
  rows.push(...P.parseLine(doneNote("tO"), state));
  rows.push(...P.parseLine(child("ag", undefined, "m4"), state, { meta }));
  assert.equal(rows.length, 5);
  assert.deepEqual(
    rows.map((r) => r.role),
    // m3 names its own model (haiku) so that one line says researcher; the done notice and
    // the unnamed lines keep the first own model (opus) over meta, call and resolvedModel
    ["planner", "planner", "researcher", "planner", "planner"]
  );
});

test("SYNTHETIC: a placeholder resolvedModel is no value", () => {
  const state = P.createState();
  P.parseLine(agentCall("tI", { model: "haiku" }), state);
  P.parseLine(agentResult("tI", "ag", "inherit"), state);
  assert.equal(state.calls.get("tI").resolvedModel, "");
  assert.equal(P.parseLine(doneNote("tI"), state)[0].role, "researcher");
});

const hidden = (rows) => {
  const j = JSON.stringify(rows);
  assert.ok(!j.includes("SECRET"), j);
};
const JUNK = [" ", "\t", "\u00a0", "\ufeff", "\u0000", '"'];

test("SYNTHETIC: leading junk before a data: or https: value never leaks, on every path key", () => {
  const shapes = [
    ["Read", "file_path"],
    ["Edit", "path"],
    ["WebFetch", "path"],
    ["Bash", "working_directory"]
  ];
  for (const [name, key] of shapes) {
    for (const j of JUNK) {
      const tag = `${name}.${key} ${JSON.stringify(j)}`;
      for (const value of [
        j + "data:text/plain;base64,SECRETBLOB",
        j + "javascript:SECRET",
        j + "data:,SECRETBLOB"
      ]) {
        const rows = toolRows(name, { [key]: value });
        hidden(rows);
        assert.ok(!rows[0].message.includes("data:"), tag);
      }
      const rows = toolRows(name, { [key]: j + "https://x/a?SECRET" });
      hidden(rows);
      assert.equal(rows[0].activity.path, "https://x/a", tag);
      assert.ok(rows[0].message.includes("https://x/a"), tag);
    }
  }
  // other forms: tag-like prefix, embedded scheme after text, arguments wrapper
  hidden(toolRows("Read", { file_path: "<b>data:,SECRET" }));
  hidden(toolRows("Read", { file_path: "see https://x/a?SECRET" }));
  hidden(toolRows("Read", { arguments: { file_path: "\u00a0data:,SECRET" } }));
  hidden(toolRows("Read", { file_path: '"\u0000 \tdata:,SECRET' }));
});

test("SYNTHETIC: ordinary paths still show as paths", () => {
  for (const p of [
    "C:\\x",
    "c:/x/y.js",
    "file.ts:42",
    "src/app.ts:10",
    "src/app.ts:10:5",
    "README.md",
    "\\\\wsl$\\Ubuntu\\home\\x\\a.ts",
    "/home/x/a.ts",
    "./a b.ts"
  ]) {
    const rows = toolRows("Read", { file_path: p });
    assert.equal(rows[0].activity.path, p, p);
    assert.equal(rows[0].message, "read · " + p, p);
  }
  // an odd "word:text", or a colon behind inner junk, is hidden rather than risk a leak
  for (const odd of ["name:SECRET", "x\u0000data:,SECRET", "jav\tascript:SECRET", "wsl$:SECRET"]) {
    const rows = toolRows("Read", { file_path: odd });
    assert.equal(rows[0].message, "read · Read", odd);
    hidden(rows);
  }
});

test("SYNTHETIC: a ?query or #fragment on a colon-free path is cut off", () => {
  for (const [raw, shown] of [
    ["/a/b.js?token=SECRET", "/a/b.js"],
    ["a/b.js#SECRET", "a/b.js"],
    ["a/b?x=1#SECRET", "a/b"]
  ]) {
    const rows = toolRows("Read", { file_path: raw });
    assert.equal(rows[0].activity.path, shown, raw);
    hidden(rows);
  }
});

test("SYNTHETIC: a # in a file name cuts the shown path there (deliberate, see cleanPathValue)", () => {
  // The cut cannot tell a fragment from a name like C#-notes.md; hiding more is the safe side.
  for (const [raw, shown] of [
    ["docs/C#-notes.md", "docs/C"],
    ["src/F#/lib.fs", "src/F"]
  ]) {
    const rows = toolRows("Read", { file_path: raw });
    assert.equal(rows[0].activity.path, shown, raw);
  }
});

test("SYNTHETIC: the path check runs on the text the display shows, not the raw value", () => {
  // Tags and edge whitespace are dropped by the display. If the check saw the raw value
  // instead, these would be hidden (":42<b></b>" is no line suffix) and the first two would
  // lose their path.
  for (const [raw, shown] of [
    ["file.ts:42<b></b>", "file.ts:42"],
    ["file.ts:42\u00a0", "file.ts:42"],
    ["<i></i>src/app.ts:10", "src/app.ts:10"]
  ]) {
    const rows = toolRows("Read", { file_path: raw });
    assert.equal(rows[0].activity.path, shown, JSON.stringify(raw));
    assert.equal(rows[0].message, "read · " + shown, JSON.stringify(raw));
  }
  const url = toolRows("WebFetch", { url: "<b></b>https://x/a?SECRET" });
  hidden(url);
  assert.equal(url[0].activity.path, "https://x/a");
});

test("SYNTHETIC: control and bidi characters never reach a label", () => {
  const BAD = [
    "\u0000",
    "\u0007",
    "\u001b",
    "\u007f",
    "\u0085",
    "\u00ad",
    "\u200b",
    "\u200e",
    "\u202a",
    "\u202e",
    "\u2066",
    "\u2069",
    "\u2060",
    "\ufeff"
  ];
  BAD.push(String.fromCharCode(0x180e)); // Mongolian vowel separator
  const clean = (s) => {
    for (const c of BAD) assert.ok(!s.includes(c), JSON.stringify(s));
  };
  for (const c of BAD) {
    const rows = toolRows("Read", { file_path: "src/a" + c + "b.ts" });
    assert.equal(rows[0].activity.path, "src/ab.ts", JSON.stringify(c));
    assert.equal(rows[0].message, "read · src/ab.ts", JSON.stringify(c));
    clean(JSON.stringify(rows).replace(/\\u[0-9a-f]{4}/g, (m) => JSON.parse('"' + m + '"')));
    // an unknown tool name and a subagent type are labels too
    const t = toolRows("Weird" + c + "Tool", { x: 1 });
    assert.equal(t[0].message, "tool · WeirdTool", JSON.stringify(c));
    const spawn = P.parseLine(
      asst("mb", "claude-opus-5-5", u(1, 1), [
        { type: "tool_use", id: "tb", name: "Agent", input: { subagent_type: "wor" + c + "ker" } }
      ]),
      P.createState()
    )[0];
    assert.ok(spawn.message.includes("worker") && !spawn.message.includes(c), JSON.stringify(c));
  }
  // an invisible character cannot split a scheme and sneak past the check
  hidden(toolRows("Read", { file_path: "jav\u200ba\u202escript:SECRET" }));
  hidden(toolRows("Read", { file_path: "da\u0000ta:,SECRET" }));
  // ordinary whitespace controls still fold to a space
  assert.equal(toolRows("Read", { file_path: "a\tb.ts" })[0].activity.path, "a b.ts");
});

test("SYNTHETIC: every code point in each stripped range is removed from a label", () => {
  const RANGES = [
    [0x0, 0x8],
    [0xe, 0x1f],
    [0x7f, 0x9f],
    [0x200b, 0x200f],
    [0x202a, 0x202e],
    [0x2060, 0x206f]
  ];
  let checked = 0;
  for (const [lo, hi] of RANGES) {
    for (let code = lo; code <= hi; code++) {
      const c = String.fromCharCode(code);
      const rows = toolRows("Read", { file_path: "src/a" + c + "b.ts" });
      assert.equal(rows[0].activity.path, "src/ab.ts", code.toString(16));
      assert.equal(rows[0].message, "read · src/ab.ts", code.toString(16));
      checked++;
    }
  }
  assert.equal(checked, 9 + 18 + 33 + 5 + 5 + 16);
});

test("SYNTHETIC: model strings, ids, session and source are sanitized on every row", () => {
  const CODES = [
    0x0, 0x7, 0x1b, 0x7f, 0x85, 0xad, 0x180e, 0x200b, 0x200e, 0x202a, 0x202e, 0x2060, 0x2066,
    0x2069, 0xfeff
  ];
  const bad = new Set(CODES.map((c) => String.fromCharCode(c)));
  const strings = (v, out = []) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
    else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
    return out;
  };
  for (const code of CODES) {
    const c = String.fromCharCode(code);
    const tag = code.toString(16);
    const state = P.createState();
    const rows = [
      // an Agent call whose model, id, session and source carry the character
      ...P.parseLine(
        {
          ...agentCall("t" + c + "1", { subagent_type: "worker", model: "x" + c + "evil" }),
          sessionId: "se" + c + "ss"
        },
        state,
        { source: "so" + c + "urce" }
      ),
      // a model that names a family: modelRaw keeps the slug
      ...P.parseLine(agentCall("t2", { model: "my" + c + "opus" }), state)
    ];
    // its result names an agent id and a resolved model; the child's meta names another model
    P.parseLine(agentResult("t2", "ag" + c + "1", "re" + c + "sonnet"), state);
    const meta = { agentType: "Explore", toolUseId: "t2", model: "zz" + c + "haiku" };
    rows.push(...P.parseLine(childUser("ag" + c + "1"), state, { meta }));
    rows.push(...P.parseLine(doneNote("t2"), state));
    assert.equal(rows.length, 4, tag);
    for (const row of rows) {
      for (const s of strings(row)) {
        assert.ok(![...s].some((ch) => bad.has(ch)), tag + " " + JSON.stringify(s));
      }
    }
    // the values stay usable, just without the character
    assert.equal(rows[0].message, "delegates · worker · xevil", tag);
    assert.equal(rows[0].modelLabel, "xevil", tag);
    assert.equal(rows[0].toolUseId, "t1", tag);
    assert.equal(rows[0].sessionId, "sess", tag);
    assert.equal(rows[0].source, "source", tag);
    assert.equal(rows[1].modelRaw, "myopus", tag);
    assert.equal(rows[1].modelLabel, "Opus", tag);
    assert.equal(rows[2].agentId, "ag1", tag);
    assert.equal(rows[2].modelRaw, "resonnet", tag);
    assert.equal(rows[3].agentId, "ag1", tag);
  }
});

test("SYNTHETIC: notice header is first-wins: a later tool-use-id or status cannot replace it", () => {
  const n = nt(
    "<tool-use-id>t</tool-use-id><status>completed</status><result>see </result><tool-use-id>SECRET</tool-use-id><status>failed</status></result>"
  );
  assert.equal(n.toolUseId, "t");
  assert.equal(n.status, "completed");
  const rows = P.parseLine(
    noteWith(
      "<tool-use-id>t</tool-use-id><status>completed</status><result>see </result><tool-use-id>SECRET</tool-use-id><status>failed</status></result>"
    ),
    P.createState()
  );
  hidden(rows);
});

test("SYNTHETIC: notice ids must look like ids; subagent_type is capped; modelRaw needs a known family", () => {
  assert.equal(nt("<tool-use-id>has space</tool-use-id>"), null);
  assert.equal(nt(`<tool-use-id>${"a".repeat(65)}</tool-use-id>`), null);
  assert.equal(nt(`<tool-use-id>${"a".repeat(64)}</tool-use-id>`).toolUseId.length, 64);
  const n = nt("<tool-use-id>toolu_01-A</tool-use-id><task-id>bad id!</task-id>");
  assert.equal(n.toolUseId, "toolu_01-A");
  assert.equal(n.taskId, "");
  const call = (input) =>
    P.parseLine(
      asst("mc", "claude-opus-5-5", u(1, 1), [
        { type: "tool_use", id: "tc", name: "Agent", input }
      ]),
      P.createState()
    )[0];
  const long = call({ subagent_type: "x".repeat(300) });
  assert.ok(long.message.length < 80 && !long.message.includes("x".repeat(60)));
  assert.equal(call({ subagent_type: "Explore", model: "gpt-9-SECRET" }).modelRaw, null);
  assert.equal(call({ subagent_type: "Explore", model: "sonnet" }).modelRaw, "sonnet");
});

test("SYNTHETIC: every usage row of one request carries the request's promptTokens", () => {
  const state = P.createState();
  const rows = [];
  /* one message.id over three lines: the first holds the whole prompt
     (10 + 95000 + 5000 = 100010), the later ones only add output */
  for (const out of [5, 200, 900]) {
    rows.push(
      ...P.parseLine(asst("m-long", "claude-haiku-5-5", u(10, out, 95000, 5000), text), state)
    );
  }
  const usage = rows.filter((r) => r.usage).map((r) => r.usage);
  assert.equal(usage.length, 3);
  assert.deepEqual(
    usage.map((x) => [x.in, x.cacheRead, x.cacheWrite, x.out, x.promptTokens]),
    [
      [10, 95000, 5000, 5, 100010],
      [0, 0, 0, 195, 100010],
      [0, 0, 0, 700, 100010]
    ]
  );
  /* a second request is sized on its own */
  const other = P.parseLine(asst("m-short", "claude-haiku-5-5", u(7, 1, 3, 0), text), state);
  assert.equal(other[0].usage.promptTokens, 10);
  /* the per-model totals are unchanged by the new field */
  assert.deepEqual(P.usageTotals(state).haiku, {
    in: 17,
    out: 901,
    cacheRead: 95003,
    cacheWrite: 5000
  });
});

test("SYNTHETIC: promptTokens is the running maximum of the request, never the current line", () => {
  const state = P.createState();
  const rows = [];
  /* one message.id: input grows on line 2, line 3 is a partial line with no cache counts,
     line 4 repeats the full prompt with more output */
  for (const usage of [u(10, 1), u(10, 2, 200000), u(10, 3), u(10, 9, 200000)]) {
    rows.push(...P.parseLine(asst("m-grow", "claude-haiku-5-5", usage, text), state));
  }
  const usage = rows.filter((r) => r.usage).map((r) => r.usage);
  assert.deepEqual(
    usage.map((x) => x.promptTokens),
    [10, 200010, 200010, 200010],
    "a partial later line keeps the request's largest prompt"
  );
  /* the partial line's output belongs to a long-tier request */
  assert.ok(usage[2].promptTokens > 100000);
});

/* SYNTHETIC: the Commands column shows the Bash call's own description; without one, a short
   preview of the command, redacted first. */
const bashDetail = (input) => {
  const rows = toolRows("Bash", input);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].message, "run · Bash", "the row message stays fixed");
  return rows[0].activity.detail;
};

test("SYNTHETIC: with a Bash description, the command is not shown", () => {
  const rows = toolRows("Bash", {
    command: "curl -H x RAW-COMMAND-TEXT",
    description: "List the test files"
  });
  assert.equal(rows[0].activity.kind, "run");
  assert.equal(rows[0].activity.detail, "List the test files");
  assert.ok(!JSON.stringify(rows).includes("RAW-COMMAND-TEXT"), JSON.stringify(rows));
});

test("SYNTHETIC: without a usable description the detail is a preview of the command", () => {
  for (const description of [undefined, null, 42, true, ["List files"], "", "   "]) {
    const input = { command: "npm test -- --watch" };
    if (description !== undefined) input.description = description;
    assert.equal(bashDetail(input), "npm test -- --watch", JSON.stringify(description));
  }
  for (const command of [undefined, null, 42, ["ls"], "", "  \n  "]) {
    assert.equal(bashDetail({ command }), "", JSON.stringify(command));
  }
});

test("SYNTHETIC: a command preview is redacted before it is cut or split into lines", () => {
  const key = "sk-" + "Kq7Zp2".repeat(3);
  const zw = String.fromCharCode(0x200b);
  const cases = [
    "echo " + key,
    "echo sk-" + zw + key.slice(3),
    "x".repeat(65) + " " + key,
    'curl -H "Authorization: Bearer ' + key + '" https://example.invalid'
  ];
  for (const command of cases) {
    const rows = toolRows("Bash", { command });
    const d = rows[0].activity.detail;
    assert.ok(d.length <= 72, d);
    assert.ok(!JSON.stringify(rows).includes("Kq7Zp2"), d);
    assert.ok(!d.includes("sk-"), d);
  }
  const pem = "echo '-----BEGIN PRIVATE KEY-----\nMIIEsecretbody\n-----END PRIVATE KEY-----'";
  assert.equal(bashDetail({ command: pem }), "echo '[REDACTED]'");
});

test("SYNTHETIC: a command preview is the first line only, cut to 72", () => {
  const preview = (command) => bashDetail({ command });
  assert.equal(preview("\n\n  git   status\t-s\nrm file"), "git status -s");
  assert.equal(preview("cat > out.txt <<'EOF'\nfile body text\nEOF"), "cat > out.txt <<'EOF'");
  assert.equal(
    preview("npm run build \\\r\n  --if-present\necho done"),
    "npm run build --if-present"
  );
  assert.equal(preview("c".repeat(100)), "c".repeat(71) + "…");
  assert.equal(preview("sort < in.txt > out.txt"), "sort < in.txt > out.txt");
});

test("SYNTHETIC: a command preview shows no local folder path", () => {
  const preview = (command) => bashDetail({ command });
  const bs = String.fromCharCode(92);
  const win = ["C:", "Users", "Ada Lane", "notes.txt"].join(bs);
  const posix = "/" + "home/ada/proj/a.js";
  assert.equal(preview('type "' + win + '"'), 'type "[path]"');
  assert.equal(preview("cat " + posix + " | wc -l"), "cat [path] | wc -l");
  assert.equal(preview("node --dir=" + posix), "node --dir=[path]");
  assert.equal(preview("gcc -I" + posix + " x.c"), "gcc [path] x.c");
  assert.equal(preview("cat ../" + "Users/ada/a.js"), "cat [path]");
  assert.equal(preview("cd " + "/c/" + "Users/ada"), "cd [path]");
  assert.equal(preview("ls ~/proj"), "ls [path]");
  assert.equal(preview("cp '" + "/" + "home/ada lane/x' ."), "cp '[path]' .");
  assert.equal(preview("node --test test/a.js > /dev/null"), "node --test test/a.js > [path]");
  assert.equal(preview("git log HEAD~2..HEAD"), "git log HEAD~2..HEAD");
});

test("SYNTHETIC: a URL in a command preview keeps only what a tool URL would keep", () => {
  const url = "https://user:pw9secret@example.invalid/hooks/T0K3NvalueXY?x=qq9";
  assert.equal(bashDetail({ command: "curl " + url }), "curl https://example.invalid/hooks");
  assert.equal(bashDetail({ command: "psql postgres://u:pw9secret@db.invalid/app" }), "psql [url]");
});

test("SYNTHETIC: a path that is quoted only in part hides the rest of its word", () => {
  const preview = (command) => bashDetail({ command });
  const users = "/" + "Users/";
  const home = "/" + "home/";
  assert.equal(preview("cd " + users + "'Ada Lane'/proj"), "cd [path]");
  assert.equal(
    preview('echo "it' + "'s " + home + 'Ada Lane/x" ok'),
    'echo "it' + "'s [path]" + '" ok'
  );
  assert.equal(preview("cat " + home + '"Ada Lane"/x | wc -l'), "cat [path] | wc -l");
  assert.equal(preview('cd "' + home + "Ada Lane"), 'cd "[path]');
  assert.equal(preview("bash -c 'cd " + home + "ada && npm test'"), "bash -c 'cd [path]'");
});

test("SYNTHETIC: a drive-letter path outside a home folder is hidden, with either slash", () => {
  const bs = String.fromCharCode(92);
  const parts = ["D:", "work", "proj", "notes.txt"];
  assert.equal(bashDetail({ command: "type " + parts.join(bs) }), "type [path]");
  assert.equal(bashDetail({ command: "cat " + parts.join("/") }), "cat [path]");
});

test("SYNTHETIC: a quoted one-level path is hidden", () => {
  assert.equal(bashDetail({ command: 'ls "/opt"' }), 'ls "[path]"');
});

test("SYNTHETIC: a CR alone ends the first line of a command preview", () => {
  const command = "echo one" + String.fromCharCode(13) + "cat second";
  assert.equal(bashDetail({ command }), "echo one");
});

test("SYNTHETIC: a key split by a line continuation is redacted whole", () => {
  const bs = String.fromCharCode(92);
  const cr = String.fromCharCode(13);
  const nl = String.fromCharCode(10);
  const key = "sk-" + "Kq7Zp2".repeat(3);
  for (const eol of [nl, cr + nl]) {
    const command = "echo " + key.slice(0, 9) + bs + eol + key.slice(9);
    assert.equal(bashDetail({ command }), "echo [REDACTED]");
  }
});

test("SYNTHETIC: the cut never leaves half of a surrogate pair", () => {
  const face = String.fromCodePoint(0x1f600);
  const detail = bashDetail({ command: "echo e" + face.repeat(40) });
  assert.equal(detail, "echo e" + face.repeat(32) + "…");
});

test("SYNTHETIC: an invisible character before a line break does not stop the join", () => {
  const bs = String.fromCharCode(92);
  const key = "sk-" + "Kq7Zp2".repeat(3);
  const gap = bs + String.fromCharCode(0x200b) + String.fromCharCode(10);
  const command = "echo " + key.slice(0, 9) + gap + key.slice(9);
  assert.equal(bashDetail({ command }), "echo [REDACTED]");
});

test("SYNTHETIC: a long Bash description is not cut inside a surrogate pair", () => {
  const face = String.fromCodePoint(0x1f600);
  const detail = bashDetail({ description: "ab" + face.repeat(60) });
  assert.equal(detail, "ab" + face.repeat(34) + String.fromCharCode(0x2026));
});

test("SYNTHETIC: only Bash carries a detail; other tools keep an empty one", () => {
  const rows = toolRows("Read", { file_path: "src/a.js", description: "Read the file" });
  assert.equal(rows[0].activity.path, "src/a.js");
  assert.equal(rows[0].activity.detail, "");
});

test("SYNTHETIC: an invisible character inside a key is dropped before redaction", () => {
  const zw = String.fromCharCode(0x200b);
  for (const inv of [zw, String.fromCharCode(0x202e), String.fromCharCode(0)]) {
    const d = bashDetail({ description: "use sk-ABC" + inv + "DEFGHIJKLMNOP now" });
    assert.equal(d, "use [REDACTED] now", inv.charCodeAt(0).toString(16));
  }
});

test("SYNTHETIC: the description is cut at 72 characters, after redaction", () => {
  const s71 = "a".repeat(71);
  const s72 = "b".repeat(72);
  const s73 = "c".repeat(73);
  assert.equal(bashDetail({ description: s71 }), s71);
  assert.equal(bashDetail({ description: s72 }), s72);
  const cut = bashDetail({ description: s73 });
  assert.equal(cut, "c".repeat(71) + "…");
  assert.equal(cut.length, 72);
  // a key across the cut: cutting first would leave "sk-AB" (too short for the rule)
  const across = bashDetail({ description: "x".repeat(65) + " sk-ABCDEFGHIJKLMNOP" });
  assert.ok(!across.includes("sk-"), across);
  assert.ok(!across.includes("ABC"), across);
  assert.equal(across, "x".repeat(65) + " [REDA…");
  // a huge description is bounded
  assert.equal(bashDetail({ description: "d".repeat(100000) }).length, 72);
});

test("SYNTHETIC: every secret rule of redactString applies to a Bash description", () => {
  const cases = [
    ["sk", "key sk-abcdefghijklmnop end", "abcdefghijklmnop"],
    ["gh", "tok ghp_" + "a1".repeat(10) + " end", "a1a1a1"],
    ["github_pat", "tok github_pat_" + "b2".repeat(10) + " end", "b2b2b2"],
    ["xox", "tok xoxb-1234567890ab end", "1234567890ab"],
    ["AKIA", "tok AKIAABCDEFGHIJKLMNOP end", "ABCDEFGHIJKLMNOP"],
    ["AIza", "tok AIza" + "Q".repeat(35) + " end", "QQQQQQ"],
    ["glpat", "tok glpat-" + "c3".repeat(10) + " end", "c3c3c3"],
    ["jwt", "tok eyJhbGciOi.eyJzdWIi.c2lnbmF0dXJl end", "c2lnbmF0dXJl"],
    ["pem", "-----BEGIN PRIVATE KEY-----MIIEsecretbody-----END PRIVATE KEY-----", "MIIEsecretbody"],
    ["query", "fetch /x?token=qrysecret1 end", "qrysecret1"],
    ["json", 'set {"password": "jsonsecret1"} end', "jsonsecret1"],
    ["kv", "use password=kvsecret1 end", "kvsecret1"],
    ["bearer", "send Bearer bearersecret1 end", "bearersecret1"],
    ["auth-bearer", "Authorization: Bearer abc!tailsecret1 end", "tailsecret1"],
    ["auth-other", "Authorization=authsecret1 end", "authsecret1"],
    ["signed-url", "get /f?Signature=sigsecret1 end", "sigsecret1"],
    ["npm", "tok npm_" + "N".repeat(36) + " end", "NNNNNN"],
    ["url-creds", "clone https://user:credsecret1@host.test/r end", "credsecret1"]
  ];
  for (const [rule, description, secret] of cases) {
    const d = bashDetail({ description });
    assert.ok(d.includes("[REDACTED]"), rule + ": " + d);
    assert.ok(!d.includes(secret), rule + ": " + d);
  }
});

test("SYNTHETIC: redaction runs on the raw description, before any tag strip, fold or slice", () => {
  const aiza = "AIza" + "Kq7".repeat(11) + "Zx";
  const zw = String.fromCharCode(0x200b);
  const cases = [
    ["tag in a kv secret", "login password=P<a>ss!word123", ["ss!word123", "word123", "P<a>"]],
    ["tag in URL credentials", "clone https://user:pa<ss>word9@host.test/r", ["word9", "pa<ss>"]],
    ["key past the old 4096 slice", " ".repeat(4087) + "sk-abcdefghijklmnop", ["abcdef", "sk-"]],
    ["key past 4096 behind spaces", " ".repeat(4058) + aiza, ["Kq7Kq7", "AIza"]],
    ["key past 4096 behind ZWSPs", zw.repeat(4058) + aiza, ["Kq7Kq7", "AIza"]]
  ];
  assert.equal(aiza.length, 39, "AIza plus 35 characters");
  for (const [name, description, fragments] of cases) {
    const d = bashDetail({ description });
    assert.ok(d.includes("[REDACTED]"), name + ": " + d);
    for (const f of fragments) assert.ok(!d.includes(f), name + " leaks " + f + ": " + d);
  }
});

/* #67: local-command lines (the caveat and the /clear command) are not parent turns; a
   custom command and a real prompt still are. Shapes are the real line structure, text is neutral. */
const L = require("../helpers/claude-lines");
const turnRows = (rows) => rows.filter((r) => r.message === "task / turn");

function feedParent(lines) {
  const state = P.createState();
  const rows = [];
  for (const text of lines) {
    const o = P.parseJsonLine(text);
    if (o) rows.push(...P.parseLine(o, state, { source: "s1.jsonl" }));
  }
  return rows;
}

test("#67: a header-only user line (no message) yields no row", () => {
  const header = L.line({
    type: "user",
    sessionId: L.SESSION,
    timestamp: "2026-01-02T03:04:05.000Z"
  });
  assert.deepEqual(feedParent([header]), []);
});

test("#67: the real post-/clear first lines (caveat, command, stdout) yield no rows", () => {
  const rows = feedParent([L.localCommandCaveat(), L.clearCommand(), L.localCommandStdout()]);
  assert.deepEqual(turnRows(rows), [], "no task / turn row from the /clear lines");
  assert.equal(rows.length, 0);
});

test("#67: /clear lines followed by a real prompt yield one task / turn row, lit on opus", () => {
  const prompt = L.userTurn("task text");
  const rows = feedParent([
    L.localCommandCaveat(),
    L.clearCommand(),
    L.localCommandStdout(),
    prompt
  ]);
  const turns = turnRows(rows);
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0].active, ["opus"]);
});

test("#67: /checkpoint lines still yield task / turn rows, lit on opus (count pinned)", () => {
  const rows = feedParent([L.customCommand("checkpoint"), L.customCommandInstructions()]);
  const turns = turnRows(rows);
  // the command line and its isMeta instructions line are each one parent user line
  assert.equal(turns.length, 2);
  for (const t of turns) assert.deepEqual(t.active, ["opus"]);
});

test("#67: a real prompt that quotes the /clear tag mid-text is still one turn row", () => {
  const prompt = L.userTurn("task text <command-name>/clear</command-name> more task text");
  const turns = turnRows(feedParent([prompt]));
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0].active, ["opus"]);
});

test("#67: a real prompt that quotes the caveat tag without isMeta is still one turn row", () => {
  const prompt = L.userTurn("<local-command-caveat>task text</local-command-caveat>");
  const turns = turnRows(feedParent([prompt]));
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0].active, ["opus"]);
});

test("#67: a prompt that starts with the /clear tag and carries real text lights the Lead", () => {
  const bare = JSON.parse(L.clearCommand()).message.content;
  const prompts = [
    "<command-name>/clear</command-name> task text",
    bare + " task text",
    bare.replace("<command-args></command-args>", "<command-args>task text</command-args>")
  ];
  for (const text of prompts) {
    const turns = turnRows(feedParent([L.userTurn(text)]));
    assert.equal(turns.length, 1, text);
    assert.deepEqual(turns[0].active, ["opus"], text);
  }
});

test("#67: an isMeta text line that is not exactly the caveat is still a turn row", () => {
  const caveat = JSON.parse(L.localCommandCaveat()).message.content;
  for (const content of [
    "note " + caveat + " after",
    caveat + " task text",
    caveat + " task text " + caveat
  ]) {
    const line = JSON.stringify({ ...JSON.parse(L.userTurn(content)), isMeta: true });
    assert.equal(turnRows(feedParent([line])).length, 1, content);
  }
});

test("#67: a caveat or bare /clear line with trailing whitespace is still skipped", () => {
  const NL = String.fromCharCode(10);
  for (const line of [L.localCommandCaveat(), L.clearCommand()]) {
    const o = JSON.parse(line);
    o.message.content += NL;
    assert.deepEqual(feedParent([JSON.stringify(o)]), [], JSON.stringify(o.message.content));
  }
});

test("SYNTHETIC: a Bash description drops every character that draws nothing before redacting", () => {
  const key = "sk-" + "Kq7Zp2".repeat(3);
  const points = [0x34f, 0x115f, 0x1160, 0x2800, 0x3164, 0xfe00, 0xfe0f, 0xe0000, 0xe0041, 0xe007f];
  for (const point of points) {
    const command = "echo " + key.slice(0, 5) + String.fromCodePoint(point) + key.slice(5);
    const detail = toolRows("Bash", { description: command })[0].activity.detail;
    assert.equal(detail, "echo [REDACTED]", point.toString(16));
  }
});

test("SYNTHETIC: a command preview drops every character that draws nothing before redacting", () => {
  const bs = String.fromCharCode(92);
  const nl = String.fromCharCode(10);
  const key = "sk-" + "Kq7Zp2".repeat(3);
  const head = "echo " + key.slice(0, 5);
  const tail = key.slice(5);
  const points = [0x34f, 0x115f, 0x1160, 0x2800, 0x3164, 0xfe00, 0xfe0f, 0xe0000, 0xe0041, 0xe007f];
  for (const point of points) {
    const hide = String.fromCodePoint(point);
    const commands = [
      head + hide + tail,
      /* between a continuation backslash and its newline: the join needs it gone first */
      head + bs + hide + nl + tail
    ];
    /* the two halves of one character, joined only by the continuation: gone after the join */
    if (hide.length === 2) commands.push(head + hide[0] + bs + nl + hide[1] + tail);
    for (const command of commands) {
      assert.equal(bashDetail({ command }), "echo [REDACTED]", point.toString(16));
    }
  }
});

test("SYNTHETIC: an emoji keeps its variation selector in labels and rows", () => {
  for (const point of [0x2764, 0x26a0]) {
    const emoji = String.fromCodePoint(point, 0xfe0f);
    const rows = toolRows("Read", { file_path: emoji });
    /* the message goes through displayText and cleanRow, the path through cleanRow */
    assert.equal(rows[0].message, "read · " + emoji);
    assert.equal(rows[0].activity.path, emoji);
  }
});

/* #49: isClearCommand marks a session that a /clear started (the ingest switches to it at once). */
test("#49: isClearCommand is true only for the parent's bare /clear command line", () => {
  assert.equal(P.isClearCommand(P.parseJsonLine(L.clearCommand())), true);
  assert.equal(P.isClearCommand(P.parseJsonLine(L.localCommandCaveat())), false, "caveat");
  assert.equal(P.isClearCommand(P.parseJsonLine(L.localCommandStdout())), false, "stdout");
  assert.equal(P.isClearCommand(P.parseJsonLine(L.customCommand("checkpoint"))), false);
  const bare = JSON.parse(L.clearCommand()).message.content;
  assert.equal(P.isClearCommand(P.parseJsonLine(L.userTurn(bare + " and some task"))), false);
  assert.equal(P.isClearCommand(P.parseJsonLine(L.userTurn("text " + bare))), false);
  const side = JSON.parse(L.clearCommand());
  side.isSidechain = true;
  assert.equal(P.isClearCommand(side), false, "a subagent line never counts");
  const asst = JSON.parse(L.clearCommand());
  asst.type = "assistant";
  assert.equal(P.isClearCommand(asst), false, "only a user line counts");
  assert.equal(P.isClearCommand(null), false);
  assert.equal(P.isClearCommand({ type: "user" }), false);
});

test("actor is none on the prompt and spawn rows and absent on every other row", () => {
  const state = P.createState();
  const rows = [];
  const feed = (text, opts) => rows.push(...P.parseLine(P.parseJsonLine(text), state, opts));
  const main = { source: "s1.jsonl" };
  feed(L.userTurn("task text"), main);
  feed(L.assistant([L.agentCall("toolu_1", "worker", "sonnet")]), main);
  feed(
    L.line({
      type: "user",
      sessionId: L.SESSION,
      isSidechain: true,
      agentId: "agent1",
      parentUuid: null,
      timestamp: "2026-01-02T03:04:05.000Z",
      message: { role: "user", content: "task text" }
    }),
    { source: "subagent:1", meta: { agentType: "worker", toolUseId: "toolu_1", model: "sonnet" } }
  );
  feed(L.notification("toolu_1", "agent1", "completed"), main);
  assert.deepEqual(
    rows.map((r) => [r.message.split(" · ")[0], r.role, "actor" in r ? r.actor : "-"]),
    [
      ["task / turn", "parent", "none"],
      ["delegates", "parent", "-"],
      ["spawned", "worker", "none"],
      ["Worker finished", "worker", "-"]
    ]
  );
});

test("#67: an isMeta line with text before an exact caveat element is still a turn row", () => {
  const caveat = JSON.parse(L.localCommandCaveat()).message.content;
  const line = JSON.stringify({ ...JSON.parse(L.userTurn("task text " + caveat)), isMeta: true });
  const turns = turnRows(feedParent([line]));
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0].active, ["opus"]);
});

test("#67: an isMeta line with only the opening caveat tag is still a turn row", () => {
  // nothing may follow the tag: with more text, the indexOf check alone would reject the line
  const line = JSON.stringify({
    ...JSON.parse(L.userTurn("<local-command-caveat>")),
    isMeta: true
  });
  const turns = turnRows(feedParent([line]));
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0].active, ["opus"]);
});

const at = (min) => `2026-01-01T00:${String(min).padStart(2, "0")}:00.000Z`;
/** Parse [effort, timestamp] lines in order and return the parent's level. */
function newestEffort(pairs) {
  const state = P.createState();
  for (const [effort, timestamp] of pairs) {
    P.parseLine(effortLine(effort, text, { timestamp }), state);
  }
  return state.roleModels.effort.parent;
}

const SONNET = "claude-sonnet-5-5";
const HAIKU = "claude-haiku-5-5";
const modelLine = (model, timestamp, extra) =>
  asst("m", model, u(1, 1), text, { timestamp, ...extra });
/** Parse [model, timestamp] lines in order and return the parent's model. */
function newestModel(pairs) {
  const state = P.createState();
  for (const [model, timestamp] of pairs) P.parseLine(modelLine(model, timestamp), state);
  return state.roleModels.own.parent;
}

/* [name, the two lines' timestamps (one entry: one line only), index of the line that must stand] */
const NEWEST = [
  ["an older line read later does not replace a newer one", [at(42), at(39)], 0],
  ["a newer line read later wins", [at(1), at(2)], 1],
  ["on equal timestamps the later-read line wins", [at(1), at(1)], 1]
];
for (const bad of [undefined, null, "", "not a time", {}]) {
  const label = JSON.stringify(bad);
  NEWEST.push(
    ["one untimed line counts " + label, [bad], 0],
    ["untimed after untimed wins " + label, [bad, bad], 1],
    ["timed after untimed wins " + label, [bad, at(1)], 1],
    ["untimed after timed is ignored " + label, [at(1), bad], 0]
  );
}

test("effort and model time: the newest line stands, an untimed one only until a timed one", () => {
  /* Also a lower level and a model switch: the values are not ranked. */
  const fields = [
    [newestEffort, "high", "low"],
    [newestModel, OPUS, SONNET]
  ];
  for (const [newest, ...values] of fields) {
    for (const [name, times, stands] of NEWEST) {
      const pairs = times.map((time, i) => [values[i], time]);
      assert.equal(newest(pairs), values[stands], values[0] + ": " + name);
    }
  }
});

test("effort time: a far-future line does not throw and keeps its level over a line read later", () => {
  const far = "+275760-09-13T00:00:00.000Z";
  assert.equal(
    newestEffort([
      ["max", far],
      ["low", at(1)]
    ]),
    "max"
  );
  assert.equal(
    newestEffort([
      ["low", at(1)],
      ["max", far]
    ]),
    "max"
  );
  /* Past the last date there is: not a time at all. */
  assert.equal(
    newestEffort([
      ["low", at(1)],
      ["max", "+999999-01-01T00:00:00Z"]
    ]),
    "low"
  );
});

test("effort time: each role keeps its own newest, and a new state starts clean", () => {
  const state = P.createState();
  const child = { timestamp: at(1), isSidechain: true, agentId: "c1" };
  P.parseLine(effortLine("high", text, { timestamp: at(50) }), state);
  P.parseLine(effortLine("low", text, child), state);
  assert.deepEqual(state.roleModels.effort, { parent: "high", planner: "low" });
  assert.deepEqual(Object.keys(state.roleModels), ["own", "declared", "seen", "effort"]);
  const next = P.createState();
  P.parseLine(effortLine("low", text, { timestamp: at(1) }), next);
  assert.deepEqual(next.roleModels.effort, { parent: "low" });
});

test("model time: model and effort keep separate times", () => {
  const state = P.createState();
  const feed = (model, min, effort) =>
    P.parseLine(modelLine(model, at(min), effort ? { effort } : {}), state);
  const seen = () => [state.roleModels.own.parent, state.roleModels.effort.parent];
  feed(OPUS, 1, "low");
  feed(SONNET, 10);
  assert.deepEqual(seen(), [SONNET, "low"], "a line without an effort moves the model only");
  feed(HAIKU, 0, "max");
  assert.deepEqual(seen(), [SONNET, "low"], "an older line moves neither");
  feed(HAIKU, 5, "high");
  assert.deepEqual(seen(), [SONNET, "high"], "newer than the effort, older than the model");
});

test("model time: each role keeps its own newest, and a new state starts clean", () => {
  const state = P.createState();
  const child = { isSidechain: true, agentId: "c1" };
  P.parseLine(modelLine(OPUS, at(50)), state);
  P.parseLine(modelLine(SONNET, at(1), child), state);
  assert.deepEqual(state.roleModels.own, { parent: OPUS, worker: SONNET });
  const next = P.createState();
  P.parseLine(modelLine(HAIKU, at(1)), next);
  assert.deepEqual(next.roleModels.own, { parent: HAIKU });
});
