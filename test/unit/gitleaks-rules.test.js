"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { parseGitleaksToml, buildRuleFile } = require("../../scripts/vendor-gitleaks-rules.js");
const data = require(path.join(__dirname, "../../lib/gitleaks-rules.json"));

const COMMIT = "09242ce9c8a60d9b051fc2d166f9e849b88c7ac0";

test("vendored header matches the pinned commit and holds the license", () => {
  assert.equal(data.commit, COMMIT);
  assert.equal(data.commitDate, "2025-11-20");
  assert.equal(
    data.sourceSha256,
    "e163e53b9e7e8a8511e77271e2b323ed057759542a6d988258afe3a1fa329caf"
  );
  assert.ok(data.source.includes(COMMIT));
  assert.ok(data.license.startsWith("MIT License\n"));
  assert.ok(data.license.includes("Copyright (c) 2019 Zachary Rice"));
  assert.ok(data.license.includes("The above copyright notice and this permission notice shall"));
  assert.ok(data.license.trimEnd().endsWith("SOFTWARE."));
});

test("vendored rules are all there", () => {
  assert.equal(data.rules.length, 222);
  assert.equal(data.rules.filter((rule) => typeof rule.regex === "string").length, 221);
  assert.equal(new Set(data.rules.map((rule) => rule.id)).size, 222);
  assert.ok(data.rules.every((rule) => rule.regex || rule.path));
  assert.equal(
    data.rules.reduce((sum, rule) => sum + (rule.allowlists || []).length, 0),
    13
  );
  assert.ok(data.allowlist.paths.length > 0);
  assert.ok(data.allowlist.regexes.length > 0);
  assert.ok(data.allowlist.stopwords.length > 0);
});

test("parser reads every shape in the subset", () => {
  const parsed = parseGitleaksToml(String.raw`# comment
title = "t \"q\" \\ \t"
[allowlist]
paths = [
    '''a\.b''', # trailing comment
    "c",
]
[[rules]]
id = "one" # comment
regex = '''x'["#]\x60''''
entropy = 3.5
secretGroup = 2
keywords = []
[[rules.allowlists]]
condition = "AND"
regexTarget = 'line'
[[rules.allowlists]]
stopwords = ["s"]
[[rules]]
id = "two"
path = '''\.p12$'''
`);
  assert.deepEqual(parsed, {
    top: { title: 't "q" \\ \t' },
    allowlist: { paths: [String.raw`a\.b`, "c"] },
    rules: [
      {
        id: "one",
        regex: String.raw`x'["#]\x60'`,
        entropy: 3.5,
        secretGroup: 2,
        keywords: [],
        allowlists: [{ condition: "AND", regexTarget: "line" }, { stopwords: ["s"] }]
      },
      { id: "two", path: String.raw`\.p12$` }
    ]
  });
});

test("parser handles empty input, CRLF and a first newline in ''' strings", () => {
  assert.deepEqual(parseGitleaksToml(""), { top: {}, allowlist: null, rules: [] });
  const parsed = parseGitleaksToml("[[rules]]\r\nid = 'a'\r\nregex = '''\r\nx'''");
  assert.deepEqual(parsed.rules, [{ id: "a", regex: "x" }]);
});

test("parser throws on anything it does not understand", () => {
  const rule = '[[rules]]\nid = "a"\n';
  const cases = [
    [`${rule}severity = "high"`, /line 3: unknown key severity/],
    ["extra = 'x'", /unknown key extra in top/],
    ["[allowlist]\ncommits = []", /unknown key commits/],
    ["[extend]\n", /unknown table \[extend\]/],
    ["[[allowlists]]\n", /unknown table/],
    ["[[rules.allowlists]]\n", /before any/],
    ["[allowlist]\n[allowlist]\n", /duplicate \[allowlist\]/],
    [`${rule}id = "b"`, /duplicate key id/],
    [rule + rule, /duplicate rule id a/],
    ["[[rules]]\nregex = 'x'", /no id/],
    ['title = "a', /unterminated " string/],
    ["title = 'a", /unterminated ' string/],
    ["title = '''a", /unterminated ''' string/],
    ['title = """a"""', /not supported/],
    [String.raw`title = "\d"`, /unsupported escape/],
    ["title = bare", /expected a string/],
    ['title = "a" "b"', /unexpected text/],
    [`${rule}entropy = "3"`, /expected a number/],
    [`${rule}entropy = 3e5`, /expected a number/],
    [`${rule}keywords = "k"`, /expected an array/],
    [`${rule}keywords = ["a" "b"]`, /expected , or \]/],
    [`${rule}keywords = ["a",`, /expected a string/],
    [`${rule}tags.x = 1`, /expected a key/]
  ];
  for (const [toml, message] of cases) {
    assert.throws(() => parseGitleaksToml(toml), message, toml);
  }
});

test("rule file output is deterministic and checks its arguments", () => {
  const input = {
    commit: COMMIT,
    commitDate: "2025-11-20",
    toml: Buffer.from('[[rules]]\nid = "a"\n'),
    license: Buffer.from("L\r\n")
  };
  const json = buildRuleFile(input);
  assert.equal(buildRuleFile(input), json);
  assert.equal(JSON.parse(json).license, "L\n");
  assert.throws(() => buildRuleFile({ ...input, commit: "09242ce9" }), /40 character/);
  assert.throws(() => buildRuleFile({ ...input, commitDate: "" }), /YYYY-MM-DD/);
});
