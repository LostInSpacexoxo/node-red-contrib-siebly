const { execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const pkg = require("../package.json");

const directory = mkdtempSync(join(tmpdir(), "siebly-check-"));
const expected = [
  "LICENSE",
  "README.md",
  "package.json",
  "dist/siebly.js",
  "dist/siebly.html",
  "dist/orders.js",
  "dist/safety.js",
  "dist/venues.js",
];
const sensitive = [
  /\/(?:workspace|home|Users)\/|[a-z]:[\\/]Users[\\/]|codex-runs|\.npmrc/i,
  /-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|npm_|sk_live_|AKIA)[\w-]{12,}/,
  /(?:api[_-]?(?:secret|key)|password|passphrase|private[_-]?key|token)["']?\s*[:=]\s*["'][^"'\n]{6,}["']/i,
  /\b0x[a-f0-9]{64}\b|https?:\/\/[^\s/]+:[^\s/]+@/i,
];
function run(cmd, args, cwd = directory) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
}
try {
  run(
    "npm",
    ["pack", "--silent", "--pack-destination", directory],
    process.cwd(),
  );
  const archive = join(directory, pkg.name + "-" + pkg.version + ".tgz");
  const entries = run("tar", ["-tzf", archive]).trim().split("\n");
  assert.deepEqual(
    entries.sort(),
    expected.map((name) => "package/" + name).sort(),
  );
  for (const file of entries) {
    const text = run("tar", ["-xOzf", archive, file]);
    assert.ok(
      !sensitive.some((pattern) => pattern.test(text)),
      "Potential secret or private path in " + file,
    );
  }
  console.log(
    "PASS tarball contents and secret/path scan (" + entries.length + " files)",
  );
  writeFileSync(
    join(directory, "package.json"),
    JSON.stringify({ private: true }),
  );
  run("npm", [
    "install",
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
    archive,
  ]);
  run(process.execPath, [
    "-e",
    `
 const assert=require('node:assert/strict')
 const pkg=require('node-red-contrib-siebly/package.json')
 assert.equal(pkg.version,'0.1.0')
 assert.ok(!pkg.scripts.postinstall)
 const entry=pkg['node-red'].nodes.siebly
 const nodes=[]
 require('node-red-contrib-siebly/'+entry)({nodes:{registerType(name){nodes.push(name)}}})
 assert.deepEqual(nodes.sort(),['siebly book','siebly cancel','siebly order','siebly quote','siebly trades'])
 `,
  ]);
  console.log("PASS isolated install and registration of five nodes");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
