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

test("Authorization: Basic drops the credential and keeps the scheme word", () => {
  const out = redactString("Authorization: Basic dXNlcjpwYXNzd29yZA==");
  assert.ok(!out.includes("dXNlcjpwYXNzd29yZA"), "credential must not appear: " + out);
  assert.ok(!out.includes("="), "base64 padding must not be left behind: " + out);
  assert.ok(out.includes("[REDACTED]"), out);
});

test("Authorization: Basic header name is case-insensitive", () => {
  for (const header of ["authorization", "AUTHORIZATION"]) {
    const out = redactString(header + ": Basic dXNlcjpwYXNzd29yZA==");
    assert.ok(!out.includes("dXNlcjpwYXNzd29yZA"), header + ": " + out);
    assert.ok(!out.includes("="), header + " padding: " + out);
  }
});

test("Authorization: Basic redacts a value with one or two = padding signs", () => {
  const one = redactString("Authorization: Basic dXNlcjpwYXNz=");
  assert.ok(!one.includes("dXNlcjpwYXNz"), one);
  assert.ok(!one.includes("="), one);
  const two = redactString("Authorization: Basic dXNlcjpwYXNzd29yZA==");
  assert.ok(!two.includes("dXNlcjpwYXNzd29yZA"), two);
  assert.ok(!two.includes("="), two);
});

test("Authorization: Basic redaction stops at the end of its line", () => {
  const out = redactString("Authorization: Basic dXNlcjpwYXNzd29yZA==\nnext line");
  assert.ok(!out.includes("dXNlcjpwYXNzd29yZA"), out);
  assert.ok(out.endsWith("\nnext line"), "the following line is kept: " + out);
});

test("ordinary prose with authorization or Basic is not redacted", () => {
  const prose = [
    "The authorization was Basic enough",
    "Basic authentication is described in the docs",
    "Authorization header is described in the docs"
  ];
  for (const text of prose) assert.equal(redactString(text), text);
});

test("Authorization: Digest drops the whole key=value list and keeps the scheme", () => {
  const line =
    'Authorization: Digest username="fakeuser", realm="fakerealm", nonce="fakenonce", response="fakeresp"';
  const out = redactString(line + "\nnext line");
  for (const secret of ["fakeuser", "fakerealm", "fakenonce", "fakeresp"]) {
    assert.ok(!out.includes(secret), secret + " must not appear: " + out);
  }
  assert.equal(out, "Authorization: Digest [REDACTED]\nnext line");
});

test("Authorization: other schemes keep the scheme word and drop the rest", () => {
  assert.equal(
    redactString("Authorization: Negotiate YIIBfakeTOKEN"),
    "Authorization: Negotiate [REDACTED]"
  );
  assert.equal(
    redactString("Authorization: AWS4-HMAC-SHA256 Credential=FAKEKEY/2026, Signature=ff00ff"),
    "Authorization: AWS4-HMAC-SHA256 [REDACTED]"
  );
});

test("Authorization with a single token and no scheme is redacted whole", () => {
  assert.equal(redactString("Authorization: fakeTokenABC123"), "Authorization: [REDACTED]");
  assert.equal(redactString("Authorization=fakeTokenABC123"), "Authorization=[REDACTED]");
});

test("Authorization with a quoted value and Bearer keep their behaviour", () => {
  const quoted = redactString('Authorization: "Basic fakeCred"');
  assert.ok(!quoted.includes("fakeCred"), quoted);
  assert.ok(quoted.includes("Basic [REDACTED]"), quoted);
  assert.equal(
    redactString("Authorization: Bearer fakeToken.abc"),
    "Authorization: Bearer [REDACTED]"
  );
});

test("a bare Authorization label, Digest in prose, and the line after a header are not redacted", () => {
  assert.equal(redactString("Authorization:"), "Authorization:");
  assert.equal(
    redactString("Digest authentication is described in the docs"),
    "Digest authentication is described in the docs"
  );
  const out = redactString(
    "Authorization: Basic fakeCred\nThe next line mentions Basic and Digest"
  );
  assert.ok(out.endsWith("\nThe next line mentions Basic and Digest"), out);
});

