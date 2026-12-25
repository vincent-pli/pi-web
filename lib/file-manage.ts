import fs from "fs";
import path from "path";
import { hasParentDirectorySegment, hasWindowsStreamSegment, isPathWithinRoots, resolveRealRoots } from "./path-security";
import { isGitName, validateUploadFileNames } from "./file-upload";
import { defaultCwdRoot, ensureDirectoryExists } from "./default-cwd";
import { resolveExistingPath, samePath } from "./paths";
import { listAllSessions, mergeSessionLists } from "./session-reader";
import { getRpcSessionInfos, getRunningRpcSessionIds } from "./rpc-manager";
import { deleteSessions } from "./session-delete";
import type { SessionInfo } from "./types";

/**
 * The explorer's three writes besides uploads: create a folder, move or rename
 * an entry, delete one. Every path is resolved through the allow-list the way
 * uploads are, and an entry is always handled by name inside its real parent,
 * so a link is moved or deleted itself, never what it points to.
 */
export class FileManageError extends Error {
  /** Extra structured fields for the error body (the folder's session count). */
  constructor(readonly status: number, message: string, readonly data?: Record<string, unknown>) {
    super(message);
  }
}

/**
 * Refuses a path that is `.git` or inside one, below the project root holding
 * it. Checked on the path as asked, before anything is looked up (`.GIT` on a
 * case-sensitive disk is refused, not "not found"), and again once links are
 * resolved.
 */
function refuseGitPath(target: string, roots: Iterable<string>): void {
  // The deepest root: a project opened inside another keeps its own view.
  let root = "";
  for (const candidate of roots) {
    if (candidate.length > root.length && isPathWithinRoots(target, new Set([candidate]))) root = candidate;
  }
  if (path.relative(root, target).split(path.sep).some(isGitName)) {
    throw new FileManageError(403, "Cannot change .git");
  }
}

function validateEntryName(name: unknown): string {
  if (typeof name !== "string") throw new FileManageError(400, "name must be a string");
  if (isGitName(name)) throw new FileManageError(400, `Cannot use the name ${name}`);
  const error = validateUploadFileNames([name]);
  if (error) throw new FileManageError(400, error);
  return name;
}

/** A directory inside the allowed roots, after resolving links on both sides. */
export function resolveManagedDirectory(directory: string, allowedRoots: Set<string>): string {
  // A body path reaches here verbatim: `..` is collapsed before links are followed (#748).
  if (hasParentDirectorySegment(directory) || !isPathWithinRoots(directory, allowedRoots)) {
    throw new FileManageError(403, "Access denied");
  }
  refuseGitPath(path.resolve(directory), allowedRoots);
  if (hasWindowsStreamSegment(directory)) {
    throw new FileManageError(403, "Access denied");
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(directory);
  } catch {
    throw new FileManageError(404, "Folder not found");
  }
  if (!stat.isDirectory()) throw new FileManageError(400, "Not a folder");
  const realDirectory = fs.realpathSync(directory);
  if (!isPathWithinRoots(realDirectory, resolveRealRoots(allowedRoots))) {
    throw new FileManageError(403, "Access denied");
  }
  refuseGitPath(realDirectory, resolveRealRoots(allowedRoots));
  if (hasWindowsStreamSegment(realDirectory)) {
    throw new FileManageError(403, "Access denied");
  }
  return realDirectory;
}

export interface ManagedEntry {
  path: string;
  stat: fs.Stats;
}

/**
 * An entry inside the allowed roots, named inside its real parent: the path
 * is that entry, a link itself rather than its target, and `stat` is its
 * `lstat`. The file viewer's save checks its file the same way.
 *
 * Deletes skip the last refusal: a folder that holds a project may go, but
 * only after its sessions have been deleted too (`deleteEntry` enforces that).
 */
export function resolveManagedEntry(entryPath: string, allowedRoots: Set<string>, options: { forDelete?: boolean } = {}): ManagedEntry {
  const name = path.basename(entryPath);
  if (isGitName(name)) throw new FileManageError(403, "Cannot change .git");
  if (
    !name
    || name === "."
    || name === ".."
    || hasParentDirectorySegment(entryPath)
    || hasWindowsStreamSegment(entryPath)
  ) {
    throw new FileManageError(403, "Access denied");
  }
  const parent = resolveManagedDirectory(path.dirname(entryPath), allowedRoots);
  const resolved = path.join(parent, name);
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(resolved);
  } catch {
    throw new FileManageError(404, "Not found");
  }
  // A project folder, or a folder holding one (a worktree under the project),
  // belongs to the sidebar, not the file tree.
  if (stat.isDirectory() && !options.forDelete) {
    for (const root of resolveRealRoots(allowedRoots)) {
      if (isPathWithinRoots(root, new Set([resolved]))) {
        throw new FileManageError(403, "Cannot change a folder that holds a project");
      }
    }
  }
  return { path: resolved, stat };
}

/** True when an allowed root (a session's cwd or project root) lies under `directory`. */
export function holdsProjectRoot(directory: string, allowedRoots: Set<string>): boolean {
  for (const root of resolveRealRoots(allowedRoots)) {
    if (isPathWithinRoots(root, new Set([directory]))) return true;
  }
  return false;
}

