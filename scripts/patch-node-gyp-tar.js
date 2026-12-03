#!/usr/bin/env node
"use strict";

// node-gyp 12.4.0 (and 13.x) passes tar.extract({strip, cwd, filter, onwarn}) with no
// `file` into stream.pipeline. tar 7 returns a stream for that call. tar 8 returns a
// promise and then throws "extract needs input or file", so pipeline fails with
// ERR_MISSING_ARGS. This path runs when node-gyp downloads Node headers. GHSA-98v3-7xjr-fg83
// is fixed only in tar 8, and tar 7.5.21–7.5.24 have the same path-reservations.js, so the
// old 7.5.22 pin cannot close the alert. Write the download to a temp file and extract with
// `file`, the same call the --tarball path already uses.

const fs = require("fs");
const path = require("path");

const installJs = path.join(__dirname, "..", "node_modules", "node-gyp", "lib", "install.js");

const from = `            await pipeline(
              res.body,
              // content checksum
              new ShaSum((_, checksum) => {
                const filename = path.basename(release.tarballUrl).trim()
                contentShasums[filename] = checksum
                log.verbose('content checksum', filename, checksum)
              }),
              tar.extract({
                strip: 1,
                cwd: tarExtractDir,
                filter: isValid,
                onwarn
              })
            )
`;
const to = `            const downloadedTar = \`\${tarExtractDir}.tgz\`
            try {
              await pipeline(
                res.body,
                // content checksum
                new ShaSum((_, checksum) => {
                  const filename = path.basename(release.tarballUrl).trim()
                  contentShasums[filename] = checksum
                  log.verbose('content checksum', filename, checksum)
                }),
                createWriteStream(downloadedTar)
              )
              await tar.extract({
                file: downloadedTar,
                strip: 1,
                cwd: tarExtractDir,
                filter: isValid,
                onwarn
              })
            } finally {
              await fs.rm(downloadedTar, { force: true })
            }
`;

if (!fs.existsSync(installJs)) {
  process.exit(0);
}

const src = fs.readFileSync(installJs, "utf8");
if (src.includes(to)) {
  process.exit(0);
}
if (!src.includes(from)) {
  console.error(
    "scripts/patch-node-gyp-tar.js: node-gyp lib/install.js does not contain the expected tar.extract pipeline. Refusing to no-op."
  );
  process.exit(1);
}
fs.writeFileSync(installJs, src.replace(from, to));
console.log(
  "patched node-gyp lib/install.js to extract a downloaded tarball from a temp file (tar 8)"
);
