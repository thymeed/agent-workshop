# Claude Code parser decisions (unit 2)

My decisions for `lib/claude-code-parse.js`. Read before changing the parser or the ingest that feeds it.

- Notification dedupe key = JSON.stringify([toolUseId,status,subagentTokens,toolUses,durationMs]).
- WebFetch URLs host+path only, http/https allowlist.
- Model rank own 4 > resolvedModel 3 > call model 2 > meta 1.
- Spawn row falls back to `worker` when no model is known (ingest feeds the PARENT file before child files).
- Remember-first-family per child.
- `pickedEffortModel` is never used.
- An assistant line carries a top-level `effort` next to `message`; it counts only if it is 1-12 lower-case letters and the line has a real model: any name, also one the app does not know, but not a missing or blank one, a placeholder or a bracketed marker such as `<synthetic>`. Its rows carry it as `effort`, and `state.roleModels.effort` keeps each role's newest by the line's timestamp (files are not read in time order; on a tie the later-read line wins, and a line without a timestamp counts only until one with a timestamp has). A row built from a line without a usable timestamp carries `untimed: true` (its `ts` is the time it was read); other rows have no such key, and the chip's order rule uses it. `state.roleModels.own` (the role's model) follows the same rule, with its own times.
- Per-`message.id` usage is a running maximum on purpose.
- Each usage row carries `promptTokens`: the request's whole prompt, in + cacheRead + cacheWrite of that `message.id`'s running maxima, so a request's later output-only rows carry the same size (the Haiku long tier is per request).
- `parseMeta()` strings and `parseTaskNotification().status` are raw on purpose.
- Rows carry ids with invisible/bidi characters stripped while `state` keeps raw ids, so match on row ids, never raw transcript ids.
- A `Bash` row's `activity.detail` is its own `description` (if it is a string with visible text), else a preview of its `command`. Both are cleaned in this order: invisible characters dropped, then `redactString` (`lib/redact.js`) on the whole raw text, and only then folded and cut to 72. Redaction runs before any slice, tag strip, whitespace fold or cut, because each of those can split a key (a stripped `<a>` becomes a space) or shorten it below a rule's minimum length; ingest already bounds the input per poll. Lines continued with a backslash are joined before redaction, and the preview is the first line only, so a heredoc body is never shown. From the start of a folder path on this machine to the end of its shell word (quoted parts included) becomes `[path]` before the cut, and a URL is reduced as a tool URL is. No new secret detector: what `redactString` misses can show.
