/** Tiny ANSI helper that honours NO_COLOR, FORCE_COLOR and non-TTY output. */

let enabled = computeEnabled();

function computeEnabled(): boolean {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") return false;
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== "0") return true;
  return Boolean(process.stdout.isTTY) && process.env.TERM !== "dumb";
}

export function setColor(on: boolean): void {
  enabled = on;
}

const wrap = (open: number, close: number) => (s: string) => (enabled ? `\x1b[${open}m${s}\x1b[${close}m` : s);

export const c = {
  bold: wrap(1, 22),
  dim: wrap(2, 22),
  italic: wrap(3, 23),
  underline: wrap(4, 24),
  red: wrap(31, 39),
  green: wrap(32, 39),
  yellow: wrap(33, 39),
  blue: wrap(34, 39),
  magenta: wrap(35, 39),
  cyan: wrap(36, 39),
  gray: wrap(90, 39),
  bgRed: (s: string) => (enabled ? `\x1b[41m\x1b[97m${s}\x1b[39m\x1b[49m` : s),
  bgYellow: (s: string) => (enabled ? `\x1b[43m\x1b[30m${s}\x1b[39m\x1b[49m` : s),
  bgGreen: (s: string) => (enabled ? `\x1b[42m\x1b[30m${s}\x1b[39m\x1b[49m` : s),
};

const ANSI = /\x1b\[[0-9;]*m/g;

export function visibleLength(s: string): number {
  return s.replace(ANSI, "").length;
}

export function padEnd(s: string, width: number): string {
  const len = visibleLength(s);
  return len >= width ? s : s + " ".repeat(width - len);
}
