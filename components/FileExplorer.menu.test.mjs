import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createJiti } from "jiti";

// The tree row's ⋯ menu is built by a pure function (buildEntryMenuItems), so
// its rules are tested without a DOM: the order of the entries, who gets a
// "New session here", and how the inline edits and the delete are wired.
const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const { buildEntryMenuItems } = await jiti.import("./FileExplorer.tsx");
const { enLocale } = await jiti.import("@/lib/i18n/messages/en.ts");
const { translateMessage } = await jiti.import("@/lib/i18n/format.ts");

const t = (key, params) => translateMessage("en", key, { en: enLocale.messages }, params);

const folder = { name: "project-a", fullPath: "/home/me/files/project-a", isDir: true, size: 0, loaded: true };
const file = { name: "notes.txt", fullPath: "/home/me/files/notes.txt", isDir: false, size: 1, loaded: true };

function options(overrides = {}) {
  return {
    t,
    cwd: "/home/me/files",
    startRename: () => {},
    startCreateFolder: () => {},
    deleteEntry: () => {},
    ...overrides,
  };
}

const ids = (items) => items.filter((item) => item.type === "item").map((item) => item.id);
const byId = (items) => Object.fromEntries(items.filter((item) => item.type === "item").map((item) => [item.id, item]));

test("a folder row leads with New session here when the sidebar wires it", () => {
  const calls = [];
  const items = buildEntryMenuItems(folder, options({
    onAtMention: () => {},
    onNewSessionInFolder: (path) => calls.push(path),
  }));
  assert.equal(items[0].id, "new-session");
  assert.equal(items[0].label, "New session here");
  items[0].onSelect({ shiftKey: false, keepOpen: () => {} });
  assert.deepEqual(calls, [folder.fullPath]);
});

test("file rows, and a sidebar without the wiring, show no New session here", () => {
  assert.ok(!ids(buildEntryMenuItems(file, options({ onNewSessionInFolder: () => {} }))).includes("new-session"));
  assert.ok(!ids(buildEntryMenuItems(folder, options({ onAtMention: () => {} }))).includes("new-session"));
});

test("a folder row's uploads sit after New session here and pass the row and kind", () => {
  const calls = [];
  const items = buildEntryMenuItems(folder, options({
    onNewSessionInFolder: () => {},
    onUploadHere: (node, kind) => calls.push([node.fullPath, kind]),
  }));
  // Right after the session's, before the mention: files into the folder are
  // the folder's own.
  assert.deepEqual(ids(items).slice(0, 3), ["new-session", "upload-files", "upload-folder"]);
  const by = byId(items);
  by["upload-files"].onSelect({ shiftKey: false, keepOpen: () => {} });
  by["upload-folder"].onSelect({ shiftKey: false, keepOpen: () => {} });
  assert.deepEqual(calls, [[folder.fullPath, "files"], [folder.fullPath, "folder"]]);
});

test("file rows, and a row without the wiring, show no uploads", () => {
  assert.ok(!ids(buildEntryMenuItems(file, options({ onUploadHere: () => {} }))).includes("upload-files"));
  assert.ok(!ids(buildEntryMenuItems(folder, options({ onAtMention: () => {} }))).includes("upload-files"));
});

test("the folder menu keeps its order, Delete last in red", () => {
  const items = buildEntryMenuItems(folder, options({
    onAtMention: () => {},
    onNewSessionInFolder: () => {},
  }));
  assert.deepEqual(ids(items), ["new-session", "mention", "rename", "new-folder", "delete"]);
  assert.equal(items.at(-1).id, "delete");
  assert.equal(items.at(-1).danger, true);
});

test("a file row's menu: mention, download, rename, delete", () => {
  const items = buildEntryMenuItems(file, options({ onAtMention: () => {} }));
  assert.deepEqual(ids(items), ["mention", "download", "rename", "delete"]);
});

test("a bare folder row (no mention, no session wiring) is just the edits and Delete", () => {
  assert.deepEqual(ids(buildEntryMenuItems(folder, options())), ["rename", "new-folder", "delete"]);
});

test("rename and New folder hand the row to the explorer's inline edits", () => {
  const renamed = [];
  const created = [];
  const items = buildEntryMenuItems(folder, options({
    startRename: (node) => renamed.push(node.fullPath),
    startCreateFolder: (node) => created.push(node.fullPath),
  }));
  const itemsById = byId(items);
  itemsById.rename.onSelect({ shiftKey: false, keepOpen: () => {} });
  itemsById["new-folder"].onSelect({ shiftKey: false, keepOpen: () => {} });
  assert.deepEqual(renamed, [folder.fullPath]);
  assert.deepEqual(created, [folder.fullPath]);
});

test("the mention is relative to the explorer's cwd, not the tree root", () => {
  // A session inside the work directory: the tree root is ~/files, but the
  // mention follows the session's cwd.
  const sub = { name: "sub", fullPath: "/home/me/files/project-a/sub", isDir: true, size: 0, loaded: true };
  const mentioned = [];
  const items = buildEntryMenuItems(sub, options({
    cwd: "/home/me/files/project-a",
    onAtMention: (relativePath, isDir) => mentioned.push([relativePath, isDir]),
  }));
  byId(items).mention.onSelect({ shiftKey: false, keepOpen: () => {} });
  assert.deepEqual(mentioned, [["sub", true]]);
});

test("Delete forwards the activation to the explorer's delete (Shift skips the question)", () => {
  const calls = [];
  const items = buildEntryMenuItems(folder, options({
    deleteEntry: (node, event) => calls.push({ node: node.fullPath, shiftKey: event.shiftKey, keepOpen: typeof event.keepOpen }),
  }));
  const deleteItem = items.at(-1);
  deleteItem.onSelect({ shiftKey: false, keepOpen: () => {} });
  deleteItem.onSelect({ shiftKey: true, keepOpen: () => {} });
  assert.deepEqual(calls, [
    { node: folder.fullPath, shiftKey: false, keepOpen: "function" },
    { node: folder.fullPath, shiftKey: true, keepOpen: "function" },
  ]);
});

test("the delete question upgrades in place for a session cascade or a project", () => {
  // The server's two-step answers (409 with `sessions` / `project`) upgrade the
  // open question; the confirm passes the matching flag back down.
  const source = readFileSync(new URL("./FileExplorer.tsx", import.meta.url), "utf8");
  assert.match(source, /if \(failure instanceof FolderHasProjectError && !confirmProject\)/);
  assert.match(source, /\{ \.\.\.current, cascadeProject: true, deleting: false \}/);
  assert.match(source, /t\("files\.deleteFolderProjectHeading", \{ name: menu\.node\.name \}\)/);
  assert.match(source, /\? "files\.deleteFolderProjectNote"/);
  assert.match(source, /deleteNode\(node, cascadeSessions !== undefined, cascadeProject !== undefined\)/);
});

test("a successful delete reports the cascaded session ids to the sidebar", () => {
  const source = readFileSync(new URL("./FileExplorer.tsx", import.meta.url), "utf8");
  assert.match(source, /onEntryDeleted\?\.\(node\.fullPath, deletedSessions\)/);
});
