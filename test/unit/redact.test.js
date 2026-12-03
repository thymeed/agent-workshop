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
    'Authorization: Digest username="fakeuser", realm="fakerealm", nonce="tnRr9Rm9vYmFyMTI=", response="tRnrQ2FyZ0hpPQ=="';
  const out = redactString(line + "\nnext line");
  for (const secret of ["fakeuser", "fakerealm", "tnRr9Rm9vYmFyMTI=", "tRnrQ2FyZ0hpPQ=="]) {
    assert.ok(!out.includes(secret), secret + " must not appear: " + out);
  }
  assert.equal(out, "Authorization: Digest [REDACTED]\nnext line");
});

test("Authorization: other schemes keep the scheme word and drop the rest", () => {
  assert.equal(
    redactString("Authorization: Negotiate YIIBrRnt9Zm9vYmFyPT0rRA=="),
    "Authorization: Negotiate [REDACTED]"
  );
  assert.equal(
    redactString("Authorization: AWS4-HMAC-SHA256 Credential=FAKEKEY/2026, Signature=ff00ff"),
    "Authorization: AWS4-HMAC-SHA256 [REDACTED]"
  );
});

test("Authorization with a single token and no scheme is redacted whole", () => {
  assert.equal(redactString("Authorization: rRnt9Zm9vYmFyPT0rRA=="), "Authorization: [REDACTED]");
  assert.equal(redactString("Authorization=rRnt9Zm9vYmFyPT0rRA=="), "Authorization=[REDACTED]");
});

test("Authorization with a quoted value and Bearer keep their behaviour", () => {
  const quoted = redactString('Authorization: "Basic tnRr9Rm9vYmFyMTI="');
  assert.ok(!quoted.includes("tnRr9Rm9vYmFyMTI="), quoted);
  assert.ok(quoted.includes("Basic [REDACTED]"), quoted);
  assert.equal(
    redactString("Authorization: Bearer tRnrQ2FyZ0hpPQ==.abc"),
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
    "Authorization: Basic tnRr9Rm9vYmFyMTI=\nThe next line mentions Basic and Digest"
  );
  assert.ok(out.endsWith("\nThe next line mentions Basic and Digest"), out);
});

test("JSON key Authorization with Basic keeps the scheme and the closing quote", () => {
  assert.equal(
    redactString('"Authorization": "Basic tnRr9Rm9vYmFyMTI="'),
    '"Authorization": "Basic [REDACTED]"'
  );
  assert.equal(
    redactString("'Authorization': 'Basic tnRr9Rm9vYmFyMTI='"),
    "'Authorization': 'Basic [REDACTED]'"
  );
});

test("JSON key Authorization with another scheme or a single token is redacted", () => {
  assert.equal(
    redactString('"Authorization": "Negotiate YIIBrRnt9Zm9vYmFyPT0rRA=="'),
    '"Authorization": "Negotiate [REDACTED]"'
  );
  assert.equal(
    redactString('"Authorization": "rRnt9Zm9vYmFyPT0rRA=="'),
    '"Authorization": "[REDACTED]"'
  );
  assert.equal(
    redactString('"Authorization" : "rRnt9Zm9vYmFyPT0rRA=="'),
    '"Authorization" : "[REDACTED]"'
  );
});

test("a JSON object keeps the keys after an Authorization value intact", () => {
  const out = redactString('{"Authorization": "Basic tnRr9Rm9vYmFyMTI=", "x": "keep"}');
  assert.equal(out, '{"Authorization": "Basic [REDACTED]", "x": "keep"}');
  assert.doesNotThrow(() => JSON.parse(out));
});

test("Authorization= with a scheme keeps the scheme and redacts the credential", () => {
  assert.equal(
    redactString("Authorization=Basic tnRr9Rm9vYmFyMTI="),
    "Authorization=Basic [REDACTED]"
  );
  assert.equal(
    redactString("Authorization=Basic tnRr9Rm9vYmFyMTI= end"),
    "Authorization=Basic [REDACTED] end"
  );
});

test("Authorization= with one token, or a percent-encoded value, is redacted whole", () => {
  assert.equal(redactString("Authorization=rRnt9Zm9vYmFyPT0rRA=="), "Authorization=[REDACTED]");
  assert.equal(redactString("Authorization=authsecret1 end"), "Authorization=[REDACTED] end");
  assert.equal(redactString("Authorization=Basic%20tnRr9Rm9vYmFyMTI="), "Authorization=[REDACTED]");
});

test("quoted Authorization header values keep their closing quote", () => {
  assert.equal(
    redactString('Authorization: "Basic tnRr9Rm9vYmFyMTI="'),
    'Authorization: "Basic [REDACTED]"'
  );
  assert.equal(
    redactString("Authorization: 'Basic tnRr9Rm9vYmFyMTI='"),
    "Authorization: 'Basic [REDACTED]'"
  );
});