test("redactString stays linear on a long Authorization header value", () => {
  const shapes = [
    (n) => "Authorization: Digest " + 'k="v", '.repeat(n),
    (n) => "Authorization: " + "a".repeat(n),
    (n) => '"Authorization": "' + "a ".repeat(n),
    (n) => "Authorization:" + " ".repeat(n) + "x",
    (n) => '\\"Authorization\\": \\"' + "a".repeat(n) + '\\"',
    (n) => '"Authorization: ' + "a ".repeat(n),
    (n) => "Authorization=Digest " + 'k="v", '.repeat(n),
    (n) => '"Authorization":"Basic x",'.repeat(n)
  ];
  for (const shape of shapes) {
    const best = (n) => {
      const input = shape(n);
      let min = Infinity;
      for (let i = 0; i < 5; i++) {
        const t0 = process.hrtime.bigint();
        const out = redactString(input);
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        assert.ok(out.includes("[REDACTED]"), "the header is redacted");
        min = Math.min(min, ms);
      }
      return min;
    };
    const t16 = best(16 * 1024);
    const t64 = best(64 * 1024);
    const ratio = t64 / Math.max(t16, 0.001);
    assert.ok(
      t64 < 100 || ratio < 8,
      "64k " + t64.toFixed(1) + " ms, 16k " + t16.toFixed(1) + " ms, ratio " + ratio.toFixed(1)
    );
  }
});

test("JSON key Authorization with Basic keeps the scheme and the closing quote", () => {
  assert.equal(
    redactString('"Authorization": "Basic fakeCred123"'),
    '"Authorization": "Basic [REDACTED]"'
  );
  assert.equal(
    redactString("'Authorization': 'Basic fakeCred123'"),
    "'Authorization': 'Basic [REDACTED]'"
  );
});

test("JSON key Authorization with another scheme or a single token is redacted", () => {
  assert.equal(
    redactString('"Authorization": "Negotiate YIIBfakeTOKEN"'),
    '"Authorization": "Negotiate [REDACTED]"'
  );
  assert.equal(redactString('"Authorization": "fakeTokenABC123"'), '"Authorization": "[REDACTED]"');
  assert.equal(
    redactString('"Authorization" : "fakeTokenABC123"'),
    '"Authorization" : "[REDACTED]"'
  );
});

test("a JSON object keeps the keys after an Authorization value intact", () => {
  const out = redactString('{"Authorization": "Basic fakeCred123", "x": "keep"}');
  assert.equal(out, '{"Authorization": "Basic [REDACTED]", "x": "keep"}');
  assert.doesNotThrow(() => JSON.parse(out));
});

test("Authorization= with a scheme keeps the scheme and redacts the credential", () => {
  assert.equal(redactString("Authorization=Basic fakeCred123"), "Authorization=Basic [REDACTED]");
  assert.equal(
    redactString("Authorization=Basic fakeCred123 end"),
    "Authorization=Basic [REDACTED] end"
  );
});

test("Authorization= with one token, or a percent-encoded value, is redacted whole", () => {
  assert.equal(redactString("Authorization=fakeTokenABC123"), "Authorization=[REDACTED]");
  assert.equal(redactString("Authorization=authsecret1 end"), "Authorization=[REDACTED] end");
  assert.equal(redactString("Authorization=Basic%20fakeCred123"), "Authorization=[REDACTED]");
});

test("quoted Authorization header values keep their closing quote", () => {
  assert.equal(
    redactString('Authorization: "Basic fakeCred123"'),
    'Authorization: "Basic [REDACTED]"'
  );
  assert.equal(
    redactString("Authorization: 'Basic fakeCred123'"),
    "Authorization: 'Basic [REDACTED]'"
  );
});

test("Authorization text that is not a header value is not redacted", () => {
  assert.equal(redactString('"AuthorizationMode": "Basic"'), '"AuthorizationMode": "Basic"');
  assert.equal(redactString('"Authorization": ""'), '"Authorization": ""');
  assert.equal(redactString("Authorization:"), "Authorization:");
  assert.equal(
    redactString("ReAuthorization: Basic fakeCred123"),
    "ReAuthorization: Basic fakeCred123"
  );
  assert.equal(
    redactString("The Authorization header is described in the docs"),
    "The Authorization header is described in the docs"
  );
});

test("two JSON keys on one line are both redacted and the JSON still parses", () => {
  const input = '{"a":{"Authorization":"Basic x"},"b":{"Authorization":"Basic SECRET2"}}';
  const out = redactString(input);
  assert.equal(
    out,
    '{"a":{"Authorization":"Basic [REDACTED]"},"b":{"Authorization":"Basic [REDACTED]"}}'
  );
  assert.equal(JSON.parse(out).b.Authorization, "Basic [REDACTED]");
});

test("two JSON keys with different schemes on one line are both redacted", () => {
  assert.equal(
    redactString('"Authorization":"Basic S1","Authorization":"Digest S2"'),
    '"Authorization":"Basic [REDACTED]","Authorization":"Digest [REDACTED]"'
  );
});

test("two header lines are both redacted and the line breaks are kept", () => {
  assert.equal(
    redactString("Authorization: Basic S1\nAuthorization: Digest S2"),
    "Authorization: Basic [REDACTED]\nAuthorization: Digest [REDACTED]"
  );
});

