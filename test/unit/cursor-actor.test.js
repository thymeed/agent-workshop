/**
 * The Cursor source's `actor` field, through the actual bridge: rows where nobody acted, or
 * where the parent acted although `role` names the child.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const http = require("http");
const assert = require("node:assert/strict");
const { test } = require("node:test");

const { startBridgeForSmoke, stopBridgeForSmoke } = require("../bridge-smoke-harness.js");

const SESSION = "11111111-2222-4333-8444-555555555555";
const CHILD = "b81d4f60-2c37-4e59-9a1b-7d3e5f8c0a24";

function events(port) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/api/events", timeout: 5000 }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve(JSON.parse(body).events || []));
    });
    req.on("timeout", () => req.destroy(new Error("timeout on /api/events")));
    req.on("error", reject);
  });
}

const line = (role, content) => JSON.stringify({ role, message: { content } }) + "\n";
const text = (value) => ({ type: "text", text: value });
const task = (description) => ({
  type: "tool_use",
  name: "Task",
  input: { subagent_type: "generalPurpose", description }
});
const ended = (error) => JSON.stringify({ type: "turn_ended", status: "error", error }) + "\n";

test("Cursor rows carry actor only on the prompt, handoff, spawn and user-stop rows", async () => {
  const info = await startBridgeForSmoke();
  try {
    const dir = path.join(info.transcriptsDir, SESSION);
    fs.mkdirSync(path.join(dir, "subagents"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, SESSION + ".jsonl"),
      line("user", [text("<user_query>task text</user_query>")]) +
        line("assistant", [task("first"), task("second")]) +
        ended("usage limit reached") +
        ended("composer_abort_controller_aborted")
    );
    fs.writeFileSync(
      path.join(dir, "subagents", CHILD + ".jsonl"),
      line("user", [text("child task text")]) +
        line("assistant", [text("child reply")]) +
        ended("user_stopped_generation")
    );
    /* Wait for the rows, not for a fixed time. */
    let rows = [];
    const deadline = Date.now() + 30000;
    while (rows.length < 8 && Date.now() < deadline) {
      rows = (await events(info.port)).filter((e) => e.source !== "bridge");
      if (rows.length < 8) await new Promise((resolve) => setTimeout(resolve, 150));
    }
    const seen = rows
      .map((e) => {
        const parts = e.message.split(" · ");
        return [parts[0], parts[parts.length - 1], !!e.usage, "actor" in e ? e.actor : "-"];
      })
      .sort();
    assert.deepEqual(seen, [
      ["delegates", "first", true, "parent"],
      ["delegates", "second", false, "parent"],
      ["spawned", "child task text", true, "none"],
      ["task / turn", "task text", true, "none"],
      ["turn ended", "composer_abort_controller_aborted", false, "none"],
      ["turn ended", "usage limit reached", false, "-"],
      ["turn ended", "user_stopped_generation", false, "none"],
      ["working", "child reply", true, "-"]
    ]);
  } finally {
    await stopBridgeForSmoke();
  }
});
