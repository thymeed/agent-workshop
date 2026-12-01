/**
 * Tests for lib/redact.js. The JWT rule is a linear helper that must keep exactly the matches of
 * the old regex (kept here only, as the reference), and must stay linear on long inputs.
 */
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { redactString, redactJwt } = require("../../lib/redact");

const OLD_JWT = /\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g;
const oldJwt = (text) => text.replace(OLD_JWT, "[REDACTED]");

test("the linear JWT rule matches the old regex on a fixed list", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl";
  const list = [
    jwt,
    "token " + jwt + " end",
    "x-" + jwt,
    "x_" + jwt,
    "https://host.test/cb?id_token=" + jwt + "&state=1",
    jwt + "-" + jwt,
    "eyJa.b.c-",
    "eyJa.b.c- tail",
    jwt + ".",
    jwt + ".more",
    "eyJabc",
    "eyJabc.def",
    "eyJabc.def.",
    "eyJ-eyJ-eyJ-eyJ",
    "eyJ-".repeat(50),
    "eyJ",
    "eyJ.a.b",
    "eyJa..b",
    "-eyJa.b.c",
    "eyJa.b.c_d",
    "aeyJb.c.d",
    "eyJa.b.c eyJd.e.f",
    ""
  ];
  let changed = 0;
  for (const s of list) {
    assert.equal(redactJwt(s), oldJwt(s), JSON.stringify(s));
    if (oldJwt(s) !== s) changed += 1;
  }
  assert.ok(changed >= 8, "the list exercises real matches: " + changed);
  assert.equal(redactJwt("x_" + jwt), "x_" + jwt, "no word boundary after _: no match");
  assert.equal(redactJwt("x-" + jwt), "x-[REDACTED]");
});

test("the linear JWT rule matches the old regex on seeded fuzz", () => {
  let seed = 0x5eed1234;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const alphabet = ["e", "y", "J", "-", "_", ".", "a", "1", " ", "eyJ"];
  let matched = 0;
  let unmatched = 0;
  for (let i = 0; i < 20000; i++) {
    const len = Math.floor(rand() * 61);
    let s = "";
    while (s.length < len) s += alphabet[Math.floor(rand() * alphabet.length)];
    s = s.slice(0, len);
    const want = oldJwt(s);
    assert.equal(redactJwt(s), want, JSON.stringify(s));
    if (want !== s) matched += 1;
    else if (s.includes("eyJ")) unmatched += 1;
  }
  assert.ok(matched > 100, "fuzz hits real matches: " + matched);
  assert.ok(unmatched > 100, "fuzz hits failed candidates: " + unmatched);
});

test("redactString stays linear on a long eyJ run with no dot", () => {
  const best = (n) => {
    const input = "eyJ-".repeat(n);
    let min = Infinity;
    for (let i = 0; i < 5; i++) {
      const t0 = process.hrtime.bigint();
      const out = redactString(input);
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      assert.equal(out, input, "nothing to redact");
      min = Math.min(min, ms);
    }
    return min;
  };
  const t64 = best(16 * 1024);
  const t256 = best(64 * 1024);
  const ratio = t256 / Math.max(t64, 0.001);
  assert.ok(
    t256 < 100 || ratio < 8,
    "256 KB " + t256.toFixed(1) + " ms, 64 KB " + t64.toFixed(1) + " ms, ratio " + ratio.toFixed(1)
  );
});
