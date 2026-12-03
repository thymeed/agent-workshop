"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { samples } = require("../helpers/regex-sample");
const data = require("../../lib/gitleaks-rules.json");
const apply = require("../../lib/gitleaks-apply.js");
const { redactString } = require("../../lib/redact.js");

const { applyGitleaksRules, convertRegex, loadRules } = apply;
const R = "[REDACTED]";

/* Fake secrets are built here so that no secret-looking literal is stored. */
const ALPHABET = "q7Rt2Wm9Xk4Lp8Vz3Nc6Hd5Jf1Gs0Bn";
const fake = (n) =>
  Array.from({ length: n }, (_, i) => ALPHABET[(i * 7) % ALPHABET.length]).join("");

const only = (rule) => loadRules([{ id: "t", ...rule }], {});
const run = (rule, text) => applyGitleaksRules(text, only(rule));
const js = (re2) => {
  const { source, flags } = convertRegex(re2);
  return new RegExp(source, flags);
};

test("every rule is loaded or on the drop list", () => {
  const dropped = Object.keys(apply.DROPPED_RULES);
  assert.deepEqual(dropped.sort(), [
    "curl-auth-header",
    "curl-auth-user",
    "freemius-secret-key",
    "hashicorp-tf-password",
    "kubernetes-secret-yaml",
    "nuget-config-password",
    "pkcs12-file"
  ]);
  assert.deepEqual(
    data.dropped.map((entry) => entry.id),
    [
      "freemius-secret-key",
      "hashicorp-tf-password",
      "kubernetes-secret-yaml",
      "nuget-config-password",
      "pkcs12-file",
      "curl-auth-header",
      "curl-auth-user"
    ]
  );
  assert.equal(apply.LOADED_RULE_IDS.length + dropped.length, 222);
  assert.deepEqual(
    [...apply.LOADED_RULE_IDS, ...dropped].sort(),
    data.rules.map((rule) => rule.id).sort()
  );
  assert.ok(!apply.LOADED_RULE_IDS.includes("curl-auth-header"));
  assert.ok(!apply.LOADED_RULE_IDS.includes("curl-auth-user"));
});

test("every dropped id names a rule in the file, with a reason", () => {
  const ids = new Set(data.rules.map((rule) => rule.id));
  for (const entry of data.dropped) {
    assert.ok(ids.has(entry.id), entry.id);
    assert.equal(typeof entry.reason, "string", entry.id);
    assert.ok(entry.reason.length > 0, entry.id);
  }
  assert.equal(data.rules.length - data.dropped.length, apply.LOADED_RULE_IDS.length);
});

test("an unlisted rule that cannot be loaded throws", () => {
  for (const rule of [
    {},
    { regex: "a", path: "x" },
    { regex: "(" },
    { regex: "a)" },
    { regex: String.raw`\p{L}` },
    { regex: "(?m)^a" },
    { regex: "[[:word:]]" },
    { regex: "(a)", secretGroup: 2 }
  ]) {
    assert.throws(() => only(rule), /gitleaks rule t:/, JSON.stringify(rule));
  }
});

test("rules with no capture group are pinned", () => {
  const prefixed = (prefix, names) => names.split(" ").map((name) => prefix + name);
  assert.deepEqual(
    [...apply.NO_GROUP_RULE_IDS],
    [
      "1password-secret-key",
      "1password-service-account-token",
      "age-secret-key",
      "artifactory-api-key",
      "artifactory-reference-token",
      "aws-amazon-bedrock-api-key-short-lived",
      "clojars-api-token",
      "doppler-api-token",
      "duffel-api-token",
      "dynatrace-api-token",
      "easypost-api-token",
      "easypost-test-api-token",
      ...prefixed("flutterwave-", "encryption-key public-key secret-key"),
      "frameio-api-token",
      ...prefixed("github-", "app-token fine-grained-pat oauth pat refresh-token"),
      ...prefixed("gitlab-", "cicd-job-token deploy-token feature-flag-client-token feed-token"),
      ...prefixed("gitlab-", "incoming-mail-token kubernetes-agent-token oauth-app-secret pat"),
      ...prefixed("gitlab-", "pat-routable ptt rrt runner-authentication-token"),
      ...prefixed("gitlab-", "runner-authentication-token-routable scim-token session-cookie"),
      "harness-api-key",
      "hashicorp-tf-api-token",
      "linear-api-key",
      "private-key",
      "pypi-upload-token",
      "sentry-org-token",
      ...prefixed("shopify-", "access-token custom-access-token private-app-access-token"),
      "shopify-shared-secret",
      ...prefixed("slack-", "app-token bot-token config-access-token config-refresh-token"),
      ...prefixed("slack-", "legacy-bot-token legacy-token legacy-workspace-token user-token"),
      "slack-webhook-url",
      "twilio-api-key"
    ]
  );
});

