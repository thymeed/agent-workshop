"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { applyGitleaksRules } = require("../../lib/gitleaks-apply.js");
const { buildCorpus } = require("../helpers/gitleaks-corpus.js");

test("the vendored gitleaks rules leave ordinary prose, git output and code unchanged", () => {
  const text = buildCorpus();
  assert.ok(Buffer.byteLength(text) >= 300 * 1024, "corpus is at least 300 KB");
  assert.equal(applyGitleaksRules(text), text);
});

test("the corpus is deterministic for a given seed", () => {
  assert.equal(buildCorpus(7, 4096), buildCorpus(7, 4096));
  assert.notEqual(buildCorpus(7, 4096), buildCorpus(8, 4096));
});
