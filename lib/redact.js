/**
 * Secret redaction for free text: API keys, tokens, passwords, bearer secrets, signed-URL
 * parameters and URL credentials. Pure, no fs; shared by the event log and the Claude Code
 * parser (which must not load the event log).
 */
"use strict";

const { applyGitleaksRules } = require("./gitleaks-apply");

/*
 * The JWT rule, linear, with exactly the matches of /\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g (that regex
 * is quadratic on a long [\w-] run with many eyJ starts and no dot). Why skipping is safe: the
 * first segment [\w-]+ must be followed by ".", which is not in [\w-], so from any start in a run
 * it ends exactly at the end of that run, and everything after is the same for every start. So
 * once one start fails, every later start in the same run fails too: skip to the run's end.
 */
const JWT_START = /\beyJ/g;
const JWT_FULL = /eyJ[\w-]+\.[\w-]+\.[\w-]+\b/y;
const WORD_RUN = /[\w-]*/y;

function redactJwt(text) {
  let out = "";
  let last = 0;
  JWT_START.lastIndex = 0;
  let m;
  while ((m = JWT_START.exec(text))) {
    const at = m.index;
    JWT_FULL.lastIndex = at;
    const full = JWT_FULL.exec(text);
    if (full) {
      out += text.slice(last, at) + "[REDACTED]";
      last = at + full[0].length;
      JWT_START.lastIndex = last;
    } else {
      WORD_RUN.lastIndex = at;
      WORD_RUN.exec(text);
      JWT_START.lastIndex = WORD_RUN.lastIndex;
    }
  }
  return out + text.slice(last);
}

/*
 * Auth-scheme words. A word from this list, followed by a space or tab, keeps its word and the rest
 * of the value is redacted. Any other first word is a bare token and is redacted whole. Matched
 * case-insensitively. One source for the header form, the JSON form and the "=" form.
 */