test("conversion: leading and scoped (?i)", () => {
  assert.ok(js("(?i)abc").test("ABC"));
  const scoped = js("^AB(?i)cd$");
  assert.ok(scoped.test("ABCD"));
  assert.ok(!scoped.test("abcd"));
  const alternation = js("^(?:X(?i)y|z)W$");
  assert.ok(alternation.test("XYW"));
  assert.ok(alternation.test("ZW"));
  assert.ok(!alternation.test("zw"));
  assert.ok(!alternation.test("xyW"));
  assert.ok(!alternation.test("XzW"));
  const off = js("(?i)a(?-i:B)c");
  assert.ok(off.test("ABC"));
  assert.ok(!off.test("abc"));
});

test("conversion: named groups, POSIX class, anchors, escapes", () => {
  assert.equal(js("(?P<one>a)").exec("a").groups.one, "a");
  assert.ok(js("^[[:alnum:]]{3}$").test("aZ9"));
  assert.ok(!js("^[[:alnum:]]{3}$").test("a:]"));
  assert.ok(js(String.raw`\Aa\z`).test("a"));
  assert.ok(!js(String.raw`a\z`).test("a\n"));
  assert.ok(!js(String.raw`\Aa`).test("ba"));
  assert.ok(js(String.raw`\x60`).test(String.fromCharCode(0x60)));
  assert.ok(js("^[^]]$").test("a"));
  assert.ok(!js("^[^]]$").test("]"));
});

test("conversion: dot and whitespace mean what they mean in RE2", () => {
  const nbsp = String.fromCharCode(0xa0);
  assert.ok(js("a.b").test("a\rb"));
  assert.ok(!js("a.b").test("a\nb"));
  assert.ok(js("(?s:a.b)").test("a\nb"));
  assert.ok(js(String.raw`a\sb[\s]c`).test("a b\tc"));
  assert.ok(!js(String.raw`\s`).test(nbsp));
  assert.ok(!js(String.raw`[\s]`).test("\v"));
  assert.ok(js(String.raw`^\S[\S]$`).test(nbsp + "\v"));
  assert.ok(!js(String.raw`[\S]`).test(" "));
});

test("masks the first non-empty group, or secretGroup, or the whole match", () => {
  assert.equal(run({ regex: "id=(?:(x[a-z]+)|(y[a-z]+));" }, "id=yq; id=xq;"), `id=${R}; id=${R};`);
  assert.equal(run({ regex: "(k)=(v[a-z]+)", secretGroup: 2 }, "k=vqz"), `k=${R}`);
  assert.equal(run({ regex: "tok_[a-z]+" }, "a tok_abc b"), `a ${R} b`);
  assert.equal(run({ regex: "a(z*)b" }, "ab"), R);
  assert.equal(run({ regex: "tok" }, ""), "");
});

test("keywords prefilter ignores case and gates the rule", () => {
  const rule = { regex: "(?i)v=(a[a-z]+)", keywords: ["MyKey"] };
  assert.equal(run(rule, "v=abc"), "v=abc");
  assert.equal(run(rule, "MYKEY v=abc"), `MYKEY v=${R}`);
});

test("entropy is taken on the secret and must be above the threshold", () => {
  assert.equal(apply.shannonEntropy("aabb"), 1);
  const rule = { regex: "key=([a-z]+)", entropy: 1 };
  assert.equal(run(rule, "key=aabb"), "key=aabb");
  assert.equal(run(rule, "key=abcd"), `key=${R}`);
});

test("allowlists: target, stopwords and condition", () => {
  const rule = (list) => ({ regex: "key=(v[a-z]*)", allowlists: [list] });
  const text = "pre key=vabc";
  const masked = `pre key=${R}`;
  assert.equal(run(rule({ regexes: ["^vabc$"] }), text), text);
  assert.equal(run(rule({ regexes: ["^key="] }), text), masked);
  assert.equal(run(rule({ regexTarget: "match", regexes: ["^key="] }), text), text);
  assert.equal(run(rule({ regexTarget: "line", regexes: ["^pre"] }), text), text);
  assert.equal(
    run(rule({ regexTarget: "line", regexes: ["^pre"] }), "pre\nkey=vabc"),
    `pre\nkey=${R}`
  );
  assert.equal(run(rule({ stopwords: ["AB"] }), text), text);
  assert.equal(run(rule({ stopwords: ["key"] }), text), masked);
  const both = { condition: "AND", regexes: ["^v"], stopwords: ["zz"] };
  assert.equal(run(rule(both), text), masked);
  assert.equal(run(rule(both), "key=vzz"), "key=vzz");
  assert.equal(run(rule({ regexes: ["^v"], stopwords: ["zz"] }), text), text);
  assert.equal(run(rule({ paths: ["x"] }), text), masked);
  assert.equal(run(rule({ condition: "AND", paths: ["x"], regexes: ["^v"] }), text), masked);
  assert.equal(run({ regex: "key=([a-z]+)" }, "key=true"), "key=true");
  assert.equal(
    run({ regex: "key=([a-z]+)" }, "key=abcdefghijklmnopqrstuvwxyz"),
    "key=abcdefghijklmnopqrstuvwxyz"
  );
});

