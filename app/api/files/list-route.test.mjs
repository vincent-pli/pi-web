import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { NextRequest } from "next/server.js";
import { createJiti } from "jiti";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-files-route-")));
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
const { GET } = await jiti.import("./[...path]/route.ts");
const { allowFileRoot } = await jiti.import("../../../lib/allowed-roots.ts");
allowFileRoot(root);

function write(filePath, content = "") {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

function request(filePath, type) {
  const segments = filePath.replace(/\\/g, "/").split("/").filter(Boolean);
  return GET(
    new NextRequest(`http://localhost/api/files/x?type=${type}`),
    { params: Promise.resolve({ path: segments }) },
  );
}

async function listNames(dir) {
  const response = await request(dir, "list");
  assert.equal(response.status, 200);
  const { entries } = await response.json();
  return entries.map((entry) => entry.name);
}

test("lists a tracked build/ in a Git work tree and hides what it ignores", async () => {
  const repo = path.join(root, "repo");
  write(path.join(repo, ".gitignore"), "dist/\n");
  write(path.join(repo, "build/index.js"));
  write(path.join(repo, "dist/bundle.js"), "bundle");
  write(path.join(repo, "src/main.ts"));
  execFileSync("git", ["-C", repo, "init", "-q"]);
  execFileSync("git", ["-C", repo, "add", ".gitignore", "build", "src"]);

  assert.deepEqual(await listNames(repo), ["build", "src", ".gitignore"]);

  // Visibility only: an ignored file is still readable by its path.
  const read = await request(path.join(repo, "dist/bundle.js"), "read");
  assert.equal(read.status, 200);
  assert.equal((await read.json()).content, "bundle");
});

test("keeps the name list for a directory outside Git", async () => {
  const plain = path.join(root, "plain");
  write(path.join(plain, "build/index.js"));
  write(path.join(plain, "node_modules/pkg/index.js"));
  write(path.join(plain, "src/main.ts"));

  assert.deepEqual(await listNames(plain), ["src"]);
});

test("hidden=1 also lists ignored and name-list entries with their reason, never .git", async () => {
  const repo = path.join(root, "repo-hidden");
  write(path.join(repo, ".gitignore"), "dist/\n");
  write(path.join(repo, "dist/bundle.js"));
  write(path.join(repo, "src/main.ts"));
  execFileSync("git", ["-C", repo, "init", "-q"]);
  execFileSync("git", ["-C", repo, "add", ".gitignore", "src"]);

  const response = await request(repo, "list&hidden=1");
  assert.equal(response.status, 200);
  const { entries } = await response.json();
  assert.deepEqual(
    entries.map(({ name, hidden }) => ({ name, hidden })),
    [
      { name: "dist", hidden: "ignored" },
      { name: "src", hidden: undefined },
      { name: ".gitignore", hidden: undefined },
    ],
  );

  const plain = path.join(root, "plain-hidden");
  write(path.join(plain, "node_modules/pkg/index.js"));
  write(path.join(plain, "src/main.ts"));
  const plainResponse = await request(plain, "list&hidden=1");
  const plainEntries = (await plainResponse.json()).entries;
  assert.deepEqual(
    plainEntries.map(({ name, hidden }) => ({ name, hidden })),
    [{ name: "node_modules", hidden: "excluded" }, { name: "src", hidden: undefined }],
  );
});

test("the work directory is created on its first listing (first run)", async () => {
  // Point homedir() at a throwaway home so the route's default root is a
  // temp path, and drop the allowed-roots cache so it recomputes under it.
  const previousHome = process.env.HOME;
  const fakeHome = fs.realpathSync(fs.mkdtempSync(path.join(root, "home-")));
  const workRoot = path.join(fakeHome, "files");
  process.env.HOME = fakeHome;
  globalThis.__piAllowedRootsCache = undefined;
  try {
    assert.ok(!fs.existsSync(workRoot));
    const response = await request(workRoot, "list");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { entries: [], path: workRoot });
    assert.ok(fs.statSync(workRoot).isDirectory());
    // A second listing is a plain (now-existing) directory listing.
    const again = await request(workRoot, "list");
    assert.equal(again.status, 200);
    assert.deepEqual((await again.json()).entries, []);
  } finally {
    globalThis.__piAllowedRootsCache = undefined;
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
  }
});

test("the workspace is created on its first listing (simple-mode first run)", async () => {
  // The simple-mode panel roots at the workspace (~/files/工作区); a fresh home
  // has it missing, so the first listing makes it, as with the work directory.
  const previousHome = process.env.HOME;
  const fakeHome = fs.realpathSync(fs.mkdtempSync(path.join(root, "home-ws-")));
  const workspace = path.join(fakeHome, "files", "工作区");
  process.env.HOME = fakeHome;
  globalThis.__piAllowedRootsCache = undefined;
  try {
    assert.ok(!fs.existsSync(workspace));
    const response = await request(workspace, "list");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { entries: [], path: workspace });
    assert.ok(fs.statSync(workspace).isDirectory());
    // The work directory comes with it.
    assert.ok(fs.statSync(path.join(fakeHome, "files")).isDirectory());
    // A second listing is a plain (now-existing) directory listing.
    const again = await request(workspace, "list");
    assert.equal(again.status, 200);
    assert.deepEqual((await again.json()).entries, []);
  } finally {
    globalThis.__piAllowedRootsCache = undefined;
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
  }
});
