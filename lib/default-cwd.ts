import { mkdirSync } from "fs";
import { homedir } from "os";
import path from "path";
import { isPathWithinRoots, resolveRealRoot } from "./path-security";
import { DEFAULT_CWD_NAME } from "./workspace-name";

export { DEFAULT_CWD_NAME };

// "Use default directory" opens the workspace, ~/files/工作区: the folder a
// fresh session always has, and a stable project in the sidebar (one, not a
// new dated one per day).
const DEFAULT_CWD_PARENT = "files";

/** The user's work directory, the parent of the workspace. */
export function defaultCwdRoot(home = homedir()): string {
  return path.join(home, DEFAULT_CWD_PARENT);
}

export function defaultCwdPath(home = homedir()): string {
  return path.join(defaultCwdRoot(home), DEFAULT_CWD_NAME);
}

/**
 * Best-effort `mkdir -p` of a directory, its path back either way. A location
 * that cannot be made still surfaces through the request that noticed the
 * gap (the listing's own error), not a throw here.
 */
export function ensureDirectoryExists(directory: string): string {
  try {
    mkdirSync(directory, { recursive: true });
  } catch {
    // The caller's own stat/list reports the directory it could not create.
  }
  return directory;
}

/**
 * Best-effort `mkdir -p` of the work directory, its path back either way. The
 * files panel lists and manages it before the first session creates it.
 */
export function ensureDefaultCwdRoot(home = homedir()): string {
  return ensureDirectoryExists(defaultCwdRoot(home));
}

/**
 * Best-effort `mkdir -p` of the workspace (~/files/工作区), its path back
 * either way. The simple-mode panel lists it before the first session creates
 * it, so a fresh workspace opens as an empty folder rather than a 404.
 */
export function ensureDefaultCwd(home = homedir()): string {
  return ensureDirectoryExists(defaultCwdPath(home));
}

/**
 * Whether a path is the work directory or lives under it. A project folder
 * there is already browsable through the permanent root, so it needs no
 * per-folder grant — a grant would outlive the location's sessions and block
 * deleting the folder.
 */
export function isUnderDefaultCwdRoot(target: string, home = homedir()): boolean {
  const root = resolveRealRoot(defaultCwdRoot(home)) ?? defaultCwdRoot(home);
  const realTarget = resolveRealRoot(target) ?? target;
  return realTarget === root || isPathWithinRoots(realTarget, new Set([root]));
}