test("every match goes, markers are never cut or masked again", () => {
  const rule = { regex: "<([^>]+)>" };
  assert.equal(run(rule, "<ab> <cd> <ef>"), `<${R}> <${R}> <${R}>`);
  assert.equal(run(rule, `<${R}>`), `<${R}>`);
  assert.equal(run({ regex: "DACT" }, R), R);
  assert.equal(run(rule, `<ab${R}cd>`), `<${R}>`);
  assert.equal(run({ regex: "ab\\[RED" }, `ab${R}`), R);
  assert.equal(run({ regex: "TED\\]cd" }, `${R}cd`), R);
});

test("overlapping rules read the same input and merge", () => {
  const rules = loadRules(
    [
      { id: "a", regex: "abc" },
      { id: "b", regex: "bcde" }
    ],
    {}
  );
  assert.equal(applyGitleaksRules("-abcde-", rules), `-${R}-`);
});

test("redactString masks fake secrets the older rules miss, once", () => {
  const cases = [
    ["shpat_", "0123456789abcdef".repeat(2)],
    ["dp.pt.", fake(43)],
    ["lin_api_", fake(40)]
  ];
  for (const [prefix, body] of cases) {
    const once = redactString(`use ${prefix}${body} now`);
    assert.equal(once, `use ${R} now`, prefix);
    assert.equal(redactString(once), once);
  }
  const keyed = redactString(`datadog = ${fake(40).toLowerCase()}`);
  assert.equal(keyed, `datadog = ${R}`);
  const curl = redactString(`curl -H "X-Api-Token: ${fake(24)}" -u someone:${fake(12)} x`);
  assert.ok(!curl.includes(fake(12)), curl);
  assert.equal(redactString(curl), curl);
});

test("microsoft-teams-webhook masks the whole URL, not a part of it", () => {
  const teams = loadRules(
    data.rules.filter((rule) => rule.id === "microsoft-teams-webhook"),
    {}
  );
  const h8 = fake(8).toLowerCase();
  const g4 = fake(4).toLowerCase();
  const g12 = fake(12).toLowerCase();
  const guid = `${h8}-${g4}-${g4}-${g4}-${g12}`;
  const hex32 = fake(32).toLowerCase();
  const url = `https://${fake(6).toLowerCase()}.webhook.office.com/webhookb2/${guid}@${guid}/IncomingWebhook/${hex32}/${guid}`;
  assert.equal(applyGitleaksRules(`post ${url} now`, teams), `post ${R} now`);
  for (const part of [hex32, g12, h8]) {
    assert.ok(!applyGitleaksRules(url, teams).includes(part), part);
  }
});

test("jwt-base64 masks the whole token, not only its first capture group", () => {
  const jwt = loadRules(
    data.rules.filter((rule) => rule.id === "jwt-base64"),
    {}
  );
  const tail = fake(50);
  const token = `ZXlKaGJHY2lPaU${tail}==`;
  const out = applyGitleaksRules(`token ${token} end`, jwt);
  assert.equal(out, `token ${R} end`);
  assert.ok(!out.includes(tail), out);
});

/* Stripped rules (lazy piece removed, match start walked back) against an unstripped copy. */
const ALL_LOADED = loadRules(data.rules);
const UNSTRIPPED = loadRules(data.rules, apply.DROPPED_RULES, { strip: false });
const STRIPPED_IDS = ALL_LOADED.filter((rule) => rule.back > 0).map((rule) => rule.id);
const ALLOW_WORDS = data.rules
  .find((rule) => rule.id === "generic-api-key")
  .allowlists.flatMap((list) => list.stopwords || [])
  .slice(0, 3);
const KEY_PREFIXES = [
  "primary_",
  "bucket.",
  "",
  "x",
  "a.b-c_d ",
  "abcdefghij".repeat(12) + "_",
  "line one\n  "
];

/* Texts for one rule: samples of its own regex, behind key prefixes, doubled and near words. */
function samplesFor(rule, source) {
  const out = [];
  samples(source, 60, 7).forEach((match, i) => {
    const prefix = KEY_PREFIXES[i % KEY_PREFIXES.length];
    const keyword = rule.keywords[0] || "";
    out.push(prefix + match, match + " " + match, prefix + match + "\n" + prefix + match);
    out.push(keyword + "_" + match, ALLOW_WORDS[i % ALLOW_WORDS.length] + match);
  });
  return out;
}