/** The sessions whose cwd lies under `directory`, disk rows plus live wrappers. */
async function sessionsUnderDirectory(directory: string): Promise<SessionInfo[]> {
  const sessions = mergeSessionLists(
    await listAllSessions({ force: true }),
    getRpcSessionInfos({ includeTransient: true }),
  );
  return sessions.filter((session) => {
    if (!session.cwd) return false;
    // The recorded cwd is resolved but not realpath'd; the directory is real.
    return isPathWithinRoots(resolveExistingPath(session.cwd), new Set([directory]));
  });
}

function foldName(value: string): string {
  return value.normalize("NFC").toLowerCase();
}

export async function createDirectory(parent: string, name: unknown, allowedRoots: Set<string>, workRoot: string = defaultCwdRoot()): Promise<string> {
  // First run: the work directory is created by its first folder, so the
  // panel's top "New folder" has a parent before any session exists.
  if (samePath(parent, workRoot)) ensureDirectoryExists(workRoot);
  const directory = resolveManagedDirectory(parent, allowedRoots);
  const target = path.join(directory, validateEntryName(name));
  try {
    await fs.promises.mkdir(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new FileManageError(409, `${path.basename(target)} already exists`);
    }
    throw error;
  }
  return target;
}

/** Moves an entry into `destination` under `name`; a rename keeps the destination. */
export async function moveEntry(
  source: string,
  destination: string,
  name: unknown,
  allowedRoots: Set<string>,
): Promise<string> {
  const entry = resolveManagedEntry(source, allowedRoots);
  const directory = resolveManagedDirectory(destination, allowedRoots);
  const target = path.join(directory, validateEntryName(name));
  if (target === entry.path) return target;
  if (entry.stat.isDirectory() && isPathWithinRoots(directory, new Set([entry.path]))) {
    throw new FileManageError(400, "Cannot move a folder into itself");
  }
  let existing: fs.Stats | null = null;
  try {
    existing = fs.lstatSync(target);
  } catch {
    existing = null;
  }
  // On a case-insensitive disk `a` → `A` finds the entry itself: that rename
  // is allowed. Only a name that differs in case (or Unicode form) can be the
  // entry itself; another name on the same inode is a hard link, and
  // rename() onto it would do nothing and report success.
  const sameEntry = existing !== null
    && existing.ino === entry.stat.ino
    && existing.dev === entry.stat.dev
    && foldName(target) === foldName(entry.path);
  if (existing && !sameEntry) {
    throw new FileManageError(409, `${path.basename(target)} already exists there`);
  }
  // rename() replaces an existing file, so the check above and the rename run
  // with nothing awaited between them.
  try {
    fs.renameSync(entry.path, target);
  } catch (error) {
    // Two project folders on different disks: a move there is a copy and a
    // delete, which the explorer does not do.
    if ((error as NodeJS.ErrnoException).code === "EXDEV") {
      throw new FileManageError(400, "Cannot move between disks");
    }
    throw error;
  }
  return target;
}

export interface DeleteEntryOptions {
  /**
   * The second step of a two-step folder delete: the first step answered 409
   * with the folder's session count, the user confirmed, and the sessions go
   * first.
   */
  confirmSessions?: boolean;
  /**
   * The second step for a registered project no session lives in: the first
   * call answers 409 with `project`, the user confirmed, and the folder goes.
   * Its grants go stale with the path (resolveRealRoot skips it), so nothing
   * else is undone.
   */
  confirmProject?: boolean;
}

/**
 * Deletes an entry. A folder that holds sessions goes in two steps: the first
 * call answers 409 with `sessions` (the count of the sessions whose cwd lies
 * under it, recursively) and deletes nothing; the confirmed call deletes those
 * sessions — their subagent sessions with them — and then the folder. A folder
 * running a session is refused until the turn ends. A registered project no
 * session lives in goes in two steps the same way: 409 with `project`, then
 * the confirmed delete. The answer is the cascade's deleted session ids, so
 * the page reconciles each one like a row delete.
 */
export async function deleteEntry(source: string, allowedRoots: Set<string>, options: DeleteEntryOptions = {}): Promise<string[]> {
  const entry = resolveManagedEntry(source, allowedRoots, { forDelete: true });
  let deletedSessionIds: string[] = [];
  if (entry.stat.isDirectory() && holdsProjectRoot(entry.path, allowedRoots)) {
    const affected = await sessionsUnderDirectory(entry.path);
    if (affected.length === 0) {
      if (!options.confirmProject) {
        throw new FileManageError(409, "This folder is a registered project", { project: 1 });
      }
    } else {
      const running = new Set(getRunningRpcSessionIds());
      if (affected.some((session) => running.has(session.id))) {
        throw new FileManageError(409, "A session in this folder is still running; wait for it to finish");
      }
      if (!options.confirmSessions) {
        throw new FileManageError(409, `This folder holds ${affected.length} session(s)`, { sessions: affected.length });
      }
      // keepRunning guards the race: a turn that starts between the check above
      // and here is left alone, and the folder stays until the retry.
      const result = await deleteSessions(affected.map((session) => session.id), { keepRunning: true });
      if (result.running.length > 0) {
        throw new FileManageError(409, "A session in this folder started running; try again");
      }
      deletedSessionIds = result.deleted;
    }
  }
  await fs.promises.rm(entry.path, { recursive: entry.stat.isDirectory() });
  return deletedSessionIds;
}
