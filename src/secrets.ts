/** Secret detection shared by the config scanner and the runtime guard. */

export interface SecretMatch {
  kind: string;
  /** Redacted preview, never the full value. */
  preview: string;
  index: number;
  length: number;
}

const PATTERNS: Array<[string, RegExp]> = [
  ["AWS access key", /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ["GitHub token", /\b(gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{60,255})\b/g],
  ["Slack token", /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g],
  ["Anthropic API key", /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g],
  ["OpenAI API key", /\bsk-(proj-)?[A-Za-z0-9_-]{32,}\b/g],
  ["Stripe secret key", /\b(sk|rk)_live_[A-Za-z0-9]{20,}\b/g],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ["private key", /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY( BLOCK)?-----/g],
  ["JSON web token", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g],
  ["npm token", /\bnpm_[A-Za-z0-9]{36}\b/g],
  ["Hugging Face token", /\bhf_[A-Za-z0-9]{34,}\b/g],
  ["database URL with password", /\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis|amqp):\/\/[^\s:@/]+:[^\s@/]{3,}@[^\s]+/g],
];

export function redact(value: string): string {
  if (value.length <= 8) return "****";
  return `${value.slice(0, 4)}…${value.slice(-2)} (${value.length} chars)`;
}

export function findSecrets(text: string): SecretMatch[] {
  const out: SecretMatch[] = [];
  if (!text) return out;
  for (const [kind, re] of PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      out.push({ kind, preview: redact(m[0]), index: m.index, length: m[0].length });
      if (out.length > 50) return out;
    }
  }
  return out;
}

const SECRET_NAME = /(token|secret|password|passwd|pwd|api[_-]?key|apikey|access[_-]?key|private[_-]?key|credential|auth|bearer|pat\b|_key$|^key$)/i;
const REFERENCE = /^(\$\{[^}]+\}|\$[A-Z_][A-Z0-9_]*|%[A-Z_]+%|op:\/\/|keychain:|vault:|<[^>]+>|your[_-]|xxx|changeme|placeholder|todo|\*+$)/i;

/**
 * Is this env/header entry a literal secret written into the config file?
 * References like ${env:X}, ${input:x}, $X and op://... are fine.
 */
export function isLiteralSecret(name: string, value: string): string | undefined {
  const v = value.trim();
  if (!v || REFERENCE.test(v)) return undefined;
  const hit = findSecrets(v)[0];
  if (hit) return hit.kind;
  const bearer = /^(bearer|token|basic)\s+(.+)$/i.exec(v);
  if (bearer && bearer[2] && !REFERENCE.test(bearer[2]) && bearer[2].length >= 12) return "bearer credential";
  if (SECRET_NAME.test(name) && v.length >= 12 && !/\s/.test(v) && !/^(true|false|\d+)$/i.test(v)) return `value of ${name}`;
  return undefined;
}
