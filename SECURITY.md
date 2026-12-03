# Security policy

## Supported versions

Only the latest release on `master` is supported. There are no backports.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting on this repository
(**Security → Report a vulnerability**). Please do not open a public issue for
anything exploitable.

Include the version or commit, what you did, what happened, and what you expected.
A proof of concept helps. You will get an acknowledgement, and credit in the fix
notes unless you ask otherwise.

## Design posture

The dashboard reads Cursor agent transcripts from disk and renders them. It has no
server component, no telemetry, and no outbound network calls.

- **Zero runtime dependencies.** `dependencies` is empty. The bridge is Node
  standard library only, so the shipped app's supply chain is Electron plus code in
  this repository.
- **Localhost only.** The bridge binds loopback. Requests are rejected unless the
  socket address is loopback, the `Host` header names localhost/loopback, and any
  `Origin` is `http(s)` on the bridge's own port. `Origin: null` is rejected. There
  is no `Access-Control-Allow-Origin: *`.
- **State-changing routes are POST-only and guarded.** `/api/select`,
  `/api/snooze`, and `/api/history/clear` require the `X-Cursor-Bridge: 1` header
  plus `Sec-Fetch-Site: same-origin`/`none` or a valid localhost `Origin`. This
  blocks cross-site simple requests (a cross-site `<img>` cannot set a custom
  header).
- **Secrets are redacted before write.** The local event log runs strings through
  pattern matching for API keys, tokens, passwords, bearer headers, and private key
  blocks before persisting.
- **Long random strings are redacted.** A run of 32 or more base64 or hex characters that
  holds both a letter and a digit is masked, except exactly 40 or 64 hex characters (commit
  hashes), exactly 32 hex characters (a UUID without hyphens), and a run followed by a file
  extension.
- **Cursor command text is redacted before display.** A Shell or AwaitShell command
  shown in a Live row or the Session Log goes through the same redactor first, then is
  cut to 80 characters. The check is best effort.
- **Event log is local and short-lived.** It lives in the OS app-data profile, never
  the repository, is mode `0o600` in a `0o700` directory on POSIX, and entries older
  than 30 days are pruned on start.
- **Claude Code command previews are redacted before display.** A Bash call with no
  description shows the first line of its command, after the same redactor, with local
  folder paths hidden, cut to 72 characters. The check is best effort: a secret in a
  format the redactor does not know shows there, and so can part of a folder name with a
  space in a path that is neither quoted nor escaped.
- **Alerts carry no content.** Desktop and in-app alerts include agent name and
  status only — never prompt text, file paths, or file contents.
- **Electron renderer is locked down.** `nodeIntegration: false`,
  `contextIsolation: true`, `sandbox: true`.

## Accepted risks

These are deliberate and known, not defects:

- **No authentication on the bridge.** Any process or user already on your machine
  can reach `127.0.0.1:3847` and read events or switch projects. The loopback bind
  and origin checks defend against _other websites_, not against local code. Do not
  run the bridge on a shared or untrusted machine.
- **Redaction is best-effort.** It matches known credential shapes. A secret in an
  unrecognized format can still be written to the local event log, and it can still
  show in a Cursor Shell command row. Known cases that may leak:
  - The `freemius-secret-key`, `hashicorp-tf-password`, `kubernetes-secret-yaml` and
    `nuget-config-password` rules from gitleaks are not applied. gitleaks runs them
    only on certain file types, and the text redacted here has no file path.
  - The gitleaks `curl-auth-header` and `curl-auth-user` rules are not applied: both
    are too slow on large input. The dashboard's own `curl -u` and header rules cover
    the common forms, but not all of them. A quoted password after a user name (`-u user:"pass"`, `-u user:'pass'`,
    `-u "user":"pass"`) can leak. So can the token in `Authorization: Api-Token <token>`,
    whether it is in a `curl` `-H` argument (double or single quotes), a `--header=`
    argument or a plain header line. `X-Key:` and `Key:` headers are caught only when
    the value looks random.
- **Builds are unsigned.** No code-signing certificate is configured, so Windows
  and macOS will warn on first launch. Verify the artifact hash if that matters to
  you.
- **Transcript trust.** Transcript JSONL under `~/.cursor/projects/` is parsed and
  rendered. Malicious content there is treated as data; the dashboard does not
  execute it, but it is rendered in the activity preview.