test("Authorization text that is not a header value is not redacted", () => {
  assert.equal(redactString('"AuthorizationMode": "Basic"'), '"AuthorizationMode": "Basic"');
  assert.equal(redactString('"Authorization": ""'), '"Authorization": ""');
  assert.equal(redactString("Authorization:"), "Authorization:");
  assert.equal(
    redactString("ReAuthorization: Basic tnRr9Rm9vYmFyMTI="),
    "ReAuthorization: Basic tnRr9Rm9vYmFyMTI="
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
  const cred = "rRnt9Zm9vYmFyPT0rRA==";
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
    redactString('Authorization=Digest username="fakeuser", response="tRnrQ2FyZ0hpPQ=="'),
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

/* Several Authorization values on one line. Fixtures hold r, R, n, t, = and digits on purpose. */
const BS = String.fromCharCode(92);
const EQ = BS + '"';
const CRED1 = "rRnt9Zm9vYmFyPT0rRA==";
const CRED2 = "tnRr9Rm9vYmFyMTI=";
const CRED3 = "tRnrQ2FyZ0hpPQ==";
const CRED4 = "AuthorizationRtn4r2xY9=";
const CRED5 = "tRn4r2xY9=";

test("two curl -H Authorization headers in double quotes are both redacted", () => {
  const input =
    'curl -H "Authorization: Basic ' +
    CRED1 +
    '" -H "Authorization: Basic ' +
    CRED2 +
    '" https://x';
  assert.equal(
    redactString(input),
    'curl -H "Authorization: Basic [REDACTED]" -H "Authorization: Basic [REDACTED]" https://x'
  );
});

test("two curl -H Authorization headers in single quotes are both redacted", () => {
  const input =
    "curl -H 'Authorization: Basic " +
    CRED1 +
    "' -H 'Authorization: Basic " +
    CRED2 +
    "' https://x";
  assert.equal(
    redactString(input),
    "curl -H 'Authorization: Basic [REDACTED]' -H 'Authorization: Basic [REDACTED]' https://x"
  );
});

test("a quoted value followed by a second Authorization on the same line redacts both", () => {
  const input = 'Authorization: "Basic ' + CRED1 + '" Authorization: Basic ' + CRED2;
  assert.equal(
    redactString(input),
    'Authorization: "Basic [REDACTED]" Authorization: Basic [REDACTED]'
  );
});

test("an escaped uppercase JSON key is redacted and the escapes are kept", () => {
  const input = EQ + "AUTHORIZATION" + EQ + ": " + EQ + "Basic " + CRED1 + EQ;
  assert.equal(
    redactString(input),
    EQ + "AUTHORIZATION" + EQ + ": " + EQ + "Basic [REDACTED]" + EQ
  );
});

test("two escaped Authorization keys on one line are both redacted", () => {
  const input =
    '{"log":"' +
    EQ +
    "Authorization" +
    EQ +
    ": " +
    EQ +
    "Basic " +
    CRED1 +
    EQ +
    ", " +
    EQ +
    "authorization" +
    EQ +
    ": " +
    EQ +
    "Basic " +
    CRED2 +
    EQ +
    '"}';
  assert.equal(
    redactString(input),
    '{"log":"' +
      EQ +
      "Authorization" +
      EQ +
      ": " +
      EQ +
      "Basic [REDACTED]" +
      EQ +
      ", " +
      EQ +
      "authorization" +
      EQ +
      ": " +
      EQ +
      "Basic [REDACTED]" +
      EQ +
      '"}'
  );
});

test("an escaped key with a space before the colon is redacted", () => {
  const input = EQ + "Authorization" + EQ + " : " + EQ + "Basic " + CRED1 + EQ;
  assert.equal(
    redactString(input),
    EQ + "Authorization" + EQ + " : " + EQ + "Basic [REDACTED]" + EQ
  );
});

test("the = form with Digest redacts the rest of the line, tab separator, bare uppercase key", () => {
  assert.equal(redactString("AUTHORIZATION=Digest"), "AUTHORIZATION=[REDACTED]");
  const input = 'Authorization=Digest	username="trent", response="' + CRED1 + '"';
  assert.equal(redactString(input), "Authorization=Digest	[REDACTED]");
  const two = 'Authorization=Digest username="trent", response="' + CRED2 + '", qop=auth';
  assert.equal(redactString(two), "Authorization=Digest [REDACTED]");
});

test("the = form with an uppercase key keeps the Basic scheme word", () => {
  assert.equal(
    redactString("AUTHORIZATION=Basic " + CRED1 + " tail"),
    "AUTHORIZATION=Basic [REDACTED] tail"
  );
  assert.equal(redactString("AUTHORIZATION=Basic"), "AUTHORIZATION=[REDACTED]");
});

test("the = form with a single-quoted value keeps the quote and the scheme word", () => {
  assert.equal(
    redactString("Authorization='Basic " + CRED1 + "' tail"),
    "Authorization='Basic [REDACTED]' tail"
  );
});

test("an unquoted value runs to the line end, so a second Authorization on it is redacted once", () => {
  const input = "Authorization: Basic " + CRED1 + " Authorization: Basic " + CRED2;
  assert.equal(redactString(input), "Authorization: Basic [REDACTED]");
});

test("a single-quoted value inside a double-quoted header keeps both quotes, and the next header is redacted", () => {
  const input =
    "curl -H \"Authorization: 'Basic " + CRED1 + '\'" -H "Authorization: Basic ' + CRED2 + '" x';
  assert.equal(
    redactString(input),
    'curl -H "Authorization: \'Basic [REDACTED]\'" -H "Authorization: Basic [REDACTED]" x'
  );
});

test("a header that starts right at the closing quote, with no space, is redacted", () => {
  const input = '"Authorization: Basic ' + CRED1 + '"Authorization: Basic ' + CRED2 + '" tail';
  assert.equal(
    redactString(input),
    '"Authorization: Basic [REDACTED]"Authorization: Basic [REDACTED]" tail'
  );
});

test("the = form with an uppercase key and a Digest list goes through the case-insensitive Digest rule", () => {
  assert.equal(
    redactString('AUTHORIZATION=Digest username="trent", response="' + CRED1 + '"'),
    "AUTHORIZATION=Digest [REDACTED]"
  );
});

test("fixtures hold r, R, n, t, = and a digit, each checked on its own", () => {
  const named = { CRED1, CRED2, CRED3, CRED4, CRED5 };
  for (const name of Object.keys(named)) {
    const v = named[name];
    assert.ok(v.includes("r"), name + " lacks r");
    assert.ok(v.includes("R"), name + " lacks R");
    assert.ok(v.includes("n"), name + " lacks n");
    assert.ok(v.includes("t"), name + " lacks t");
    assert.ok(v.includes("="), name + " lacks =");
    assert.ok(/[0-9]/.test(v), name + " lacks a digit");
  }
});

test("a header with no scheme word does not hide a later Authorization on the same line", () => {
  assert.equal(
    redactString("Authorization: " + CRED1 + " Authorization: Basic " + CRED2),
    "Authorization: [REDACTED] Authorization: Basic [REDACTED]"
  );
  assert.equal(
    redactString("Authorization: " + CRED1 + ", Authorization: " + CRED2),
    "Authorization: [REDACTED], Authorization: [REDACTED]"
  );
  assert.equal(
    redactString("Authorization: " + CRED1 + ";Authorization: " + CRED2),
    "Authorization: [REDACTED];Authorization: [REDACTED]"
  );
  assert.equal(
    redactString("Authorization: " + CRED1 + " Authorization: " + CRED2),
    "Authorization: [REDACTED] Authorization: [REDACTED]"
  );
});

test("an empty Authorization value before a second label redacts the second one", () => {
  assert.equal(
    redactString("Authorization:\nAuthorization: Basic " + CRED3),
    "Authorization:\nAuthorization: Basic [REDACTED]"
  );
  assert.equal(
    redactString("Authorization:\r\nAuthorization: Basic " + CRED3),
    "Authorization:\r\nAuthorization: Basic [REDACTED]"
  );
  assert.equal(
    redactString("Authorization:  Authorization: Basic " + CRED3),
    "Authorization:  Authorization: Basic [REDACTED]"
  );
  assert.equal(
    redactString("Authorization: Authorization=Basic " + CRED3),
    "Authorization: Authorization=Basic [REDACTED]"
  );
  assert.equal(
    redactString("Authorization:\nAuthorization=Basic " + CRED3),
    "Authorization:\nAuthorization=Basic [REDACTED]"
  );
  assert.equal(
    redactString("Authorization:  Authorization : Basic " + CRED3),
    "Authorization:  Authorization : Basic [REDACTED]"
  );
});

test("a folded header whose value starts with Basic keeps the scheme and redacts the credential", () => {
  assert.equal(
    redactString("Authorization:\n Basic " + CRED3),
    "Authorization:\n Basic [REDACTED]"
  );
  assert.equal(
    redactString("Authorization:\r\n Basic " + CRED3),
    "Authorization:\r\n Basic [REDACTED]"
  );
});

test("a value that starts with a word beginning with Authorization is still redacted", () => {
  assert.equal(redactString("Authorization: " + CRED4), "Authorization: [REDACTED]");
});

test("a no-scheme value ends at its quote, so a later header after that quote is redacted", () => {
  assert.equal(
    redactString('Authorization: rRnt9Zm9vYmFyPT0rRA=="Authorization: Basic ' + CRED2 + '" tail'),
    'Authorization: [REDACTED]"Authorization: Basic [REDACTED]" tail'
  );
});

test("a no-scheme quoted curl header keeps its closing quote and the next header", () => {
  assert.equal(
    redactString('curl -H "Authorization: tnRr9Rm9vYmFyMTI=" -H "Accept: json" x'),
    'curl -H "Authorization: [REDACTED]" -H "Accept: json" x'
  );
});

test("a Bearer header keeps the text after the token", () => {
  assert.equal(
    redactString("Authorization: Bearer tRnrQ2FyZ0hpPQ== tail"),
    "Authorization: Bearer [REDACTED] tail"
  );
});

test("a first word that is not an auth scheme is a bare token and the text after it is kept", () => {
  assert.equal(
    redactString("Authorization: " + CRED5 + " (expired)"),
    "Authorization: [REDACTED] (expired)"
  );
  assert.equal(redactString("Authorization: see the docs"), "Authorization: [REDACTED] the docs");
  assert.equal(
    redactString("Authorization: Custom the docs"),
    "Authorization: [REDACTED] the docs"
  );
  assert.equal(
    redactString("Authorization: Basicx the docs"),
    "Authorization: [REDACTED] the docs"
  );
  assert.equal(
    redactString('"Authorization": "see the docs"'),
    '"Authorization": "[REDACTED] the docs"'
  );
});

test("an HTTPie Authorization argument with no space after the colon is redacted and Accept is kept", () => {
  assert.equal(
    redactString("http GET example.test Authorization:" + CRED5 + " Accept:json"),
    "http GET example.test Authorization:[REDACTED] Accept:json"
  );
});

test("a lowercase or mixed-case scheme word is kept and the credential redacted, in the header and JSON forms", () => {
  assert.equal(redactString("authorization: basic " + CRED1), "authorization: basic [REDACTED]");
  assert.equal(redactString("Authorization: digest " + CRED2), "Authorization: digest [REDACTED]");
  assert.equal(
    redactString('"authorization": "basic ' + CRED1 + '"'),
    '"authorization": "basic [REDACTED]"'
  );
  assert.equal(
    redactString('"Authorization": "digest ' + CRED2 + '"'),
    '"Authorization": "digest [REDACTED]"'
  );
  assert.equal(redactString("authorization: bearer " + CRED3), "authorization: bearer [REDACTED]");
});

const AUTH_SCHEME_TABLE = [
  "Basic",
  "Bearer",
  "Digest",
  "Negotiate",
  "NTLM",
  "Token",
  "AWS4-HMAC-SHA256",
  "HOBA",
  "Mutual",
  "SCRAM-SHA-1",
  "SCRAM-SHA-256",
  "DPoP",
  "OAuth",
  "Bot",
  "SSWS",
  "SharedKey",
  "ApiKey",
  "Hawk",
  "Signature"
];

test("every auth scheme word on the list keeps its word in the header, JSON and = forms", () => {
  for (const word of AUTH_SCHEME_TABLE) {
    for (const w of [word, word.toLowerCase()]) {
      assert.equal(
        redactString("Authorization: " + w + " " + CRED1),
        "Authorization: " + w + " [REDACTED]",
        "header " + w
      );
      assert.equal(
        redactString('"Authorization": "' + w + " " + CRED1 + '"'),
        '"Authorization": "' + w + ' [REDACTED]"',
        "JSON " + w
      );
      assert.equal(
        redactString("Authorization=" + w + " " + CRED1),
        "Authorization=" + w + " [REDACTED]",
        "= form " + w
      );
    }
  }
});

test("a label used as an empty value keeps only the scheme and the credential is redacted", () => {
  assert.equal(
    redactString('curl -H "Authorization: Authorization: Basic ' + CRED2 + '" -H "Accept: json"'),
    'curl -H "Authorization: Authorization: Basic [REDACTED]'
  );
  assert.equal(
    redactString('Authorization: "Authorization: Basic ' + CRED3 + '" tail'),
    'Authorization: "Authorization: Basic [REDACTED]'
  );
});

test("a skipped empty value does not change the next header on a later line", () => {
  assert.equal(
    redactString(
      'curl -H "Authorization: Authorization=x" u\nAuthorization: Digest username="u", response="' +
        CRED5 +
        '"'
    ),
    'curl -H "Authorization: Authorization=[REDACTED]" u\nAuthorization: Digest [REDACTED]'
  );
  assert.equal(
    redactString('{"h": "Authorization: Authorization=x"}\nAuthorization: Basic ab"' + CRED5 + '"'),
    '{"h": "Authorization: Authorization=[REDACTED]"}\nAuthorization: Basic [REDACTED]'
  );
});

test("a skipped empty value before a quoted header is redacted and the header after it is swallowed", () => {
  assert.equal(
    redactString(
      '"Authorization: Authorization: Basic ' +
        CRED1 +
        '" Authorization: Digest a="b", response="' +
        CRED5 +
        '"'
    ),
    '"Authorization: Authorization: Basic [REDACTED]'
  );
});

test("the label check ignores case, so a second label in any case is redacted", () => {
  assert.equal(
    redactString("Authorization:\nauthorization: Basic " + CRED3),
    "Authorization:\nauthorization: Basic [REDACTED]"
  );
  assert.equal(
    redactString("Authorization:  AUTHORIZATION: Basic " + CRED3),
    "Authorization:  AUTHORIZATION: Basic [REDACTED]"
  );
});

test("a single quote ends a no-scheme value, so a later header after it is redacted", () => {
  assert.equal(
    redactString("Authorization: " + CRED5 + "'Authorization: Basic " + CRED3 + "'"),
    "Authorization: [REDACTED]'Authorization: Basic [REDACTED]'"
  );
});

/* Key-based redaction: HAR name/value, curl -u / --user, and secret-looking key names. */
const RED = "[REDACTED]";

test("a HAR name/value pair for a secret header or field redacts the value", () => {
  assert.equal(
    redactString('{"name": "Authorization", "value": "Basic ' + CRED1 + '"}'),
    '{"name": "Authorization", "value": "Basic [REDACTED]"}'
  );
  assert.equal(
    redactString('{"name": "Proxy-Authorization", "value": "' + CRED2 + '"}'),
    '{"name": "Proxy-Authorization", "value": "[REDACTED]"}'
  );
  for (const name of ["Cookie", "Set-Cookie", "X-Api-Key", "x-token", "token", "password", "key"]) {
    assert.equal(
      redactString('{"name": "' + name + '", "value": "sid=' + CRED3 + '; Path=/"}'),
      '{"name": "' + name + '", "value": "[REDACTED]"}',
      name
    );
  }
  assert.equal(
    redactString('{"name":"cookie","value":"' + CRED1 + '","path":"/"}'),
    '{"name":"cookie","value":"[REDACTED]","path":"/"}'
  );
});

test("a HAR pair in single quotes, pretty-printed, or with the value first is redacted", () => {
  assert.equal(
    redactString("{'name': 'Cookie', 'value': '" + CRED1 + "'}"),
    "{'name': 'Cookie', 'value': '[REDACTED]'}"
  );
  assert.equal(
    redactString('{\n  "name": "Cookie",\n  "value": "' + CRED2 + '"\n}'),
    '{\n  "name": "Cookie",\n  "value": "[REDACTED]"\n}'
  );
  assert.equal(
    redactString('{"value": "' + CRED3 + '", "name": "X-Api-Key"}'),
    '{"value": "[REDACTED]", "name": "X-Api-Key"}'
  );
  assert.equal(
    redactString('{"value": "Basic ' + CRED1 + '", "name": "Authorization"}'),
    '{"value": "Basic [REDACTED]", "name": "Authorization"}'
  );
});

test("a HAR value that holds an escaped quote is redacted to its real end", () => {
  const value = "ab" + BS + '"' + CRED1;
  assert.equal(
    redactString('{"name": "Cookie", "value": "' + value + '", "path": "/"}'),
    '{"name": "Cookie", "value": "[REDACTED]", "path": "/"}'
  );
  assert.equal(
    redactString('{"value": "' + value + '", "name": "Cookie"}'),
    '{"value": "[REDACTED]", "name": "Cookie"}'
  );
});

test("an escaped HAR pair inside a JSON string is redacted and the escapes are kept", () => {
  const q = BS + '"';
  const pair = (name, value) =>
    "{" +
    q +
    "name" +
    q +
    ": " +
    q +
    name +
    q +
    ", " +
    q +
    "value" +
    q +
    ": " +
    q +
    value +
    q +
    "}";
  assert.equal(redactString(pair("Cookie", CRED1)), pair("Cookie", RED));
  assert.equal(
    redactString(pair("Authorization", "Basic " + CRED2)),
    pair("Authorization", "Basic " + RED)
  );
});

test("an Authorization-like HAR or JSON value with no scheme word is redacted whole", () => {
  assert.equal(
    redactString('{"name": "Authorization", "value": "see ' + CRED1 + ' the docs"}'),
    '{"name": "Authorization", "value": "[REDACTED]"}'
  );
  assert.equal(
    redactString('{"Proxy-Authorization": "a' + BS + '"' + CRED2 + '"}'),
    '{"Proxy-Authorization": "[REDACTED]"}'
  );
  assert.equal(
    redactString('{"Proxy-Authorization": "Digest a=' + BS + '"' + CRED3 + BS + '", b=c"}'),
    '{"Proxy-Authorization": "Digest [REDACTED]"}'
  );
});

test("a value that starts with a scheme word is redacted whole under a key that is not Authorization", () => {
  assert.equal(
    redactString('{"name": "Cookie", "value": "Basic ' + CRED1 + '"}'),
    '{"name": "Cookie", "value": "[REDACTED]"}'
  );
  assert.equal(redactString('{"x-token": "Bearer ' + CRED2 + '"}'), '{"x-token": "[REDACTED]"}');
});

test("a HAR pair for a header that is not secret is left alone", () => {
  for (const s of [
    '{"name": "Accept", "value": "application/json"}',
    '{"name": "x-request-id", "value": "' + CRED1 + '"}',
    '{"value": "' + CRED1 + '", "name": "Host"}',
    '{"name": "Cookie"}',
    '{"value": "' + CRED2 + '\n, "name": "Cookie"}',
    '{"name": "cookie-banner", "value": "shown"}'
  ]) {
    assert.equal(redactString(s), s);
  }
});

test("a form-encoded name and value pair for a secret field is redacted", () => {
  assert.equal(
    redactString("name=cookie&value=" + CRED1 + "&path=/"),
    "name=cookie&value=[REDACTED]&path=/"
  );
  assert.equal(redactString("name=Accept&value=text"), "name=Accept&value=text");
});

test("curl -u and --user redact the argument and keep the rest of the command", () => {
  const cases = [
    ["curl -u user:" + CRED1 + " https://x.test", "curl -u [REDACTED] https://x.test"],
    ["curl --user user:" + CRED2 + " https://x.test", "curl --user [REDACTED] https://x.test"],
    ["curl --user=user:" + CRED3 + " https://x.test", "curl --user=[REDACTED] https://x.test"],
    ["curl -sSu user:" + CRED1 + " https://x.test", "curl -sSu [REDACTED] https://x.test"],
    ["curl -uuser:" + CRED2 + " https://x.test", "curl -u[REDACTED] https://x.test"],
    ["curl -U proxy:" + CRED3 + " https://x.test", "curl -U [REDACTED] https://x.test"],
    [
      "curl --proxy-user proxy:" + CRED1 + " https://x.test",
      "curl --proxy-user [REDACTED] https://x.test"
    ],
    ["curl https://x.test -u user:" + CRED2, "curl https://x.test -u [REDACTED]"],
    ["curl -u user https://x.test", "curl -u [REDACTED] https://x.test"],
    ["/usr/bin/curl.exe -u user:" + CRED1 + " x", "/usr/bin/curl.exe -u [REDACTED] x"],
    ["CURL.EXE -u user:" + CRED2 + " x", "CURL.EXE -u [REDACTED] x"]
  ];
  for (const [input, want] of cases) assert.equal(redactString(input), want, input);
});

test("curl -u with a quoted argument redacts it to the closing quote and keeps the quotes", () => {
  assert.equal(
    redactString('curl -u "user:pa ss ' + CRED1 + '" https://x.test'),
    'curl -u "[REDACTED]" https://x.test'
  );
  assert.equal(
    redactString("curl -u 'user:pa ss " + CRED2 + "' https://x.test"),
    "curl -u '[REDACTED]' https://x.test"
  );
  assert.equal(
    redactString('curl -u "user:' + CRED3 + "\nnext line"),
    'curl -u "[REDACTED]\nnext line'
  );
  assert.equal(redactString('curl -u "a -u b" x'), 'curl -u "[REDACTED]" x');
  assert.equal(
    redactString('curl -u "user:' + CRED1 + " " + BS + '\nmore" x'),
    'curl -u "[REDACTED]" x'
  );
});

test("curl -u inside a JSON string keeps the string valid", () => {
  assert.equal(
    redactString('{"cmd": "curl -u user:' + CRED1 + '"}'),
    '{"cmd": "curl -u [REDACTED]"}'
  );
  const q = BS + '"';
  assert.equal(
    redactString('{"cmd": "curl -u ' + q + "user:" + CRED2 + q + ' https://x.test"}'),
    '{"cmd": "curl -u ' + q + RED + q + ' https://x.test"}'
  );
});

test("curl -u on a continued line is redacted, on a new command line it is not", () => {
  assert.equal(
    redactString("curl https://x.test " + BS + "\n  -u user:" + CRED1),
    "curl https://x.test " + BS + "\n  -u [REDACTED]"
  );
  assert.equal(
    redactString("curl https://x.test " + BS + "\r\n  -u user:" + CRED1),
    "curl https://x.test " + BS + "\r\n  -u [REDACTED]"
  );
  const apart = "curl https://x.test\nsudo -u root ls\n-u user:" + CRED1;
  assert.equal(redactString(apart), apart);
});

test("curl -u at the start of a continued line, after a tab or a JSON escape, is redacted", () => {
  assert.equal(
    redactString("curl a " + BS + "\nb " + BS + "\n-u user:" + CRED1),
    "curl a " + BS + "\nb " + BS + "\n-u [REDACTED]"
  );
  assert.equal(
    redactString("curl a " + BS + "\r\nb " + BS + "\r\n-u user:" + CRED2),
    "curl a " + BS + "\r\nb " + BS + "\r\n-u [REDACTED]"
  );
  assert.equal(
    redactString('{"c":"curl https://h' + BS + "n-u a:" + CRED3 + '"}'),
    '{"c":"curl https://h' + BS + 'n-u [REDACTED]"}'
  );
  assert.equal(
    redactString('{"c":"curl https://h' + BS + "t-u a:" + CRED1 + '"}'),
    '{"c":"curl https://h' + BS + 't-u [REDACTED]"}'
  );
  assert.equal(
    redactString("curl\t-u a:" + CRED2 + "\thttps://h"),
    "curl\t-u [REDACTED]\thttps://h"
  );
  assert.equal(redactString("curl https://h\t-u a:" + CRED3), "curl https://h\t-u [REDACTED]");
});

test("curl -u after a line break that does not continue the command, or glued to other text, is not redacted", () => {
  for (const s of [
    "curl https://h\n-u user:" + CRED1,
    "curl https://h\r\n-u user:" + CRED1,
    "curl https://h " + BS + "\n\n-u user:" + CRED2,
    "curl a\nb\n-u user:" + CRED3,
    "curl https://h " + BS + "-u user:" + CRED1,
    "curl https://h" + BS + "x-u user:" + CRED2,
    "curl https://hb-u user:" + CRED3
  ]) {
    assert.equal(redactString(s), s, JSON.stringify(s));
  }
});

test("curl -u or --user with a line continuation before the argument redacts the argument", () => {
  const cases = [
    ["-u " + BS + "\n  user:", "-u " + BS + "\n  "],
    ["-u " + BS + "\nuser:", "-u " + BS + "\n"],
    ["-u " + BS + "\r\n  user:", "-u " + BS + "\r\n  "],
    ["-u " + BS + "\r\nuser:", "-u " + BS + "\r\n"],
    ["--user " + BS + "\n  user:", "--user " + BS + "\n  "],
    ["--user  " + BS + "\r\n\tuser:", "--user  " + BS + "\r\n\t"],
    ["--proxy-user " + BS + "\nuser:", "--proxy-user " + BS + "\n"],
    ["-u " + BS + "\n  " + BS + "\n    user:", "-u " + BS + "\n  " + BS + "\n    "],
    ["-sSu " + BS + "\n  user:", "-sSu " + BS + "\n  "],
    ["-u" + BS + "\n  user:", "-u" + BS + "\n  "]
  ];
  for (const [head, keep] of cases) {
    const cred = "x" + CRED1;
    assert.equal(
      redactString("curl " + head + cred + " https://h"),
      "curl " + keep + RED + " https://h",
      JSON.stringify(head)
    );
  }
});

test("curl -u with a line continuation before a quoted argument keeps the quotes", () => {
  assert.equal(
    redactString("curl -u " + BS + '\n  "user:pa ss ' + CRED1 + '" https://h'),
    "curl -u " + BS + '\n  "[REDACTED]" https://h'
  );
  assert.equal(
    redactString("curl --user " + BS + "\r\n  'user:" + CRED2 + "' https://h"),
    "curl --user " + BS + "\r\n  '[REDACTED]' https://h"
  );
});

test("curl -u, --user and --user= with a JSON-escaped line continuation before the argument redact the argument", () => {
  for (const cred of ["user:" + CRED1, "user:" + CRED2, "u" + CRED3]) {
    for (const c of ["r", "R", "n", "t", "="]) assert.ok(cred.includes(c), c + " in " + cred);
    assert.ok(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"].some((d) => cred.includes(d)));
  }
  const esc = BS + BS + BS + "n  ";
  const escCr = BS + BS + BS + "r" + BS + "n" + String.fromCharCode(9);
  const cases = [
    ["-u ", esc, "user:" + CRED1],
    ["--user ", esc, "user:" + CRED2],
    ["--user=", esc, "user:" + CRED3],
    ["--proxy-user ", esc, "user:" + CRED1],
    ["-sSu ", esc, "user:" + CRED2],
    ["-u ", escCr, "user:" + CRED3],
    ["--user ", esc + esc, "user:" + CRED1]
  ];
  for (const [opt, cont, cred] of cases) {
    assert.equal(
      redactString('{"c":"curl ' + opt + cont + cred + ' x"}'),
      '{"c":"curl ' + opt + cont + RED + ' x"}',
      JSON.stringify(opt + cont)
    );
  }
});

test("a JSON-escaped line continuation after the end of a curl command leaves -u alone", () => {
  const esc = BS + BS + BS + "n  ";
  for (const s of [
    "curl x\nls " + esc + "-u user:" + CRED1,
    "curl x\nls " + esc + "--user user:" + CRED2,
    "ls " + esc + "-u user:" + CRED3
  ]) {
    assert.equal(redactString(s), s, JSON.stringify(s));
  }
});

test("curl -u with a quote after two backslashes redacts to the closing escaped quote and keeps the quotes", () => {
  const q = BS + BS + '"';
  assert.equal(
    redactString("curl -u " + q + "user:pa ss " + CRED1 + q + " https://h"),
    "curl -u " + q + RED + q + " https://h"
  );
  const q1 = BS + '"';
  assert.equal(
    redactString("curl -u " + q1 + "user:pa ss " + CRED2 + q1 + " https://h"),
    "curl -u " + q1 + RED + q1 + " https://h"
  );
});

test("curl -u with nothing after it but a line break is not given the next line", () => {
  for (const s of [
    "curl -u \nuser:" + CRED1,
    "curl -u\r\nuser:" + CRED2,
    "curl -u " + BS + "\n\nuser:" + CRED3,
    "curl --user \nuser:" + CRED1,
    "curl -u " + BS + "\n"
  ]) {
    assert.equal(redactString(s), s, JSON.stringify(s));
  }
});

test("a curl short option cluster counts only when every letter before the u takes no argument", () => {
  const cases = [
    ["curl -sSu a:" + CRED1 + " x", "curl -sSu [REDACTED] x"],
    ["curl -Lu a:" + CRED2 + " x", "curl -Lu [REDACTED] x"],
    ["curl -ku a:" + CRED3 + " x", "curl -ku [REDACTED] x"],
    ["curl -ua:" + CRED1 + " x", "curl -u[REDACTED] x"],
    ["curl -#u a:" + CRED2 + " x", "curl -#u [REDACTED] x"],
    ["curl -XPUT -u a:" + CRED1 + " https://x", "curl -XPUT -u [REDACTED] https://x"],
    ["curl -Hx -u a:" + CRED2 + " x", "curl -Hx -u [REDACTED] x"],
    ["curl -ooutput.txt -u a:" + CRED3 + " x", "curl -ooutput.txt -u [REDACTED] x"]
  ];
  for (const [input, want] of cases) assert.equal(redactString(input), want, input);
  for (const s of [
    "curl -XPUT https://x",
    "curl -ooutput.txt https://x",
    "curl -dusername=x https://x",
    "curl -Hx https://x",
    "curl -dusername=" + CRED1 + " https://x"
  ]) {
    assert.equal(redactString(s), s, s);
  }
});

test("every curl flag that takes no argument may precede the u, and no other letter may", () => {
  const noArg = "#0123" + "46aBfgGiIjJklLMnNOpqRsSvVZ";
  assert.equal(noArg.length, 31);
  for (const c of noArg) {
    const s = "curl -" + c + "u a:" + CRED1 + " x";
    assert.equal(redactString(s), "curl -" + c + "u [REDACTED] x", s);
  }
  const all = "curl -" + noArg + "u a:" + CRED2 + " x";
  assert.equal(redactString(all), "curl -" + noArg + "u [REDACTED] x");
  const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ56789";
  for (const c of letters) {
    if (noArg.includes(c) || c === "u" || c === "U") continue;
    const s = "curl -" + c + "u a:" + CRED3 + " x";
    assert.equal(redactString(s), s, s);
  }
  assert.equal(redactString("curl -sXu a:b"), "curl -sXu a:b");
});

test("a form pair under a secret name stops at a fragment mark", () => {
  assert.equal(
    redactString("name=token&value=" + CRED3 + "#frag"),
    "name=token&value=[REDACTED]#frag"
  );
});

test("two curl commands each redact their own -u", () => {
  assert.equal(
    redactString("curl -u a:" + CRED1 + " x; curl --user b:" + CRED2 + " y"),
    "curl -u [REDACTED] x; curl --user [REDACTED] y"
  );
  assert.equal(
    redactString("curl -u a:" + CRED1 + " -u b:" + CRED2 + " x"),
    "curl -u [REDACTED] -u [REDACTED] x"
  );
});

test("-u without curl, and other curl options that start with -u or --user, are not redacted", () => {
  for (const s of [
    "sudo -u root ls",
    "git push -u origin main",
    "curl --user-agent fake/1.0 https://x.test",
    "curl -s -L https://x.test",
    "curl https://x.test --url-query a=b",
    "mycurl -u root",
    "curlie -u root",
    "curl",
    "curl -u"
  ]) {
    assert.equal(redactString(s), s);
  }
  assert.equal(
    redactString("the curl tool takes -u for credentials"),
    "the curl tool takes -u [REDACTED] credentials"
  );
});

test("a secret-looking header name that the old list missed is redacted", () => {
  const cases = [
    ["x-token: " + CRED1, "x-token: [REDACTED]"],
    ["X-Secret-Key: " + CRED2, "X-Secret-Key: [REDACTED]"],
    ["X-CSRF-Token: " + CRED3, "X-CSRF-Token: [REDACTED]"],
    ["PRIVATE-TOKEN: " + CRED1, "PRIVATE-TOKEN: [REDACTED]"],
    ["x-amz-security-token: " + CRED2, "x-amz-security-token: [REDACTED]"],
    ["x-token=" + CRED3 + "&page=2", "x-token=[REDACTED]&page=2"],
    ["sessionid=" + CRED1 + "&page=2", "sessionid=[REDACTED]&page=2"],
    ["JSESSIONID: " + CRED2, "JSESSIONID: [REDACTED]"],
    ['x-token: "' + CRED3 + ' more" tail', 'x-token: "[REDACTED]" tail'],
    ["x-token: " + CRED1 + " tail", "x-token: [REDACTED] tail"],
    ["x-token: " + CRED2 + ";rest", "x-token: [REDACTED];rest"],
    ["x-token: " + CRED3 + ",rest", "x-token: [REDACTED],rest"],
    ["x-token: " + CRED1 + "\nnext line", "x-token: [REDACTED]\nnext line"],
    [
      '-H "x-token: ' + CRED1 + '" -H "x-secret: ' + CRED2 + '"',
      '-H "x-token: [REDACTED]" -H "x-secret: [REDACTED]"'
    ]
  ];
  for (const [input, want] of cases) assert.equal(redactString(input), want, input);
});

const HEADER_NAMES = [
  "Set-Cookie",
  "Cookie",
  "x-token",
  "X-Secret-Key",
  "x-secret",
  "x-access-token",
  "x-api-token",
  "x-api-secret",
  "x-auth-key",
  "X-CSRF-Token",
  "x-xsrf-token",
  "x-session-token",
  "x-vault-token",
  "x-amz-security-token",
  "x-goog-api-key",
  "PRIVATE-TOKEN",
  "session_id",
  "session-id",
  "sessionid",
  "JSESSIONID",
  "PHPSESSID"
];
const JSON_ONLY_NAMES = [
  "x-api-key",
  "x-auth-token",
  "refresh_token",
  "refresh-token",
  "id_token",
  "client_secret",
  "client-secret",
  "pwd",
  "Proxy-Authorization"
];
const HAR_ONLY_NAMES = [
  "Authorization",
  "password",
  "passwd",
  "secret",
  "token",
  "api_key",
  "api-key",
  "apikey",
  "key"
];
const jsonPair = (key, value) => '{"' + key + '": "' + value + '"}';
const harPair = (name, value) => '{"name": "' + name + '", "value": "' + value + '"}';

test("every secret-looking name is redacted in its header, JSON and HAR shapes", () => {
  for (const name of HEADER_NAMES) {
    const tail = /cookie/i.test(name) ? "" : " tail";
    assert.equal(redactString(name + ": " + CRED1 + " tail"), name + ": [REDACTED]" + tail, name);
    assert.equal(redactString(jsonPair(name, CRED2)), jsonPair(name, RED), name);
    assert.equal(redactString(harPair(name, CRED3)), harPair(name, RED), name);
    assert.equal(
      redactString("name=" + name + "&value=" + CRED1),
      "name=" + name + "&value=[REDACTED]",
      name
    );
  }
  for (const name of JSON_ONLY_NAMES) {
    assert.equal(redactString(jsonPair(name, CRED2)), jsonPair(name, RED), name);
    assert.equal(redactString(harPair(name, CRED3)), harPair(name, RED), name);
  }
  for (const name of HAR_ONLY_NAMES) {
    assert.equal(redactString(harPair(name, CRED1)).includes(CRED1), false, name);
    assert.equal(
      redactString("name=" + name + "&value=" + CRED2),
      "name=" + name + "&value=[REDACTED]",
      name
    );
  }
});

test("an access token HAR or form field is redacted in every spelling and order", () => {
  const q = EQ;
  const escaped = (name, value) =>
    "{" +
    q +
    "name" +
    q +
    ": " +
    q +
    name +
    q +
    ", " +
    q +
    "value" +
    q +
    ": " +
    q +
    value +
    q +
    "}";
  const reversed = (name, value) => '{"value": "' + value + '", "name": "' + name + '"}';
  for (const name of ["access-token", "access_token", "accesstoken", "accessToken"]) {
    assert.equal(redactString(harPair(name, CRED1)), harPair(name, RED), name);
    assert.equal(redactString(reversed(name, CRED2)), reversed(name, RED), name);
    assert.equal(redactString(escaped(name, CRED3)), escaped(name, RED), name);
    assert.equal(
      redactString("name=" + name + "&value=" + CRED1 + "&page=2"),
      "name=" + name + "&value=[REDACTED]&page=2",
      name
    );
  }
});

test("a HAR or form field name that only resembles access token is left alone", () => {
  for (const name of ["access-tokens", "access-token-url", "my-access-token", "access token"]) {
    for (const s of [harPair(name, "shown"), "name=" + name + "&value=shown"]) {
      assert.equal(redactString(s), s);
    }
  }
});

test("a name that is only secret as a HAR field is left alone as a plain JSON key", () => {
  for (const s of [
    '{"key": "value"}',
    '{"authorization-note": "x"}',
    "filename=cookie&value=" + CRED1,
    '{"name": "Cookie", "values": "' + CRED1 + '"}'
  ]) {
    assert.equal(redactString(s), s);
  }
});

test("near misses of the -U, --proxy-user and JSON-only key rules are left alone", () => {
  for (const s of [
    "curl -U",
    "curl --proxy-user",
    "curl --proxy-user-agent fake/1.0 https://x.test",
    "diff -U3 a.txt b.txt",
    "git log -U 3",
    "tool --proxy-user proxy:" + CRED1,
    JSON.stringify({ "pwd x": CRED3 }),
    JSON.stringify({ "Proxy-Authorization-note": CRED1 })
  ]) {
    assert.equal(redactString(s), s, s);
  }
});

test("JSON keys id_tokens, client_secrets, refresh_tokens, x-api-keys and x-auth-tokens are masked", () => {
  const cases = [
    [{ id_tokens: CRED1 }, { id_tokens: "[REDACTED]" }],
    [{ client_secrets: CRED2 }, { client_secrets: "[REDACTED]" }],
    [{ refresh_tokens: CRED1 }, { refresh_tokens: "[REDACTED]" }],
    [{ "x-api-keys": CRED2 }, { "x-api-keys": "[REDACTED]" }],
    [{ "x-auth-tokens": CRED3 }, { "x-auth-tokens": "[REDACTED]" }]
  ];
  for (const [input, expected] of cases) {
    assert.equal(redactString(JSON.stringify(input)), JSON.stringify(expected));
  }
});

test("a key with no value after it is left as it is", () => {
  for (const s of [
    "x-token:",
    "Cookie: ",
    "x-token=&a=1",
    "Cookie:\n",
    'x-token: ""',
    "curl -u ",
    "curl -u\n"
  ]) {
    assert.equal(redactString(s), s, JSON.stringify(s));
  }
});

test("a Cookie or Set-Cookie header redacts the whole value, spaces and semicolons included", () => {
  assert.equal(redactString("Cookie: sid=" + CRED1 + "; theme=dark; a=b"), "Cookie: [REDACTED]");
  assert.equal(
    redactString("Set-Cookie: sid=" + CRED2 + "; Path=/; HttpOnly\nnext line"),
    "Set-Cookie: [REDACTED]\nnext line"
  );
  assert.equal(redactString("cookie=" + CRED3 + "; b=2"), "cookie=[REDACTED]");
  assert.equal(redactString("Cookie: a=1; x-token: " + CRED1 + "; b=2"), "Cookie: [REDACTED]");
  assert.equal(
    redactString("Cookie: a=1 Set-Cookie: b=" + CRED2 + "\nx-token: " + CRED3),
    "Cookie: [REDACTED]\nx-token: [REDACTED]"
  );
  assert.equal(
    redactString('curl -H "Cookie: sid=' + CRED1 + '; a=b" https://x.test'),
    'curl -H "Cookie: [REDACTED]" https://x.test'
  );
  assert.equal(
    redactString("curl -H 'Cookie: sid=" + CRED2 + "; a=b' -H 'Accept: x'"),
    "curl -H 'Cookie: [REDACTED]' -H 'Accept: x'"
  );
  assert.equal(
    redactString("Cookie: a=" + CRED1 + "\r\nHost: x.test"),
    "Cookie: [REDACTED]\r\nHost: x.test"
  );
});

test("JSON keys that the old rule missed are redacted and keep their quotes", () => {
  const cases = [
    ['{"x-token": "' + CRED1 + '"}', '{"x-token": "[REDACTED]"}'],
    ['{"client_secret":"' + CRED2 + '"}', '{"client_secret":"[REDACTED]"}'],
    ['{"refresh_token": "' + CRED3 + '", "ok": 1}', '{"refresh_token": "[REDACTED]", "ok": 1}'],
    ['{"Cookie": "sid=' + CRED1 + '; a=b"}', '{"Cookie": "[REDACTED]"}'],
    ["{'x-api-key': '" + CRED2 + "'}", "{'x-api-key': '[REDACTED]'}"],
    [
      '{"Proxy-Authorization": "Basic ' + CRED3 + '"}',
      '{"Proxy-Authorization": "Basic [REDACTED]"}'
    ],
    ['{"id_token": "a ' + CRED1 + '"}', '{"id_token": "[REDACTED]"}'],
    [
      '{"x-token": "' + CRED1 + '", "x-secret": "' + CRED2 + '"}',
      '{"x-token": "[REDACTED]", "x-secret": "[REDACTED]"}'
    ],
    ['{"x-token": "ab' + BS + '"' + CRED1 + '", "n": 1}', '{"x-token": "[REDACTED]", "n": 1}']
  ];
  for (const [input, want] of cases) assert.equal(redactString(input), want, input);
});

test("an unterminated JSON value is redacted to the line end and the next line is kept", () => {
  assert.equal(
    redactString('{"x-token": "' + CRED1 + "\nnext line"),
    '{"x-token": "[REDACTED]\nnext line'
  );
  assert.equal(
    redactString('{"name": "Cookie", "value": "' + CRED2 + "\nnext line"),
    '{"name": "Cookie", "value": "[REDACTED]\nnext line'
  );
});

test("an escaped JSON key inside a JSON string is redacted and the escapes are kept", () => {
  const q = BS + '"';
  assert.equal(
    redactString("{" + q + "x-token" + q + ": " + q + CRED1 + q + "}"),
    "{" + q + "x-token" + q + ": " + q + RED + q + "}"
  );
  assert.equal(
    redactString("{" + q + "Cookie" + q + ": " + q + "sid=" + CRED2 + q + "}"),
    "{" + q + "Cookie" + q + ": " + q + RED + q + "}"
  );
});

test("text that only mentions a key word is not redacted", () => {
  for (const s of [
    "the cookie jar is full",
    "Cookie policy and the x-token header are described in the docs",
    "set-cookie is a response header",
    "x-tokenizer: fast",
    "mycookie: yes",
    '{"cookie-banner": "shown"}',
    "session id is shown in the title"
  ]) {
    assert.equal(redactString(s), s);
  }
});

test("redacting twice gives the same text as redacting once, for every new shape", () => {
  const q = BS + '"';
  for (const s of [
    '{"name": "Cookie", "value": "' + CRED1 + '"}',
    '{"value": "' + CRED1 + '", "name": "x-token"}',
    "curl -u user:" + CRED2 + " https://x.test",
    "Cookie: sid=" + CRED3 + "; a=b",
    "x-token: " + CRED1,
    '{"client_secret": "' + CRED2 + '"}',
    "{" + q + "x-token" + q + ": " + q + CRED3 + q + "}",
    "name=cookie&value=" + CRED1
  ]) {
    const once = redactString(s);
    assert.equal(redactString(once), once, s);
    assert.ok(once.includes(RED), s);
  }
});

test("a JSON Authorization value with a tab after the scheme keeps the tab and redacts the credential", () => {
  assert.equal(
    redactString('{"Authorization": "Basic\t' + CRED1 + '"}'),
    '{"Authorization": "Basic\t[REDACTED]"}'
  );
  assert.equal(
    redactString('{"Authorization":"Bearer\t' + CRED2 + '"}'),
    '{"Authorization":"Bearer\t[REDACTED]"}'
  );
});

test("a second Authorization= on one line is redacted too", () => {
  assert.equal(
    redactString("Authorization=Basic " + CRED1 + " Authorization=Basic " + CRED2),
    "Authorization=Basic [REDACTED] Authorization=Basic [REDACTED]"
  );
  assert.equal(
    redactString("Authorization=" + CRED1 + " Authorization=Basic " + CRED2),
    "Authorization=[REDACTED] Authorization=Basic [REDACTED]"
  );
});

test("curl right after a JSON-escaped newline or tab is a curl command", () => {
  assert.equal(
    redactString('{"c":"echo hi' + BS + "ncurl -u user:" + CRED1 + ' x"}'),
    '{"c":"echo hi' + BS + 'ncurl -u [REDACTED] x"}'
  );
  assert.equal(
    redactString('{"c":"a' + BS + "tcurl --user user:" + CRED2 + ' x"}'),
    '{"c":"a' + BS + 'tcurl --user [REDACTED] x"}'
  );
  for (const s of ["mycurl -u a:b", "xcurl -u a:b", "ncurl -u a:b", "tcurl -u a:b"])
    assert.equal(redactString(s), s);
});

/* A tab and a space on each side of every separator. */
const COLON = "\t : \t ";
const COMMA = "\t , \t ";

test("spaces and tabs around the separators of a JSON key are allowed", () => {
  const json = (v) => '{"x-token"' + COLON + '"' + v + '"}';
  assert.equal(redactString(json(CRED1)), json(RED));
  const escaped = (v) => "{" + EQ + "x-token" + EQ + COLON + EQ + v + EQ + "}";
  assert.equal(redactString(escaped(CRED2)), escaped(RED));
});

test("spaces and tabs around the separators of a HAR pair are allowed", () => {
  for (const q of ['"', "'", EQ]) {
    const name = q + "name" + q + COLON + q + "Cookie" + q;
    const value = (v) => q + "value" + q + COLON + q + v + q;
    const first = (v) => "{" + name + COMMA + value(v) + "}";
    assert.equal(redactString(first(CRED1)), first(RED), "name first " + q);
    if (q === EQ) continue;
    const last = (v) => "{" + value(v) + COMMA + name + "}";
    assert.equal(redactString(last(CRED2)), last(RED), "value first " + q);
  }
});

test("a value inside a JSON string ends at a line break and the next line is kept", () => {
  const key = (v) => "{" + EQ + "x-token" + EQ + ": " + EQ + v;
  const har = (v) =>
    "{" + EQ + "name" + EQ + ": " + EQ + "Cookie" + EQ + ", " + EQ + "value" + EQ + ": " + EQ + v;
  for (const brk of ["\n", "\r"]) {
    const rest = brk + "next line" + EQ + "}";
    /* A value cut off before its closing quote is redacted up to the line break. */
    assert.equal(redactString(key(CRED1) + rest), key(RED) + rest, JSON.stringify(brk));
    assert.equal(redactString(har(CRED2) + rest), har(RED) + rest, JSON.stringify(brk));
  }
});

test("a form pair value stops at a space or a quote and the rest is kept", () => {
  for (const tail of [" b", '"x', "'x"]) {
    assert.equal(
      redactString("name=token&value=" + CRED1 + tail),
      "name=token&value=" + RED + tail,
      tail
    );
  }
});

test("a single-quoted key value keeps its quotes and the text after it", () => {
  assert.equal(redactString("x-token: '" + CRED2 + "' tail"), "x-token: '" + RED + "' tail");
});

test("curl -u and --user followed by a tab redact the argument", () => {
  assert.equal(redactString("curl -u\tuser:" + CRED1), "curl -u\t" + RED);
  assert.equal(redactString("curl --user\tuser:" + CRED3), "curl --user\t" + RED);
});

test("a plain Proxy-Authorization header keeps its scheme word", () => {
  assert.equal(
    redactString("Proxy-Authorization: Basic " + CRED1),
    "Proxy-Authorization: Basic [REDACTED]"
  );
});

/* Shapes the key-name rules missed (#70). */
const NL = String.fromCharCode(10);
const CR = String.fromCharCode(13);
const escPair = (key, value) => "{" + EQ + key + EQ + ": " + EQ + value + EQ + "}";
const escOpen = (key, value) => "{" + EQ + key + EQ + ": " + EQ + value;

function assertEach(cases) {
  for (const [input, want] of cases) {
    assert.equal(redactString(input), want, JSON.stringify(input));
    assert.equal(redactString(want), want, "second pass: " + JSON.stringify(want));
  }
}

test("an escaped JSON key from the older key list is redacted and the escapes are kept", () => {
  const keys = ["password", "passwd", "api_key", "secret", "token", "access_token", "auth_token"];
  assertEach(keys.map((key) => [escPair(key, CRED1), escPair(key, RED)]));
});

test("a plain token label is redacted, with = or a colon, quoted or not", () => {
  assertEach([
    ["token: " + CRED1, "token: " + RED],
    ["token=" + CRED2, "token=" + RED],
    ["export TOKEN=" + CRED3, "export TOKEN=" + RED],
    ['token: "' + CRED1 + '"', 'token: "' + RED + '"'],
    ["token='" + CRED2 + "' next", "token='" + RED + "' next"],
    ["token=" + CRED3 + " next", "token=" + RED + " next"],
    ["token=Basic " + CRED1, "token=Basic " + RED],
    ["token: Bearer " + CRED2, "token: Bearer " + RED],
    ["Token: " + CRED3, "Token: " + RED],
    /* a plain word, so no other rule masks it and only the spaced label form can */
    ["token = helloworld next", "token = " + RED + " next"],
    ["X-Acme-Token: " + CRED1, "X-Acme-Token: " + RED]
  ]);
});

test("a Digest list in escaped quotes inside a JSON string is redacted and keeps the scheme", () => {
  const input =
    '{"h":"Authorization=' +
    EQ +
    "Digest username=" +
    EQ +
    "u" +
    EQ +
    ", response=" +
    EQ +
    "helloworld" +
    EQ +
    '"}';
  assert.equal(JSON.parse(input).h, 'Authorization="Digest username="u", response="helloworld"');
  const out = redactString(input);
  assert.ok(!out.includes("helloworld"), out);
  assert.ok(out.includes("Authorization=" + EQ + "Digest [REDACTED]"), out);
});

test("words that only contain token are not a token label", () => {
  for (const s of [
    "tokens: 100",
    "max_tokens=500",
    "tokenizer: fast",
    "next_token_id: 5",
    "the token is shown in the title",
    "query token= without question mark"
  ]) {
    assert.equal(redactString(s), s);
  }
});

test("curl -b and --cookie redact a name=value cookie argument", () => {
  assertEach([
    ["curl -b session=" + CRED1 + " https://h", "curl -b " + RED + " https://h"],
    ["curl --cookie session=" + CRED2 + " https://h", "curl --cookie " + RED + " https://h"],
    ["curl -sSb session=" + CRED3 + " https://h", "curl -sSb " + RED + " https://h"],
    ["curl -bsession=" + CRED1 + " https://h", "curl -b" + RED + " https://h"],
    [
      'curl -b "session=' + CRED2 + "; a=" + CRED3 + '" https://h',
      'curl -b "' + RED + '" https://h'
    ],
    ["curl -b jar.txt -u user:" + CRED1, "curl -b jar.txt -u " + RED]
  ]);
});

test("a curl cookie file, a cookie jar and -b outside curl are left alone", () => {
  for (const s of [
    "curl -b cookies.txt https://h",
    "curl --cookie cookies.txt https://h",
    "curl --cookie-jar out=1.txt https://h",
    "git checkout -b topic=1"
  ]) {
    assert.equal(redactString(s), s);
  }
});

test("a $'...' or $\"...\" argument to curl -u is redacted to its closing quote", () => {
  assertEach([
    ["curl -u $'u:" + CRED1 + "' https://h", "curl -u $'" + RED + "' https://h"],
    ["curl --user $'u:" + CRED2 + "' https://h", "curl --user $'" + RED + "' https://h"],
    ["curl -u $'u:ab" + BS + "'" + CRED3 + "' https://h", "curl -u $'" + RED + "' https://h"],
    ['curl -u $"u:' + CRED1 + '" https://h', 'curl -u $"' + RED + '" https://h'],
    ["curl -b $'session=" + CRED2 + "' https://h", "curl -b $'" + RED + "' https://h"],
    ['curl -u "u:ab' + EQ + CRED3 + '" https://h', 'curl -u "' + RED + '" https://h']
  ]);
});

test("an escaped JSON value cut off before its closing quote is redacted to the line end", () => {
  assertEach([
    [escOpen("x-token", CRED1) + NL + "tail", escOpen("x-token", RED) + NL + "tail"],
    [escOpen("password", CRED2) + CR + NL + "tail", escOpen("password", RED) + CR + NL + "tail"],
    [escOpen("token", CRED3), escOpen("token", RED)],
    [
      escOpen("Authorization", "Basic " + CRED1) + NL + "tail",
      escOpen("Authorization", "Basic " + RED) + NL + "tail"
    ]
  ]);
  for (const s of [escOpen("x-token", "") + NL + "tail", escOpen("password", "")]) {
    assert.equal(redactString(s), s);
  }
});

test("curl right after any JSON-escaped control character or space is a curl command", () => {
  const escapes = ["r", "f", "b", "u000a", "u000D", "u0009", "u0020"];
  assertEach(
    escapes.map((e) => [
      '{"c":"a' + BS + e + "curl -u user:" + CRED1 + ' x"}',
      '{"c":"a' + BS + e + "curl -u " + RED + ' x"}'
    ])
  );
  const letter = '{"c":"a' + BS + "u0041curl -u user:" + CRED2 + ' x"}';
  assert.equal(redactString(letter), letter);
});

test("a value in escaped quotes inside a JSON string is redacted and the JSON stays valid", () => {
  for (const label of ["token=", "token: ", "secret=", "password=", "Authorization="]) {
    for (const quote of [BS + '"', BS + BS + BS + '"']) {
      const input = '{"c":"export ' + label + quote + CRED1 + quote + '"}';
      JSON.parse(input);
      const out = redactString(input);
      assert.equal(out, '{"c":"export ' + label + quote + RED + quote + '"}');
      JSON.parse(out);
    }
  }
  const digest = redactString('{"c":"Authorization=' + BS + '"Digest response=' + CRED2 + '"}');
  assert.ok(!digest.includes(CRED2), digest);
  /* a backslash that does not escape a quote is still part of the value */
  assert.equal(redactString("password=ab" + BS + CRED3), "password=" + RED);
  assert.equal(redactString("token=ab" + BS + CRED3), "token=" + RED);
});

test("every word of a quoted value after a label is redacted", () => {
  const Q = '"';
  for (const label of ["token: ", "token=", "password=", "secret: ", "api_key="]) {
    for (const quote of [Q, "'", EQ]) {
      const out = redactString("x " + label + quote + CRED1 + " two " + CRED2 + quote + " end");
      assert.equal(out, "x " + label + quote + RED + quote + " end");
    }
  }
  assert.equal(
    redactString("password=" + Q + CRED1 + " don't " + CRED2 + Q),
    "password=" + Q + RED + Q
  );
  /* text after the closing quote stays */
  assert.equal(
    redactString("password=" + Q + CRED1 + Q + " next words"),
    "password=" + Q + RED + Q + " next words"
  );
});

test("an escaped JSON value cut off before the outer closing quote is redacted", () => {
  const Q = '"';
  for (const name of ["token", "password", "x-token", "Authorization"]) {
    const scheme = name === "Authorization" ? "Basic " : "";
    const wrap = (value) =>
      "{" + Q + "c" + Q + ":" + Q + "x " + EQ + name + EQ + ": " + EQ + scheme + value + Q + "}";
    const out = redactString(wrap(CRED1));
    assert.equal(out, wrap(RED));
    JSON.parse(out);
  }
});

test("a HAR pair inside a JSON string with the value first is redacted for each key and the JSON stays valid", () => {
  for (const name of ["Cookie", "Authorization", "x-api-key"]) {
    const inner = JSON.stringify({ value: "fake" + "C1", name });
    const text = JSON.stringify({ log: inner });
    const out = redactString(text);
    assert.notEqual(out, text);
    assert.equal(JSON.parse(out).log, JSON.stringify({ value: "[REDACTED]", name }));
  }
});

test("two value-first HAR pairs inside one JSON string are both redacted", () => {
  for (const name of ["Cookie", "Authorization", "x-api-key"]) {
    const a = JSON.stringify({ value: CRED1, name });
    const b = JSON.stringify({ value: CRED2, name });
    const text = JSON.stringify({ log: a + " " + b });
    const out = redactString(text);
    assert.equal(
      JSON.parse(out).log,
      JSON.stringify({ value: RED, name }) + " " + JSON.stringify({ value: RED, name }),
      name
    );
  }
});

test("a non-secret HAR name with the value first inside a JSON string is left alone", () => {
  const inner = JSON.stringify({ value: "text" + "/html", name: "Accept" });
  const text = JSON.stringify({ log: inner });
  assert.equal(redactString(text), text);
});

/* Long-run tests: every token is built at runtime from "Gz1" or "a1" pieces. */
const mixRun = (n) => "Gz1".repeat(Math.ceil(n / 3)).slice(0, n);
const hexRun = (n) => "a1".repeat(Math.ceil(n / 2)).slice(0, n);

test("a run of 32 base64 characters with a letter and a digit is redacted", () => {
  assert.equal(redactString("x " + mixRun(32) + " y"), "x [REDACTED] y");
});

test("a run of 31 characters with a letter and a digit is left alone", () => {
  const text = "x " + mixRun(31) + " y";
  assert.equal(redactString(text), text);
});

test("a run of 32 or more letters only is left alone", () => {
  /* "Gz" is not hex, so the hex exemption does not cover it. */
  const text = "x " + "Gz".repeat(16) + " y";
  assert.equal(redactString(text), text);
  const longer = "x " + "Gz".repeat(20) + " y";
  assert.equal(redactString(longer), longer);
});

test("a run of 32 or more digits only is left alone", () => {
  const text = "x " + "1".repeat(32) + " y";
  assert.equal(redactString(text), text);
});

test("a run of 32 digits and symbols with no letter is left alone", () => {
  const text = "x " + "12+/".repeat(8) + " y";
  assert.equal(redactString(text), text);
});

test("a run of exactly 40 hex characters is left alone", () => {
  const text = "x " + hexRun(40) + " y";
  assert.equal(redactString(text), text);
});

test("a run of exactly 64 hex characters is left alone", () => {
  const text = "x " + "ab12".repeat(16) + " y";
  assert.equal(redactString(text), text);
});

test("a run of exactly 32, 40 or 64 uppercase hex characters that include a digit is left alone", () => {
  const hexUp = (n) => "A1".repeat(Math.ceil(n / 2)).slice(0, n);
  for (const n of [32, 40, 64]) {
    const text = "x " + hexUp(n) + " y";
    assert.equal(redactString(text), text, String(n));
  }
});

test("a run of 39 or 41 hex characters is redacted", () => {
  assert.equal(redactString("x " + hexRun(39) + " y"), "x [REDACTED] y");
  assert.equal(redactString("x " + hexRun(41) + " y"), "x [REDACTED] y");
});

test("a hyphenated 8-4-4-4-12 UUID is left alone", () => {
  const text = "id 12345678-abcd-4ef0-8123-abcdef012345 end";
  assert.equal(redactString(text), text);
});

test("a 32-hex UUID without hyphens is left alone", () => {
  const text = "id 0123456789abcdef0123456789abcdef end";
  assert.equal(redactString(text), text);
});

test("a long run followed by a file extension is a file name and is left alone", () => {
  const text = "file " + mixRun(40) + ".json end";
  assert.equal(redactString(text), text);
});

test("a long run is still redacted when a file extension appears later, not immediately after it", () => {
  const text = "x " + mixRun(40) + " and later foo.json";
  assert.equal(redactString(text), "x [REDACTED] and later foo.json");
});

test("base64 with plus, slash and up to two = padding is redacted as one run", () => {
  const body = "Ab1+/Xy2".repeat(5).slice(0, 34);
  assert.equal(redactString("x " + body + "== y"), "x [REDACTED] y");
});

test("a hyphen or underscore splits a run, so two 16-character halves are left alone", () => {
  const text = "x " + mixRun(16) + "-" + mixRun(16) + " y";
  assert.equal(redactString(text), text);
});

test("= padding does not count toward the 32 characters", () => {
  const text = "x " + mixRun(31) + "== y";
  assert.equal(redactString(text), text);
});
