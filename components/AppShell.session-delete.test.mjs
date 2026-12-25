import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");

function handleSessionDeletedBody() {
  const start = source.indexOf("  const handleSessionDeleted = useCallback");
  const end = source.indexOf("  const handleOpenFile = useCallback", start);
  assert.notEqual(start, -1, "handleSessionDeleted callback not found");
  assert.notEqual(end, -1, "handleOpenFile callback not found after handleSessionDeleted");
  return source.slice(start, end);
}

// Runs the actual callback in a vm sandbox. `capturedSelectedSession` models
// the stale state the closure captured at the delete click; `active` is what
// the render-synced ref holds when the DELETE finally completes.
function runHandleSessionDeleted(capturedSelectedSession, active, fallbackCwd) {
  const state = {
    setSelectedSession: [],
    setNewSessionCwd: [],
    newSessionDraftId: null,
    sessionKey: 0,
    routerReplaced: null,
    refreshBumped: false,
  };
  const context = vm.createContext({
    crypto: globalThis.crypto,
    window: { location: { pathname: "/", search: "" } },
    router: { replace: (url) => { state.routerReplaced = url; } },
    capturedSelectedSession,
    selectedSession: capturedSelectedSession, // the stale closure value, if the code reads it
    selectedSessionRef: { current: active },
    activeNewSessionDraftKeyRef: { current: null },
    invalidateWorkspaceRestore() {},
    clearTabOpenSession() {},
    setRefreshKey: () => { state.refreshBumped = true; },
    setNewSessionDraftId: (id) => { state.newSessionDraftId = id; },
    setSelectedSession: (value) => { state.setSelectedSession.push(value); },
    setNewSessionCwd: (value) => { state.setNewSessionCwd.push(value); },
    setSessionKey: (fn) => { state.sessionKey = fn(state.sessionKey); },
    setActiveTopPanel() {},
    useCallback: (callback) => callback,
  });
  const arg = fallbackCwd !== undefined ? `, ${JSON.stringify(fallbackCwd)}` : "";
  vm.runInContext(stripTypeScriptTypes(`${handleSessionDeletedBody()}
    handleSessionDeleted("gone-session"${arg});
  `), context);
  return state;
}

test("an extension's session end leaves the session and closes only its panel", () => {
  assert.match(source, /onSessionEnded=\{handleSessionEnded\}/);
  const start = source.indexOf("  const handleSessionEnded = useCallback");
  const end = source.indexOf("  // The Agents switcher's Delete", start);
  const state = { deleted: [], closed: [] };
  const context = vm.createContext({
    useCallback: (callback) => callback,
    handleSessionDeleted: (id) => state.deleted.push(id),
    handleCloseFileTab: (id) => state.closed.push(id),
  });
  vm.runInContext(stripTypeScriptTypes(`${source.slice(start, end)}
    handleSessionEnded("side-session");
  `), context);
  assert.deepEqual(state.deleted, ["side-session"]);
  assert.deepEqual(state.closed, ["agent:side-session"]);
});

test("a delete completing after the user navigated away keeps the new chat", () => {
  const deleting = { id: "gone-session", cwd: "/project-a", projectKey: "/project-a" };
  const navigatedTo = { id: "next-session", cwd: "/project-b", projectKey: "/project-b" };
  const state = runHandleSessionDeleted(deleting, navigatedTo);
  assert.equal(state.refreshBumped, true, "sidebar list still refreshes");
  assert.deepEqual(state.setSelectedSession, [], "selection is untouched");
  assert.deepEqual(state.setNewSessionCwd, [], "no empty composer");
  assert.equal(state.newSessionDraftId, null);
  assert.equal(state.sessionKey, 0, "chat does not remount");
  assert.equal(state.routerReplaced, null, "URL does not move");
});

test("a delete completing while the user is still on it falls back to the empty composer", () => {
  const session = { id: "gone-session", cwd: "/project-a", projectKey: "/project-a" };
  const state = runHandleSessionDeleted(session, session);
  assert.equal(state.refreshBumped, true);
  assert.deepEqual(state.setSelectedSession, [null]);
  assert.deepEqual(state.setNewSessionCwd, ["/project-a"]);
  assert.ok(state.newSessionDraftId);
  assert.equal(state.sessionKey, 1, "chat remounts as a fresh composer");
  assert.equal(state.routerReplaced, `?cwd=${encodeURIComponent("/project-a")}`);
});

test("a cascade delete lands the fresh composer in the fallback cwd, not the gone one", () => {
  const session = { id: "gone-session", cwd: "/project-a", projectKey: "/project-a" };
  const state = runHandleSessionDeleted(session, session, "/parent");
  assert.equal(state.refreshBumped, true);
  assert.deepEqual(state.setSelectedSession, [null]);
  assert.deepEqual(state.setNewSessionCwd, ["/parent"]);
  assert.equal(state.sessionKey, 1, "chat remounts as a fresh composer");
  assert.equal(state.routerReplaced, `?cwd=${encodeURIComponent("/parent")}`);
});

