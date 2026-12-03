"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  parseGitleaksToml,
  buildRuleFile,
  DROPPED,
  SAME_FILE_TAGS
} = require("../../scripts/vendor-gitleaks-rules.js");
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
    // Upstream has 13; the one on gcp-api-key held only key shaped examples.
    12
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

test("no Google API key shaped value is stored in plain text", () => {
  const file = path.join(__dirname, "../../lib/gitleaks-rules.json");
  const found = fs.readFileSync(file, "utf8").match(/AIza[0-9A-Za-z_-]{35}/g) || [];
  // The count only, so a failure never prints a value.
  assert.equal(found.length, 0);
});

test("the header records the source commit and the release with the same rule file", () => {
  assert.equal(data.commit, COMMIT);
  assert.ok(data.source.includes(COMMIT));
  assert.equal(data.sameFileAsTag, "v8.30.1");
});

test("a rule file that is not a known release gets no tag", () => {
  const toml = Buffer.from('[[rules]]\nid = "a"\n');
  const input = { commit: COMMIT, commitDate: "2025-11-20", toml, license: Buffer.from("L") };
  assert.ok(!("sameFileAsTag" in JSON.parse(buildRuleFile(input))));
});

test("the tag table names only the vendored rule file", () => {
  assert.deepEqual(SAME_FILE_TAGS, { [data.sourceSha256]: data.sameFileAsTag });
});

test("a rule file is tagged only when the tags map holds its sha256", () => {
  const toml = Buffer.from('[[rules]]\nid = "a"\n');
  const sha256 = crypto.createHash("sha256").update(toml).digest("hex");
  const input = { commit: COMMIT, commitDate: "2025-11-20", toml, license: Buffer.from("L") };
  const build = (tags) => JSON.parse(buildRuleFile({ ...input, tags }));
  assert.equal(build({ [sha256]: "v0.0.0-test" }).sameFileAsTag, "v0.0.0-test");
  assert.ok(!("sameFileAsTag" in build({ ["0".repeat(64)]: "v0.0.0-test" })));
});

test("the drop list in the JSON is the generator's", () => {
  assert.deepEqual(data.dropped, DROPPED);
});

test("only allowlist entries that are a whole Google API key are left out", () => {
  const key = "AIza" + "Q".repeat(35);
  const list = (regexes, extra = "") =>
    `[[rules.allowlists]]\n${extra}regexes = [${regexes.map((re) => `'''${re}'''`).join(", ")}]\n`;
  const toml = [
    '[[rules]]\nid = "mixed"\n',
    list([key, "keep-me", "^" + key, key + "Q"]),
    list([key], 'stopwords = ["w"]\n'),
    list([key], 'paths = ["p"]\n'),
    list([key]),
    '[[rules]]\nid = "emptied"\n',
    list([key]),
    '[[rules]]\nid = "untouched"\n',
    '[[rules.allowlists]]\nstopwords = ["s"]\n'
  ].join("");
  const built = buildRuleFile({
    commit: COMMIT,
    commitDate: "2025-11-20",
    toml: Buffer.from(toml),
    license: Buffer.from("L")
  });
  assert.deepEqual(JSON.parse(built).rules, [
    {
      id: "mixed",
      allowlists: [
        { regexes: ["keep-me", "^" + key, key + "Q"] },
        { stopwords: ["w"] },
        { paths: ["p"] }
      ]
    },
    { id: "emptied" },
    { id: "untouched", allowlists: [{ stopwords: ["s"] }] }
  ]);
});
