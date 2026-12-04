import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptions } from "node:child_process";

/**
 * Quote one argument for a cmd.exe command line. Arguments with spaces
 * (C:\Program Files\..., a user name with a space) must be quoted, or
 * cmd.exe splits them.
 */
export function quoteWin(arg: string): string {
  if (arg === "") return '""';
  if (!/[\s"&|<>^()%!,;=]/.test(arg)) return arg;
  // Backslashes before a quote, or at the end, are doubled (MSVCRT argv rules).
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
}

/**
 * On Windows, `npx`, `uvx` and other .cmd/.bat shims can only be started
 * through cmd.exe. Real executables are started directly, so their paths
 * need no quoting at all.
 */
export function needsShell(command: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== "win32") return false;
  return !/\.(exe|com)$/i.test(command);
}

/** The command line that cmd.exe will run, for a command that needs a shell. */
export function winCommandLine(command: string, args: string[]): string {
  return [command, ...args].map(quoteWin).join(" ");
}

/**
 * Start an MCP server command the way a client would, on every OS.
 * stdin and stdout are always pipes (the MCP stdio transport); stderr is up to the caller.
 */
export function spawnServer(command: string, args: string[], opts: SpawnOptions): ChildProcessWithoutNullStreams {
  const base: SpawnOptions = { ...opts, windowsHide: true };
  const child = needsShell(command)
    ? spawn(winCommandLine(command, args), [], { ...base, shell: true })
    : spawn(command, args, { ...base, shell: false });
  return child as ChildProcessWithoutNullStreams;
}
