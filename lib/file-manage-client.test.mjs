import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { FolderHasProjectError, FolderHasSessionsError, deleteFileEntry } =
  await createJiti(import.meta.url, { tsconfigPaths: true }).import("./file-manage-client.ts");

/** Runs `fn` against a fetch that answers `status` with the JSON `body`. */
async function withFetch(status, body, fn) {
  const previousFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = (url, init) => {
    requests.push({ url: String(url), body: init?.body });
    return Promise.resolve({
      ok: status < 400,
      status,
      json: () => Promise.resolve(body),
    });
  };
  try {
    return await fn(requests);
  } finally {
    globalThis.fetch = previousFetch;
  }
}

test("a confirmed delete sends its confirm flags", async () => {
  await withFetch(200, { ok: true }, async (requests) => {
    await deleteFileEntry("/home/me/files/src", { confirmSessions: true, confirmProject: true });
    assert.equal(requests.length, 1);
    assert.deepEqual(JSON.parse(requests[0].body), { confirmSessions: true, confirmProject: true });
  });
});

test("a plain delete sends an empty body", async () => {
  await withFetch(200, { ok: true }, async (requests) => {
    await deleteFileEntry("/home/me/files/src");
    assert.deepEqual(JSON.parse(requests[0].body), {});
  });
});

test("a cascaded folder delete answers with the deleted session ids", async () => {
  await withFetch(200, { ok: true, deletedSessions: ["a", "b"] }, async () => {
    const result = await deleteFileEntry("/home/me/files/src", { confirmSessions: true });
    assert.deepEqual(result.deletedSessions, ["a", "b"]);
  });
});

test("a plain delete answers with no sessions", async () => {
  await withFetch(200, { ok: true }, async () => {
    const result = await deleteFileEntry("/home/me/files/notes.txt");
    assert.deepEqual(result.deletedSessions, []);
  });
});

test("the session cascade's first step surfaces its count", async () => {
  await withFetch(409, { error: "This folder holds 2 session(s)", sessions: 2 }, async () => {
    await assert.rejects(
      deleteFileEntry("/home/me/files/src"),
      (failure) => failure instanceof FolderHasSessionsError && failure.sessions === 2,
    );
  });
});

test("the project registration's first step surfaces as a project error", async () => {
  await withFetch(409, { error: "This folder is a registered project", project: 1 }, async () => {
    await assert.rejects(
      deleteFileEntry("/home/me/files/src"),
      (failure) => failure instanceof FolderHasProjectError,
    );
  });
});

test("any other failure stays a plain error with the server's message", async () => {
  await withFetch(409, { error: "A session in this folder is still running; wait for it to finish" }, async () => {
    await assert.rejects(
      deleteFileEntry("/home/me/files/src"),
      (failure) => failure instanceof Error && ! (failure instanceof FolderHasProjectError) && ! (failure instanceof FolderHasSessionsError)
        && failure.message === "A session in this folder is still running; wait for it to finish",
    );
  });
});
