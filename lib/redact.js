/**
 * Secret redaction for free text: API keys, tokens, passwords, bearer secrets, signed-URL
 * parameters and URL credentials. Pure, no fs; shared by the event log and the Claude Code
 * parser (which must not load the event log).
 */
"use strict";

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
  out = out.replace(
    /\b(api[_-]?key|x-api-key|access[_-]?token|refresh[_-]?token|auth[_-]?token|id[_-]?token|password|passwd|pwd|secret|client[_-]?secret)\s*[:=]\s*["']?[^\s"'&,;]+/gi,
    (m) => m.replace(/([:=]\s*["']?).+$/i, "$1[REDACTED]")
  );
  out = out.replace(/\b(Bearer)(\s+)[A-Za-z0-9\-._~+/]+=*/gi, "$1$2[REDACTED]");
  out = out.replace(/\bAuthorization\s*[:=]\s*["']?Bearer\s+[^\s"'&,;]+/gi, (m) =>
    m.replace(/(Bearer)(\s+)\S+/i, "$1$2[REDACTED]")
  );
  /* Authorization, several shapes. A quote that ends the value is kept, so the JSON form and the
   * quoted header form stay valid. A value that starts with "Bearer" is left to the Bearer rules. */
  /* Escaped JSON inside a JSON string: \"Authorization\": \"Basic x\". The escapes are kept. */
  out = out.replace(
    /(\\")(Authorization)(\\")(\s*:\s*)(\\")([^"\\\r\n]*)(\\")/gi,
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
  out = out.replace(/(\bAuthorization\s*=\s*["']?)(Digest[ \t]+)[^\r\n]*/gi, "$1$2[REDACTED]");
  /* "=" form: only a known scheme word is kept (a plain word such as "authsecret1" is redacted). */
  out = out.replace(
    new RegExp(
      String.raw`(\bAuthorization\s*=\s*["']?)(?!Bearer\b)(${AUTH_SCHEME_SRC}[ \t]+)?[^\s"'&,;]+`,
      "gi"
    ),
    "$1$2[REDACTED]"
  );
  /* Signed-URL and presigned-query parameters, incl. AWS X-Amz-*. */
  out = out.replace(
    /([?&](?:X-Amz-(?:Signature|Credential|Security-Token|SignedHeaders)|Signature|Sig|SharedAccessSignature|Code|Session|SessionId|SAS))=[^&\s"'#]*/gi,
    "$1=[REDACTED]"
  );
  out = out.replace(/\bnpm_[A-Za-z0-9]{36}\b/g, "[REDACTED]");
  out = out.replace(/(\/\/)[^/\s:@]+:[^/\s@]+@/g, "$1[REDACTED]@");
  return out;
}

module.exports = { redactString, redactJwt };
