import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-cwd-validate-")));
fs.writeFileSync(path.join(root, "gitconfig"), "");
process.env.PI_CODING_AGENT_DIR = path.join(root, "agent");
process.env.GIT_CONFIG_NOSYSTEM = "1";
process.env.GIT_CONFIG_GLOBAL = path.join(root, "gitconfig");
process.env.XDG_CONFIG_HOME = path.join(root, "xdg");
process.env.GIT_CEILING_DIRECTORIES = root;
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const { POST } = await jiti.import("./route.ts");
const { projectIdentityKey } = await jiti.import("../../../../lib/project-identity.ts");
const { getAdditionalAllowedRoots } = await jiti.import("../../../../lib/allowed-roots.ts");

test("validated cwd responses include server-resolved project identity", async (t) => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "pi-web-cwd-validate-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));

  const response = await POST(new Request("http://localhost/api/cwd/validate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cwd }),
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    success: true,
    cwd,
    projectRoot: cwd,
    projectKey: projectIdentityKey(cwd),
  });
});

async function validate(cwd) {
  const response = await POST(new Request("http://localhost/api/cwd/validate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cwd }),
  }));
  return { status: response.status, body: await response.json() };
}

test("only a folder that is not there gets the typed missing answer (#1879)", async (t) => {
  const base = await mkdtemp(path.join(os.tmpdir(), "pi-web-cwd-validate-"));
  t.after(async () => {
    await chmod(path.join(base, "locked"), 0o755).catch(() => {});
    await rm(base, { recursive: true, force: true });
  });
  const gone = path.join(base, "gone");
  assert.deepEqual(await validate(gone), {
    status: 400,
    body: { error: `Directory does not exist: ${gone}`, reason: "cwd-missing", cwd: gone },
  });

  // A folder the server cannot look into is not "gone": the page keeps it.
  if (process.platform === "win32" || process.getuid?.() === 0) return;
  const locked = path.join(base, "locked");
  await mkdir(path.join(locked, "inside"), { recursive: true });
  await chmod(locked, 0o000);
  const { status, body } = await validate(path.join(locked, "inside"));
  assert.equal(status, 400);
  assert.equal(body.reason, undefined);
  assert.match(body.error, /EACCES/);
});

test("on Windows, a ~\\ path is the folder under home, not under the server's cwd", { skip: process.platform !== "win32" }, async (t) => {
  const inside = await mkdtemp(path.join(os.homedir(), ".pi-web-cwd-validate-"));
  t.after(() => rm(inside, { recursive: true, force: true }));

  const { status, body } = await validate(`~\\${path.basename(inside)}`);
  assert.equal(status, 200);
  assert.equal(body.cwd, inside);
});

test("a folder under the work directory validates without an extra grant", async () => {
  const previousHome = process.env.HOME;
  const fakeHome = fs.realpathSync(fs.mkdtempSync(path.join(root, "home-")));
  const project = path.join(fakeHome, "files", "first-project");
  fs.mkdirSync(project, { recursive: true });
  process.env.HOME = fakeHome;
  try {
    const { status, body } = await validate(project);
    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.equal(body.cwd, project);
    assert.equal(body.projectRoot, project);
    // Browsing stays covered by the permanent work root; a per-folder grant
    // would outlive the folder's sessions and block deleting the folder.
    assert.ok(!getAdditionalAllowedRoots().has(project));
  } finally {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
  }
});

test("a folder outside the work directory keeps its grant", async () => {
  const outside = path.join(root, "outside-project");
  fs.mkdirSync(outside, { recursive: true });
  const { status } = await validate(outside);
  assert.equal(status, 200);
  assert.ok(getAdditionalAllowedRoots().has(outside));
});
