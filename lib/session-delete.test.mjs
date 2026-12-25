import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-session-delete-")));
const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = path.join(base, "agent");
test.after(() => {
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  fs.rmSync(base, { recursive: true, force: true });
});

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() }, interopDefault: true });
const { deleteSessions } = await jiti.import("./session-delete.ts");
const { allowFileRoot, getAdditionalAllowedRoots, revokeFileRoot } = await jiti.import("./allowed-roots.ts");

// A session JSONL whose recorded cwd is `cwd`, under the test agent dir.
function writeSession(id, cwd) {
  const dir = path.join(process.env.PI_CODING_AGENT_DIR, "sessions", "session-delete-test");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, `${JSON.stringify({ type: "session", id, cwd, timestamp: new Date().toISOString() })}\n`);
  return file;
}

test("deleting a folder's last session revokes its project grant", async () => {
  const folder = fs.mkdtempSync(path.join(base, "project-"));
  const file = writeSession("grant-revoked", folder);
  allowFileRoot(folder);
  assert.ok(getAdditionalAllowedRoots().has(folder));
  try {
    const result = await deleteSessions(["grant-revoked"]);
    assert.deepEqual(result.deleted, ["grant-revoked"]);
    assert.ok(!fs.existsSync(file));
    // With no session left in the folder, nothing remembers it as a project,
    // so the folder can be deleted from the file panel.
    assert.ok(!getAdditionalAllowedRoots().has(folder));
  } finally {
    fs.rmSync(file, { force: true });
    revokeFileRoot(folder);
  }
});

test("a grant still referenced by another session survives the delete", async () => {
  const folder = fs.mkdtempSync(path.join(base, "shared-"));
  const first = writeSession("shared-1", folder);
  const second = writeSession("shared-2", folder);
  allowFileRoot(folder);
  try {
    const result = await deleteSessions(["shared-1"]);
    assert.deepEqual(result.deleted, ["shared-1"]);
    assert.ok(fs.existsSync(second));
    assert.ok(getAdditionalAllowedRoots().has(folder));
  } finally {
    fs.rmSync(first, { force: true });
    fs.rmSync(second, { force: true });
    revokeFileRoot(folder);
  }
});
