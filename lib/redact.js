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
  out = out.replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]");
  out = out.replace(/\bAuthorization\s*[:=]\s*["']?Bearer\s+[^\s"'&,;]+/gi, (m) =>
    m.replace(/Bearer\s+\S+/i, "Bearer [REDACTED]")
  );
  out = out.replace(/\bAuthorization\s*[:=]\s*["']?(?!Bearer\b)[^\s"'&,;]+/gi, (m) =>
    m.replace(/([:=]\s*["']?).+$/i, "$1[REDACTED]")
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
