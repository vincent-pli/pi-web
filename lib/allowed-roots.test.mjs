import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createJiti } from "jiti";

const { allowFileRoot, getAdditionalAllowedRoots, normalizeSlashes, revokeFileRoot } =
  await createJiti(import.meta.url).import("./allowed-roots.ts");

test("allowFileRoot grants a root for browsing", () => {
  try {
    allowFileRoot("/srv/project");
    assert.ok(getAdditionalAllowedRoots().has("/srv/project"));
  } finally {
    revokeFileRoot("/srv/project");
  }
});

test("revokeFileRoot undoes the grant, including backslash-spelled roots", () => {
  const root = "C:\\proj\\x";
  try {
    allowFileRoot(root);
    const normalized = normalizeSlashes(root);
    assert.ok(getAdditionalAllowedRoots().has(normalized));
    // The revocation may arrive spelled the way the grant was made.
    revokeFileRoot(root);
    assert.ok(!getAdditionalAllowedRoots().has(normalized));
  } finally {
    revokeFileRoot(root);
  }
});

test("revokeFileRoot keeps the live roots cache in step", () => {
  globalThis.__piAllowedRootsCache = { roots: new Set(), expiresAt: Date.now() + 5000 };
  try {
    allowFileRoot("/srv/cached");
    assert.ok(globalThis.__piAllowedRootsCache.roots.has("/srv/cached"));
    revokeFileRoot("/srv/cached");
    assert.ok(!globalThis.__piAllowedRootsCache.roots.has("/srv/cached"));
    assert.ok(!getAdditionalAllowedRoots().has("/srv/cached"));
  } finally {
    globalThis.__piAllowedRootsCache = undefined;
  }
});

test("revokeFileRoot is a no-op for empty or never-granted roots", () => {
  assert.doesNotThrow(() => revokeFileRoot(""));
  assert.doesNotThrow(() => revokeFileRoot("/never/granted"));
  assert.equal(getAdditionalAllowedRoots().size, 0);
});

test("a folder a session never had is not granted under the work directory", () => {
  // A cwd under the permanent work root is already browsable; a grant there
  // would outlive a location the user never opened as a project and block
  // deleting the folder.
  for (const site of [
    new URL("../app/api/cwd/validate/route.ts", import.meta.url),
    new URL("../app/api/worktrees/route.ts", import.meta.url),
  ]) {
    const source = readFileSync(site, "utf8");
    assert.match(source, /if \(!isUnderDefaultCwdRoot\([^)]+\)\) allowFileRoot\(/, `${site.pathname} gates its grant`);
  }
});

test("a session's folder is granted the moment the session exists", () => {
  // The folder of a session not on disk yet must already read as a project, or
  // the file panel deletes it out from under the live session. The grant is
  // safe because deleteSessions() revokes it when the last session in the
  // folder goes.
  for (const site of [
    new URL("../app/api/agent/new/route.ts", import.meta.url),
    new URL("../app/api/sessions/[id]/fork/route.ts", import.meta.url),
  ]) {
    const source = readFileSync(site, "utf8");
    assert.match(source, /\n\s+allowFileRoot\(cwd\);/, `${site.pathname} grants unconditionally`);
  }
});
