import path from "node:path";

import { COMPUTER_WORKDIR } from "./computer-config";

export class ComputerPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ComputerPathError";
  }
}

/**
 * Resolves a path the agent supplied to an absolute path inside the computer's
 * workspace. Relative paths start at the workspace; absolute paths must already
 * be inside it. Anything that could leave it (parent segments, NUL bytes, a
 * different root) is refused before it reaches the machine.
 */
export function resolveComputerPath(input: string, root = COMPUTER_WORKDIR) {
  if (typeof input !== "string" || !input.trim()) {
    throw new ComputerPathError("A file path is required.");
  }
  if (input.includes("\u0000")) {
    throw new ComputerPathError("The path contains an invalid character.");
  }
  if (input.length > 500) {
    throw new ComputerPathError("The path is too long.");
  }
  if (/^[A-Za-z]:/.test(input) || input.includes("\\")) {
    throw new ComputerPathError(
      "Use forward slashes and a path inside the computer's workspace."
    );
  }
  const segments = input.split("/");
  if (segments.includes("..")) {
    throw new ComputerPathError("Parent-directory paths are not allowed.");
  }
  const resolved = path.posix.normalize(
    input.startsWith("/") ? input : path.posix.join(root, input)
  );
  if (resolved !== root && !resolved.startsWith(`${root}/`)) {
    throw new ComputerPathError(
      `Files must live inside ${root}. Use a relative path such as "notes/todo.txt".`
    );
  }
  return resolved;
}
