import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

// The explorer's folder creation: its first-run behavior (the work directory
// made by its first folder) and the refusals the route test covers through
// the allow-list, here straight on the function with an injected work root.
const jiti = createJiti(import.meta.url);
const { createDirectory, FileManageError } = await jiti.import("./file-manage.ts");

async function statusOf(promise) {
  try {
    await promise;
    return 200;
  } catch (error) {
    assert.ok(error instanceof FileManageError, `expected a FileManageError, got ${error}`);
    return error.status;
  }
}

test("the work directory is created by its first folder", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-file-manage-"));
  try {
    const workRoot = path.join(base, "files"); // not there yet: the first run
    const roots = new Set([workRoot]);
    const target = await createDirectory(workRoot, "project-a", roots, workRoot);
    assert.equal(target, path.join(workRoot, "project-a"));
    assert.ok(fs.statSync(target).isDirectory());
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("a missing parent that is not the work root is still a 404", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-file-manage-"));
  try {
    const workRoot = path.join(base, "files");
    fs.mkdirSync(workRoot);
    const missing = path.join(base, "elsewhere");
    assert.equal(await statusOf(createDirectory(missing, "x", new Set([missing]), workRoot)), 404);
    assert.ok(!fs.existsSync(missing));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("refuses a duplicate, and the names it always refused", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-file-manage-"));
  try {
    const workRoot = path.join(base, "files");
    fs.mkdirSync(workRoot);
    const roots = new Set([workRoot]);
    assert.equal(await statusOf(createDirectory(workRoot, "a", roots, workRoot)), 200);
    assert.equal(await statusOf(createDirectory(workRoot, "a", roots, workRoot)), 409);
    assert.equal(await statusOf(createDirectory(workRoot, ".git", roots, workRoot)), 400);
    assert.equal(await statusOf(createDirectory(workRoot, "a/b", roots, workRoot)), 400);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
