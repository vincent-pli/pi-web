import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const { DEFAULT_CWD_NAME, defaultCwdPath, defaultCwdRoot, ensureDefaultCwd, ensureDefaultCwdRoot, ensureDirectoryExists, isUnderDefaultCwdRoot } =
  await createJiti(import.meta.url).import("./default-cwd.ts");

test("places the workspace under ~/files, by its own name", () => {
  const home = path.join(os.tmpdir(), "pi-web-home");
  assert.equal(DEFAULT_CWD_NAME, "工作区");
  assert.equal(defaultCwdPath(home), path.join(home, "files", "工作区"));
});

test("names the work directory the dated default folders live in", () => {
  const home = path.join(os.tmpdir(), "pi-web-home");
  assert.equal(defaultCwdRoot(home), path.join(home, "files"));
});

test("ensureDefaultCwdRoot creates the work directory, idempotently", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-home-ensure-"));
  try {
    const root = ensureDefaultCwdRoot(home);
    assert.equal(root, path.join(home, "files"));
    assert.ok(fs.statSync(root).isDirectory());
    // A second run over an existing directory is a no-op, not an error.
    assert.equal(ensureDefaultCwdRoot(home), root);
    assert.ok(fs.statSync(root).isDirectory());
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("ensureDefaultCwd creates the workspace and its work directory, idempotently", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-home-ensure-"));
  try {
    const workspace = ensureDefaultCwd(home);
    assert.equal(workspace, path.join(home, "files", "工作区"));
    assert.ok(fs.statSync(workspace).isDirectory());
    // The work directory comes with it (a fresh home had neither).
    assert.ok(fs.statSync(path.join(home, "files")).isDirectory());
    // A second run over an existing workspace is a no-op, not an error.
    assert.equal(ensureDefaultCwd(home), workspace);
    assert.ok(fs.statSync(workspace).isDirectory());
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("isUnderDefaultCwdRoot tells work-directory paths from the rest", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-home-under-")));
  const root = path.join(home, "files");
  const outside = path.join(home, "elsewhere");
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(path.join(root, "project"), { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  try {
    assert.equal(isUnderDefaultCwdRoot(root, home), true);
    assert.equal(isUnderDefaultCwdRoot(path.join(root, "project"), home), true);
    assert.equal(isUnderDefaultCwdRoot(outside, home), false);
    // A sibling whose name only starts like the root is outside.
    fs.mkdirSync(path.join(home, "files-2"), { recursive: true });
    assert.equal(isUnderDefaultCwdRoot(path.join(home, "files-2"), home), false);
    // A link into the work directory is under it, as a link out of it is not.
    fs.symlinkSync(path.join(root, "project"), path.join(outside, "in"));
    assert.equal(isUnderDefaultCwdRoot(path.join(outside, "in"), home), true);
    fs.symlinkSync(outside, path.join(root, "out"));
    assert.equal(isUnderDefaultCwdRoot(path.join(root, "out"), home), false);
    // The work directory's own path does not need to exist yet.
    const missingHome = path.join(home, "no-files-yet");
    assert.equal(isUnderDefaultCwdRoot(path.join(missingHome, "files", "x"), missingHome), true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("ensureDirectoryExists creates nested paths and swallows an unmakeable one", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-home-ensure-"));
  try {
    const nested = path.join(home, "a", "b", "files");
    assert.equal(ensureDirectoryExists(nested), nested);
    assert.ok(fs.statSync(nested).isDirectory());
    // A path through an existing file cannot be made: the helper swallows the
    // error and still answers the path, so the caller's own listing reports it.
    const blocked = path.join(home, "afile", "files");
    fs.writeFileSync(path.join(home, "afile"), "");
    assert.doesNotThrow(() => assert.equal(ensureDirectoryExists(blocked), blocked));
    assert.ok(!fs.existsSync(blocked));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