// Runs the actual callback in a vm sandbox; the file-tab state is empty, so
// only the cascade reconciliation (clearDraft + handleSessionDeleted per id)
// is observable.
function runHandleFileEntryDeleted(deleted, deletedSessions, active = null) {
  const state = { sessionsCleared: [], sessionsDeleted: [] };
  const start = source.indexOf("  const handleFileEntryDeleted = useCallback");
  const end = source.indexOf("  const handleOpenLinkedFile = useCallback", start);
  assert.notEqual(start, -1, "handleFileEntryDeleted callback not found");
  assert.notEqual(end, -1, "handleOpenLinkedFile callback not found after handleFileEntryDeleted");
  const context = vm.createContext({
    dropFileDrafts() {},
    movedFilePath: () => null,
    dropDeletedFileTabs: (tabs) => tabs,
    fileTabs: [],
    panelStripIds: [],
    panelTabAfterClosing: () => null,
    setFileTabs() {},
    setActiveFileTabId() {},
    setRightPanelOpen() {},
    fileWorkspaceStatesRef: { current: new Map() },
    getFileDirectory: (p) => p.slice(0, p.lastIndexOf("/")),
    selectedSessionRef: { current: active },
    clearDraft: (id) => state.sessionsCleared.push(id),
    handleSessionDeleted: (id, fallback) => state.sessionsDeleted.push([id, fallback]),
    useCallback: (callback) => callback,
  });
  vm.runInContext(stripTypeScriptTypes(`${source.slice(start, end)}
    handleFileEntryDeleted(${JSON.stringify(deleted)}, ${JSON.stringify(deletedSessions)});
  `), context);
  return state;
}

test("a folder delete that cascaded over sessions reconciles each into the folder's parent", () => {
  const state = runHandleFileEntryDeleted("/home/me/files/gone", ["a", "b"]);
  assert.deepEqual(state.sessionsCleared, ["a", "b"]);
  assert.deepEqual(state.sessionsDeleted, [["a", "/home/me/files"], ["b", "/home/me/files"]]);
});

test("a delete without a cascade reconciles no sessions", () => {
  const state = runHandleFileEntryDeleted("/home/me/files/notes.txt", []);
  assert.deepEqual(state.sessionsCleared, []);
  assert.deepEqual(state.sessionsDeleted, []);
});

test("a cascade delete of the viewed session's folder clears it into the parent", () => {
  const state = runHandleFileEntryDeleted("/home/me/files/gone", ["a"], { id: "a", cwd: "/home/me/files/gone" });
  assert.deepEqual(state.sessionsCleared, ["a"]);
  assert.deepEqual(state.sessionsDeleted, [["a", "/home/me/files"]]);
});

test("the viewed session's cwd vanishing with the folder clears it even when unreported", () => {
  const state = runHandleFileEntryDeleted("/home/me/files/gone", [], { id: "orphan", cwd: "/home/me/files/gone" });
  assert.deepEqual(state.sessionsCleared, ["orphan"]);
  assert.deepEqual(state.sessionsDeleted, [["orphan", "/home/me/files"]]);
});

test("a sibling folder's session is left alone by the cascade", () => {
  const state = runHandleFileEntryDeleted("/home/me/files/gone", [], { id: "other", cwd: "/home/me/files/gone2" });
  assert.deepEqual(state.sessionsCleared, []);
  assert.deepEqual(state.sessionsDeleted, []);
});

test("a side chat's stored draft goes only once its delete succeeded", async () => {
  const start = source.indexOf("  const handleDeleteFamilyMember = useCallback");
  const end = source.indexOf("\n  }, [", start);
  assert.notEqual(start, -1, "handleDeleteFamilyMember callback not found");
  for (const refusal of [null, { error: "HTTP 500" }]) {
    const cleared = [];
    const context = vm.createContext({
      useCallback: (callback) => callback,
      deleteFamilyMember: async () => refusal,
      clearDraft: (id) => cleared.push(id),
      handleCloseFileTab() {},
      selectedSessionRef: { current: null },
      handleSelectSession() {},
      setRefreshKey() {},
      handleSessionDeleted() {},
    });
    const handleDeleteFamilyMember = vm.runInContext(stripTypeScriptTypes(`${source.slice(start, end)}\n  }, []);\nhandleDeleteFamilyMember`), context);
    const error = await handleDeleteFamilyMember("side-chat", { id: "main" });
    assert.equal(error, refusal?.error ?? null);
    assert.deepEqual(cleared, refusal ? [] : ["side-chat"]);
  }
});