test("a header in a curl command keeps the rest of the command after its closing quote", () => {
  assert.equal(
    redactString('curl -H "Authorization: Basic X" https://example.invalid/'),
    'curl -H "Authorization: Basic [REDACTED]" https://example.invalid/'
  );
  assert.equal(
    redactString("curl -H 'Authorization: Basic X' https://example.invalid/"),
    "curl -H 'Authorization: Basic [REDACTED]' https://example.invalid/"
  );
});

test("an escaped JSON key inside a JSON string is redacted and the outer JSON stays valid", () => {
  assert.equal(
    redactString('\\"Authorization\\": \\"Basic X\\"'),
    '\\"Authorization\\": \\"Basic [REDACTED]\\"'
  );
  const outer = JSON.stringify({ log: '"Authorization": "Basic X"' });
  const out = redactString(outer);
  assert.equal(JSON.parse(out).log, '"Authorization": "Basic [REDACTED]"');
});

test("an escaped JSON key redacts a credential that contains the letters r and R", () => {
  const cred = "fakeSecretCredRr==";
  assert.equal(
    redactString('\\"Authorization\\": \\"Basic ' + cred + '\\"'),
    '\\"Authorization\\": \\"Basic [REDACTED]\\"'
  );
  const outer = JSON.stringify({ log: '"Authorization": "Basic ' + cred + '"' });
  const out = redactString(outer);
  assert.ok(!out.includes(cred), out);
  assert.equal(JSON.parse(out).log, '"Authorization": "Basic [REDACTED]"');
});

test("Authorization with a space before the colon, a tab after the scheme, or lowercase scheme", () => {
  assert.equal(redactString("Authorization : Basic X"), "Authorization : Basic [REDACTED]");
  assert.equal(redactString("Authorization: Basic\tX"), "Authorization: Basic\t[REDACTED]");
  assert.equal(redactString("Authorization: basic X"), "Authorization: basic [REDACTED]");
});

test("an uppercase JSON key, a spaced = and a quoted = value are redacted", () => {
  assert.equal(
    redactString('{"AUTHORIZATION": "Basic X"}'),
    '{"AUTHORIZATION": "Basic [REDACTED]"}'
  );
  assert.equal(redactString("Authorization = Basic X"), "Authorization = Basic [REDACTED]");
  assert.equal(redactString('Authorization="Basic X"'), 'Authorization="Basic [REDACTED]"');
});

test("CRLF line ends and a folded header keep the next line", () => {
  assert.equal(
    redactString("Authorization: Basic X\r\nnext line"),
    "Authorization: Basic [REDACTED]\r\nnext line"
  );
  assert.equal(redactString("Authorization:\n Basic X"), "Authorization:\n Basic [REDACTED]");
});

test("an unterminated quote redacts to the end of the line", () => {
  assert.equal(redactString('Authorization: "Basic X'), 'Authorization: "Basic [REDACTED]');
});

test("Bearer values in JSON and in the = form are left to the Bearer rule", () => {
  assert.equal(redactString('"Authorization": "Bearer x"'), '"Authorization": "Bearer [REDACTED]"');
  assert.equal(redactString("Authorization=Bearer x"), "Authorization=Bearer [REDACTED]");
});

test("the = form keeps Basic and redacts the credential", () => {
  assert.equal(redactString("Authorization=Basic S1"), "Authorization=Basic [REDACTED]");
});

test("the = form keeps Digest and redacts the rest of the line", () => {
  assert.equal(
    redactString('Authorization=Digest username="fakeuser", response="fakeresp"'),
    "Authorization=Digest [REDACTED]"
  );
  assert.equal(
    redactString('Authorization=Digest u="x"\nnext line'),
    "Authorization=Digest [REDACTED]\nnext line"
  );
});

test("the = form keeps Negotiate and redacts the credential", () => {
  assert.equal(redactString("Authorization=Negotiate S1"), "Authorization=Negotiate [REDACTED]");
});

test("the = form keeps NTLM and redacts the credential", () => {
  assert.equal(redactString("Authorization=NTLM S1"), "Authorization=NTLM [REDACTED]");
});

test("the = form keeps Token and redacts the credential", () => {
  assert.equal(redactString("Authorization=Token S1"), "Authorization=Token [REDACTED]");
});

test("the = form keeps AWS4-HMAC-SHA256 and redacts the credential", () => {
  assert.equal(
    redactString("Authorization=AWS4-HMAC-SHA256 S1"),
    "Authorization=AWS4-HMAC-SHA256 [REDACTED]"
  );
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