const AUTH_SCHEME_WORDS = [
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
const AUTH_SCHEME_SRC = "(?:" + AUTH_SCHEME_WORDS.join("|") + ")";
/* The opening quote of a labelled value, which may be escaped (JSON inside a JSON string). */
const QUOTE_OPEN = String.raw`(?:\\{0,7}["'])?`;
/* A bare value. It stops before the backslash that escapes a closing quote, so an escaped quote
   stays escaped and the JSON around it stays valid. */
const BARE_VALUE = String.raw`(?:(?!\\{1,7}["'])[^\s"'&,;])+`;
const AUTH_SCHEME_START = new RegExp(String.raw`^${AUTH_SCHEME_SRC}[ \t]+`, "i");
/*
 * The value of an Authorization field, already cut at its end. A scheme word (Basic, Digest, ...)
 * is kept and the rest of the value goes; otherwise the value is one token, which stops at a
 * space, quote, "&", "," or ";".
 */
function redactAuthValue(value) {
  if (!value) return value;
  const scheme = AUTH_SCHEME_START.exec(value);
  if (scheme) return scheme[0] + "[REDACTED]";
  const token = /^[^\s"'&,;]*/.exec(value)[0];
  if (!token) return value;
  return "[REDACTED]" + value.slice(token.length);
}

/*
 * The header form of Authorization. re matches the key and the separator.
 * With a scheme word (Basic, Digest, ...) the word is kept and the rest of the value goes; the value
 * ends at the line end or at the quote that opened it (a quote before the key or before the value),
 * which is kept, and scanning resumes there.
 * Without a scheme word only the first token (up to a space, quote, "&", "," or ";") is replaced; the
 * rest of the line is kept and scanned again, so a later Authorization on the line is found.
 * A value that is itself an Authorization label (an empty value, then `Authorization:` after a line
 * break or spaces) counts as empty: the scan resumes at that label, so it is redacted on its own.
 * Linear: the end of the value is only searched on the scheme path, which then skips past it.
 */
const AUTH_SCHEME = new RegExp(AUTH_SCHEME_SRC + String.raw`[ \t]+`, "iy");
const AUTH_TOKEN = /[^\s"'&,;]+/y;
const AUTH_LABEL = /\bAuthorization\s*[:=]/iy;
function redactHeaders(text, re) {
  let out = "";
  let last = 0;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) {
    const closer = m[4] || m[1];
    const from = m.index + m[0].length;
    AUTH_LABEL.lastIndex = from;
    if (AUTH_LABEL.test(text)) {
      re.lastIndex = from;
      continue;
    }
    AUTH_SCHEME.lastIndex = from;
    const scheme = AUTH_SCHEME.exec(text);
    if (scheme) {
      let end = from;
      while (end < text.length) {
        const c = text[end];
        if (c === "\r" || c === "\n" || (closer && c === closer)) break;
        end++;
      }
      out += text.slice(last, from) + scheme[0] + "[REDACTED]";
      last = end;
      re.lastIndex = end;
      continue;
    }
    AUTH_TOKEN.lastIndex = from;
    const token = AUTH_TOKEN.exec(text);
    if (token) {
      out += text.slice(last, from) + "[REDACTED]";
      last = from + token[0].length;
    }
    re.lastIndex = from + (token ? token[0].length : 0);
  }
  return out + text.slice(last);
}

/*
 * Key-based redaction. Key names that look secret, matched case-insensitively. The value is redacted
 * whatever it holds. Three lists:
 *  HEADER_KEYS: names the older key rules do not know; used in every shape below.
 *  JSON_ONLY_KEYS: names the older "key: value" rule knows but the older JSON rule does not.
 *  HAR_ONLY_KEYS: names that are secret as a field name but too common as a JSON key to redact there.
 * Shapes: key: value and key=value (redactKeyed), JSON "key": "value", HAR {"name": key, "value": v}
 * in either order, form name=key&value=v, and the argument of curl -u / --user (redactCurlUser).
 * Every scan is linear: a regex piece that can run long is a disjoint alternation or a sticky match
 * that the loop then skips past.
 */
const HEADER_KEYS = [
  "set-cookie",
  "cookie",
  "x-token",
  "x-secret-key",
  "x-secret",
  "x-access-token",
  "x-api-token",
  "x-api-secret",
  "x-auth-key",
  "x-csrf-token",
  "x-xsrf-token",
  "x-session-token",
  "x-vault-token",
  "x-amz-security-token",
  "x-goog-api-key",
  "private-token",
  "session[_-]?id",
  "jsessionid",
  "phpsessid"
];
const JSON_ONLY_KEYS = [
  "x-api-key",
  "x-auth-token",
  "refresh[_-]?token",
  "id[_-]?token",
  "client[_-]?secret",
  "pwd",
  "proxy-authorization"
];
const HAR_ONLY_KEYS = [
  "authorization",
  "password",
  "passwd",
  "secret",
  "token",
  "api[_-]?key",
  "access[_-]?token",
  "key"
];
const HEADER_KEY_SRC = HEADER_KEYS.join("|");
const JSON_KEY_SRC = HEADER_KEYS.concat(JSON_ONLY_KEYS).join("|");
const HAR_KEY_SRC = HEADER_KEYS.concat(JSON_ONLY_KEYS, HAR_ONLY_KEYS).join("|");
/* Escaped JSON also takes the names the older, unescaped JSON rule knows. */
const ESCAPED_KEY_SRC =
  JSON_KEY_SRC + "|password|passwd|secret|token|api[_-]?key|access[_-]?token|auth[_-]?token";
const COOKIE_KEY = /^(?:set-)?cookie$/i;
const AUTH_KEY = /authorization$/i;

/*
 * A key's value is [REDACTED]. An Authorization-like key keeps a known scheme word (Basic, ...) and
 * redacts the rest of the value; with no scheme word the whole value goes.
 */
function keyedValue(name, value) {
  if (!AUTH_KEY.test(name)) return "[REDACTED]";
  const scheme = AUTH_SCHEME_START.exec(value);
  return (scheme ? scheme[0] : "") + "[REDACTED]";
}

/*
 * JSON keys, the HAR name/value pair and the form pair. A JSON value stops at its closing quote (an
 * escaped quote does not end it) and the quote is kept, so the JSON stays valid.
 */
const BSQ = String.fromCharCode(92) + '"';
function jsonStr(group) {
  const bs = String.fromCharCode(92);
  return "((?:" + bs + bs + ".|(?!" + bs + group + ")[^" + bs + "r" + bs + "n" + bs + bs + "])*)";
}
function redactKeyedJson(text) {
  /* Escaped JSON inside a JSON string: \"key\": \"value\". The escapes are kept. A value cut off
   * before its closing quote runs to the line end or to the outer string's quote. */
  text = text.replace(
    new RegExp(
      String.raw`(\\")(${ESCAPED_KEY_SRC})(\\")(\s*:\s*)(\\")([^"\\\r\n]*)(\\"|(?=["\r\n]|$))`,
      "gi"
    ),
    (m, oq, name, cq, sep, vo, value, vc) =>
      value || vc ? oq + name + cq + sep + vo + keyedValue(name, value) + vc : m
  );
  /* JSON key, either quote. */
  text = text.replace(
    new RegExp(String.raw`(["'])(${JSON_KEY_SRC})\1(\s*:\s*)(["'])` + jsonStr(4), "gi"),
    (m, kq, name, sep, vq, value) => kq + name + kq + sep + vq + keyedValue(name, value)
  );
  /* HAR pair, name first. */
  text = text.replace(
    new RegExp(
      String.raw`(["'])name\1(\s*:\s*)(["'])(${HAR_KEY_SRC})\3(\s*,\s*)(["'])value\6(\s*:\s*)(["'])` +
        jsonStr(8),
      "gi"
    ),
    (m, nq, s1, kq, name, s2, vk, s3, vq, value) =>
      nq +
      "name" +
      nq +
      s1 +
      kq +
      name +
      kq +
      s2 +
      vk +
      "value" +
      vk +
      s3 +
      vq +
      keyedValue(name, value)
  );
  /* HAR pair, value first. */
  text = text.replace(
    new RegExp(
      String.raw`(["'])value\1(\s*:\s*)(["'])` +
        jsonStr(3) +
        String.raw`\3(\s*,\s*)(["'])name\6(\s*:\s*)(["'])(${HAR_KEY_SRC})\8`,
      "gi"
    ),
    (m, vk, s1, vq, value, s2, nq, s3, kq, name) =>
      vk +
      "value" +
      vk +
      s1 +
      vq +
      keyedValue(name, value) +
      vq +
      s2 +
      nq +
      "name" +
      nq +
      s3 +
      kq +
      name +
      kq
  );
  /* HAR pair inside a JSON string, name first. */
  text = text.replace(
    new RegExp(
      String.raw`(\\")name\\"(\s*:\s*)(\\")(${HAR_KEY_SRC})\\"(\s*,\s*)(\\")value\\"(\s*:\s*)(\\")([^"\\\r\n]*)`,
      "gi"
    ),
    (m, q1, s1, q2, name, s2, q3, s3, q4, value) =>
      q1 +
      "name" +
      BSQ +
      s1 +
      q2 +
      name +
      BSQ +
      s2 +
      q3 +
      "value" +
      BSQ +
      s3 +
      q4 +
      keyedValue(name, value)
  );
  /* HAR pair inside a JSON string, value first. */
  text = text.replace(
    new RegExp(
      String.raw`(\\")value\\"(\s*:\s*)(\\")([^"\\\r\n]*)\\"(\s*,\s*)(\\")name\\"(\s*:\s*)(\\")(${HAR_KEY_SRC})\\"`,
      "gi"
    ),
    (m, q1, s1, q2, value, s2, q3, s3, q4, name) =>
      q1 +
      "value" +
      BSQ +
      s1 +
      q2 +
      keyedValue(name, value) +
      BSQ +
      s2 +
      q3 +
      "name" +
      BSQ +
      s3 +
      q4 +
      name +
      BSQ
  );
  /* Form pair. */
  return text.replace(
    new RegExp(String.raw`(\bname=(?:${HAR_KEY_SRC})&value=)[^&\s"'#]*`, "gi"),
    "$1[REDACTED]"
  );
}

/*
 * key: value and key=value. A Cookie value, or any value that opens with a quote, runs to the line end
 * or to the quote that opened it (a quote before the key counts too), which is kept. Any other value
 * is one token (up to a space, quote, "&", "," or ";"). The scan resumes after the value.
 */
const KEYED = new RegExp(String.raw`(["']?)\b(${HEADER_KEY_SRC})(\s*[:=]\s*)(["']?)`, "gi");
const KEY_TOKEN = /[^\s"'&,;]+/y;
function redactKeyed(text) {
  let out = "";
  let last = 0;
  KEYED.lastIndex = 0;
  let m;
  while ((m = KEYED.exec(text))) {
    const from = m.index + m[0].length;
    let end = from;
    if (COOKIE_KEY.test(m[2]) || m[4]) {
      const closer = m[4] || m[1];
      while (end < text.length) {
        const c = text[end];
        if (c === "\r" || c === "\n" || (closer && c === closer)) break;
        end++;
      }
    } else {
      KEY_TOKEN.lastIndex = from;
      const token = KEY_TOKEN.exec(text);
      if (token) end = from + token[0].length;
    }
    if (end > from) {
      out += text.slice(last, from) + "[REDACTED]";
      last = end;
      KEYED.lastIndex = end;
    }
  }
  return out + text.slice(last);
}

/*
 * curl -u, --user, -U and --proxy-user: the whole argument goes (the user name can be the secret).
 * -b and --cookie: the argument goes when it holds "=" (without one it names a cookie file).
 * A $'...', $"..." or "..." argument runs past a backslash-escaped quote.
 * Only inside a curl command, which runs to the end of its line, or past a line that ends in a
 * backslash. The command is cut out first and scanned alone, and the scan then resumes after it, so
 * many curl words cost one pass. A short option may sit in a cluster (-sSu) and may have its argument
 * attached (-uuser:pw); every letter before the u must be a curl flag that takes no argument, so
 * -XPUT and -ooutput.txt are left alone. An option may start a continued line, or follow a JSON
 * escape of a line break or tab, and a line continuation (also one inside JSON text, where the
 * backslash and the line break are both escaped) may sit between it and its argument. An
 * argument that opens with a quote (also an escaped one) runs to the closing quote or the end of
 * the command; any other argument is one run up to a space or quote.
 */
const CURL_WORD = /(?:\b|(?<=\\[ntrfb])|(?<=\\u00(?:[01][0-9a-f]|20)))curl\b/gi;
const CURL_OPTION =
  /(?<=[ \t\n]|\\[nt])(?:-[#0-46aBfgGiIjJklLMnNOpqRsSvVZ]*([uUb])[ \t]*|--(user|proxy-user|cookie)(?:[ \t]+|=))/g;
const CURL_CONT = /(?:(?:\\\r?\n|\\\\\\(?:r\\n|n))[ \t]*)*/y;
const CURL_ESCAPABLE = /\$'((?:\\[\s\S]|[^'\\])*)|\$?"((?:\\[\s\S]|[^"\\])*)/y;
const CURL_QUOTED = /(\\{0,2}["'])((?:(?!\1)[\s\S])*)/y;
const CURL_BARE = /[^\s"']+/y;
function curlCommandEnd(text, from) {
  let at = from;
  for (;;) {
    const nl = text.indexOf("\n", at);
    if (nl < 0) return text.length;
    const before = text[nl - 1] === "\r" ? nl - 1 : nl;
    if (text[before - 1] !== "\\") return before;
    at = nl + 1;
  }
}
function redactCurlOptions(cmd) {
  let out = "";
  let last = 0;
  CURL_OPTION.lastIndex = 0;
  let m;
  while ((m = CURL_OPTION.exec(cmd))) {
    CURL_CONT.lastIndex = m.index + m[0].length;
    const from = m.index + m[0].length + CURL_CONT.exec(cmd)[0].length;
    CURL_ESCAPABLE.lastIndex = from;
    CURL_QUOTED.lastIndex = from;
    const escapable = CURL_ESCAPABLE.exec(cmd);
    const quoted = escapable ? null : CURL_QUOTED.exec(cmd);
    let end;
    let keep = from;
    if (escapable) {
      const body = escapable[1] === undefined ? escapable[2] : escapable[1];
      keep = from + escapable[0].length - body.length;
      end = keep + body.length;
    } else if (quoted) {
      keep = from + quoted[1].length;
      end = keep + quoted[2].length;
    } else {
      CURL_BARE.lastIndex = from;
      const bare = CURL_BARE.exec(cmd);
      end = bare ? from + bare[0].length : from;
    }
    const cookie = m[1] === "b" || m[2] === "cookie";
    if (cookie && !cmd.slice(keep, end).includes("=")) {
      CURL_OPTION.lastIndex = from;
      continue;
    }
    if (end > keep) {
      out += cmd.slice(last, keep) + "[REDACTED]";
      last = end;
    }
    CURL_OPTION.lastIndex = Math.max(end, from);
  }
  return out + cmd.slice(last);
}
function redactCurlUser(text) {
  let out = "";
  let last = 0;
  CURL_WORD.lastIndex = 0;
  let m;
  while ((m = CURL_WORD.exec(text))) {
    const end = curlCommandEnd(text, m.index);
    out += text.slice(last, m.index) + redactCurlOptions(text.slice(m.index, end));
    last = end;
    CURL_WORD.lastIndex = end;
  }
  return out + text.slice(last);
}

const AUTH_EQ_DIGEST = new RegExp(
  String.raw`(\bAuthorization\s*=\s*${QUOTE_OPEN})(Digest[ \t]+)[^\r\n]*`,
  "gi"
);

const LABELLED = new RegExp(
  String.raw`(\b(?:api[_-]?key|x-api-key|access[_-]?token|refresh[_-]?token|auth[_-]?token|id[_-]?token|password|passwd|pwd|secret|client[_-]?secret)\s*[:=]\s*${QUOTE_OPEN})${BARE_VALUE}`,
  "gi"
);

/* The rest of a quoted value whose first word is already redacted: "[REDACTED] two words". The
   closing quote must be on the same line. */
const QUOTED_REST = new RegExp(
  String.raw`(\b(?:api[_-]?key|x-api-key|access[_-]?token|refresh[_-]?token|auth[_-]?token|id[_-]?token|token|password|passwd|pwd|secret|client[_-]?secret)\s*[:=]\s*\\{0,7}(["'])\[REDACTED\])[ \t](?:(?!\2)[^\\\r\n])*(?=\\{0,7}\2)`,
  "gi"
);

/* "token=v", "token = v" and "token: v". A space only after "=" is prose, not a label. */
const TOKEN_LABEL = new RegExp(
  String.raw`(\btoken(?:[ \t]*:\s*|=|[ \t]+=[ \t]*)${QUOTE_OPEN})(${AUTH_SCHEME_SRC}[ \t]+)?${BARE_VALUE}`,
  "gi"
);

/*
 * A run of 32 or more base64 or hex characters that holds both a letter and a digit is a secret.
 * A run is one maximal [A-Za-z0-9+/] stretch plus up to two trailing "=". Exempt: exactly 40 or 64
 * hex characters (commit hashes), exactly 32 hex characters (UUID without hyphens), and a run that
 * is a file name (followed by a dotted extension).
 */
const EXT_AFTER = /\.[A-Za-z][A-Za-z0-9]{0,7}(?![A-Za-z0-9])/y;
function redactLongRuns(text) {
  return text.replace(/[A-Za-z0-9+/]+={0,2}/g, (run, offset, whole) => {
    const body = run.replace(/=+$/, "");
    if (body.length < 32) return run;
    if (!/[A-Za-z]/.test(body) || !/[0-9]/.test(body)) return run;
    const hex = /^[0-9a-fA-F]+$/.test(run);
    if (hex && (run.length === 32 || run.length === 40 || run.length === 64)) return run;
    EXT_AFTER.lastIndex = offset + run.length;
    if (EXT_AFTER.test(whole)) return run;
    return "[REDACTED]";
  });
}

/**
 * Replace secret material in a string. Each matcher returns the redacted string.
 * Patterns cover API keys, tokens, passwords, and bearer secrets.
 */
function redactString(text) {
  let out = String(text);
  out = out.replace(/\bsk-[A-Za-z0-9_-]{10,}\b/g, "[REDACTED]");
  out = out.replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "[REDACTED]");
  out = out.replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED]");
  out = out.replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED]");
  out = out.replace(/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED]");
  out = out.replace(/\bAIza[0-9A-Za-z_-]{35}\b/g, "[REDACTED]");
  out = out.replace(/\bglpat-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED]");
  out = redactJwt(out);
  out = out.replace(
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    "[REDACTED]"
  );
  out = out.replace(/([?&])(token|key)=([^&\s"'#]+)/gi, "$1$2=[REDACTED]");
  out = out.replace(
    /"(password|passwd|secret|token|api[_-]?key|access[_-]?token|auth[_-]?token)"\s*:\s*"[^"]*"/gi,
    '"$1": "[REDACTED]"'
  );
  out = out.replace(LABELLED, "$1[REDACTED]");
  out = out.replace(/\b(Bearer)(\s+)[A-Za-z0-9\-._~+/]+=*/gi, "$1$2[REDACTED]");
  out = out.replace(/\bAuthorization\s*[:=]\s*["']?Bearer\s+[^\s"'&,;]+/gi, (m) =>
    m.replace(/(Bearer)(\s+)\S+/i, "$1$2[REDACTED]")
  );
  /* Authorization, several shapes. A quote that ends the value is kept, so the JSON form and the
   * quoted header form stay valid. A value that starts with "Bearer" is left to the Bearer rules. */
  /* Escaped JSON inside a JSON string: \"Authorization\": \"Basic x\". The escapes are kept. */
  out = out.replace(
    /(\\")(Authorization)(\\")(\s*:\s*)(\\")([^"\\\r\n]*)(\\"|(?=["\r\n]|$))/gi,
    (m, oq, word, cq, sep, vo, value, vc) => oq + word + cq + sep + vo + redactAuthValue(value) + vc
  );
  /* JSON key, either quote. The value stops at its closing quote, which is not consumed, so a later
   * key on the same line still matches. */
  out = out.replace(
    /(["'])(Authorization)\1(\s*:\s*)(["'])(?!Bearer\b)((?:(?!\4)[^\r\n])*)/gi,
    (m, kq, word, sep, vq, value) => kq + word + kq + sep + vq + redactAuthValue(value)
  );
  /* Header form. A quote right before the word (curl -H "Authorization: ...") also ends the value. */
  out = redactHeaders(out, /(["']?)(\bAuthorization)(\s*:\s*)(["']?)(?!Bearer\b)/gi);
  /* "=" form, Digest: a Digest value is a key=value list, so the rest of the line goes. */
  out = out.replace(AUTH_EQ_DIGEST, "$1$2[REDACTED]");
  /* "=" form: only a known scheme word is kept (a plain word such as "authsecret1" is redacted). */
  out = out.replace(
    new RegExp(
      String.raw`(\bAuthorization\s*=\s*${QUOTE_OPEN})(?!Bearer\b)(${AUTH_SCHEME_SRC}[ \t]+)?${BARE_VALUE}`,
      "gi"
    ),
    "$1$2[REDACTED]"
  );
  /* Key-based rules: JSON and HAR shapes, then key: value, then curl -u. */
  out = redactKeyedJson(out);
  out = redactKeyed(out);
  out = redactCurlUser(out);
  /* A plain "token" label, like "secret". After the Bearer rules: a scheme word is kept. */
  out = out.replace(TOKEN_LABEL, "$1$2[REDACTED]");
  out = out.replace(QUOTED_REST, "$1");
  /* Signed-URL and presigned-query parameters, incl. AWS X-Amz-*. */
  out = out.replace(
    /([?&](?:X-Amz-(?:Signature|Credential|Security-Token|SignedHeaders)|Signature|Sig|SharedAccessSignature|Code|Session|SessionId|SAS))=[^&\s"'#]*/gi,
    "$1=[REDACTED]"
  );
  out = out.replace(/\bnpm_[A-Za-z0-9]{36}\b/g, "[REDACTED]");
  out = out.replace(/(\/\/)[^/\s:@]+:[^/\s@]+@/g, "$1[REDACTED]@");
  /* Last, the vendored gitleaks rules: they only mask more of what is left. */
  out = applyGitleaksRules(out);
  return redactLongRuns(out);
}

module.exports = { redactString, redactJwt };