test("stripped rules mask exactly what the unstripped rules mask", () => {
  const unexercised = [];
  for (const id of STRIPPED_IDS) {
    const stripped = ALL_LOADED.find((rule) => rule.id === id);
    const plain = UNSTRIPPED.find((rule) => rule.id === id);
    const raw = data.rules.find((rule) => rule.id === id);
    let hits = 0;
    for (const text of samplesFor(raw, plain.regex.source)) {
      const want = applyGitleaksRules(text, [plain]);
      assert.equal(applyGitleaksRules(text, [stripped]), want, id + ": " + JSON.stringify(text));
      if (want !== text) hits++;
    }
    if (!hits) unexercised.push(id);
  }
  assert.equal(STRIPPED_IDS.length, 100);
  assert.deepEqual(unexercised, [], "no sample matched these rules");
});

test("every stripped rule has at least one capture group", () => {
  for (const id of STRIPPED_IDS) {
    assert.ok(ALL_LOADED.find((rule) => rule.id === id).groups > 0, id);
  }
});

test("stripped rules stay under 1000 ms on a 1 MB adversarial input", () => {
  for (const id of [
    "cisco-meraki-api-key",
    "cohere-api-token",
    "okta-access-token",
    "privateai-api-token",
    "sumologic-access-id",
    "generic-api-key"
  ]) {
    const rule = data.rules.find((entry) => entry.id === id);
    const unit = rule.keywords[0] + "Q".repeat(200) + "!" + rule.keywords[0];
    const text = unit.repeat(Math.ceil(1000000 / unit.length));
    const loaded = loadRules([rule], {});
    const started = performance.now();
    applyGitleaksRules(text, loaded);
    const ms = performance.now() - started;
    assert.ok(ms < 1000, `${id}: ${Math.round(ms)} ms`);
  }
});

test("the walked-back match start still reaches an allowlist word before the keyword", () => {
  const generic = ALL_LOADED.filter((rule) => rule.id === "generic-api-key");
  const value = fake(32);
  for (const key of ["primary_key", "bucket.key", "public-key"]) {
    const text = key + " = " + value;
    assert.equal(applyGitleaksRules(text, generic), text, key);
  }
  assert.equal(applyGitleaksRules("my_key = " + value, generic), "my_key = " + R);
});

test("an allowlist word on another line does not stop a secret being masked", () => {
  const first = fake(32);
  const second = [...first].reverse().join("");
  const head = `RUN --mount=type=secret, my_auth\n= ${first} my_auth = `;
  const out = redactString(head + second);
  assert.ok(!out.includes(second), out);
  assert.ok(out.endsWith(`my_auth = ${R}`), out);
});

// One of upstream's allowlist examples, encoded so that scanners do not flag this file.
const UPSTREAM_EXAMPLE = Buffer.from(
  "QUl6YVN5QW5MQTdOZmVMcXVXMXRKRnB4X2VRQ3hvWC1vbzZZeUlz",
  "base64"
).toString("utf8");

test("an upstream gcp-api-key example string is still masked", () => {
  const sample = UPSTREAM_EXAMPLE;
  for (const input of [sample, `see ${sample} here`, JSON.stringify({ k: sample })]) {
    const out = redactString(input);
    assert.ok(out.includes("[REDACTED]") && !out.includes(sample), "example left in the clear");
  }
});

test("the gitleaks layer on its own masks an upstream gcp-api-key example", () => {
  // Upstream allows this string. The vendored file no longer holds that allowlist.
  assert.equal(applyGitleaksRules(UPSTREAM_EXAMPLE), R);
});

test("an empty secret group masks nothing", () => {
  const rule = { regex: "key=([a-z0-9]*)end", secretGroup: 1 };
  assert.equal(run(rule, "key=end"), "key=end");
  assert.equal(run(rule, "key=q7rt2wend"), `key=${R}end`);
});

test("a stopword matches a secret written in uppercase", () => {
  const rule = { regex: "key=([A-Za-z]+)", allowlists: [{ stopwords: ["example"] }] };
  assert.equal(run(rule, "key=ABCEXAMPLEXYZ"), "key=ABCEXAMPLEXYZ");
  assert.equal(run(rule, "key=ABCSECRETXYZ"), `key=${R}`);
});

test("ranges found out of order or overlapping are all masked", () => {
  const rules = loadRules(
    [
      { id: "late", regex: "(m4Xp)" },
      { id: "early", regex: "(q7Rt)" },
      { id: "wide", regex: "(Vz3 Nc6Hd)" },
      { id: "inner", regex: "(3 Nc)" }
    ],
    {}
  );
  assert.equal(applyGitleaksRules("q7Rt x m4Xp", rules), `${R} x ${R}`);
  assert.equal(applyGitleaksRules("q7Rt Vz3 Nc6Hd m4Xp", rules), `${R} ${R} ${R}`);
});
