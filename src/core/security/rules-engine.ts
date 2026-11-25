import * as fs from 'node:fs';
import * as crypto from 'node:crypto';
import { storagePath, writeFileAtomic } from '../config/paths.js';

export type RuleMode = 'allow' | 'ask' | 'deny';

export interface CustomRule {
  id: string;
  pattern: string;
  mode: RuleMode;
  description: string;
  enabled: boolean;
  createdAt: number;
}

const DEFAULT_RULES: CustomRule[] = [
  {
    id: 'default_shutdown_safe',
    pattern: 'carbon_control:shutdown_service',
    mode: 'allow',
    description: 'Allow Carbon to shut its own service down when you ask it to.',
    enabled: true,
    createdAt: 0,
  },
];

/**
 * User-authored permission rules (allow / ask / deny).
 *
 * Matching is deterministic: a pattern is compared against `tool:action` and
 * against the bare tool name, with `*` wildcards. The previous implementation
 * also ran `JSON.stringify(args).includes(pattern)`, so a rule like "email"
 * silently matched any tool whose arguments happened to contain that word.
 */
export class RulesEngine {
  private static instance: RulesEngine;
  private rulesPath: string;
  private rules: CustomRule[] = [];
  private loadError: string | null = null;

  private constructor() {
    this.rulesPath = storagePath('rules.json');
    this.load();
  }

  public static getInstance(): RulesEngine {
    if (!RulesEngine.instance) {
      RulesEngine.instance = new RulesEngine();
    }
    return RulesEngine.instance;
  }

  private load(): void {
    if (!fs.existsSync(this.rulesPath)) {
      this.rules = this.defaults();
      this.save();
      return;
    }

    try {
      const parsed = JSON.parse(fs.readFileSync(this.rulesPath, 'utf-8')) as { rules?: unknown };
      if (!Array.isArray(parsed.rules)) {
        throw new Error('"rules" is missing or not an array');
      }
      this.rules = parsed.rules
        .filter((r): r is CustomRule => Boolean(r) && typeof (r as any).pattern === 'string')
        .map((r) => ({
          id: String(r.id || `rule_${crypto.randomUUID().slice(0, 8)}`),
          pattern: String(r.pattern),
          mode: (['allow', 'ask', 'deny'] as const).includes(r.mode as RuleMode)
            ? (r.mode as RuleMode)
            : 'ask',
          description: String(r.description || ''),
          enabled: r.enabled !== false,
          createdAt: Number(r.createdAt) || Date.now(),
        }));
      if (this.rules.length === 0) this.rules = this.defaults();
    } catch (err: any) {
      // Never silently replace a user's file: keep a copy, then recover.
      const backup = `${this.rulesPath}.corrupt-${Date.now()}`;
      try {
        fs.copyFileSync(this.rulesPath, backup);
      } catch {
        /* best effort */
      }
      this.loadError = `storage/rules.json could not be parsed (${err.message}). A backup was kept at ${backup}; default rules are active until you fix or delete it.`;
      console.error(`[RulesEngine] ${this.loadError}`);
      this.rules = this.defaults();
    }
  }

  private defaults(): CustomRule[] {
    return DEFAULT_RULES.map((r) => ({ ...r, createdAt: r.createdAt || Date.now() }));
  }

  public getLoadError(): string | null {
    return this.loadError;
  }

  private save(): void {
    writeFileAtomic(this.rulesPath, JSON.stringify({ rules: this.rules }, null, 2), 0o600);
  }

  public listRules(): CustomRule[] {
    return this.rules.map((r) => ({ ...r }));
  }

  public addRule(pattern: string, mode: RuleMode, description = ''): CustomRule {
    const clean = pattern.trim();
    if (!clean) throw new Error('A rule pattern is required.');
    if (!['allow', 'ask', 'deny'].includes(mode)) throw new Error(`Invalid rule mode: ${mode}`);

    const rule: CustomRule = {
      id: `rule_${crypto.randomUUID().substring(0, 8)}`,
      pattern: clean,
      mode,
      description: description || `Rule for ${clean}`,
      enabled: true,
      createdAt: Date.now(),
    };
    this.rules = this.rules.filter((r) => r.pattern.toLowerCase() !== rule.pattern.toLowerCase());
    this.rules.push(rule);
    this.save();
    return { ...rule };
  }

  public setEnabled(idOrPattern: string, enabled: boolean): boolean {
    const rule = this.find(idOrPattern);
    if (!rule) return false;
    rule.enabled = enabled;
    this.save();
    return true;
  }

  public removeRule(idOrPattern: string): boolean {
    const before = this.rules.length;
    this.rules = this.rules.filter(
      (r) => r.id !== idOrPattern && r.pattern.toLowerCase() !== idOrPattern.toLowerCase()
    );
    if (this.rules.length !== before) {
      this.save();
      return true;
    }
    return false;
  }

  private find(idOrPattern: string): CustomRule | undefined {
    return this.rules.find(
      (r) => r.id === idOrPattern || r.pattern.toLowerCase() === idOrPattern.toLowerCase()
    );
  }

  public match(toolName: string, args: Record<string, any>): CustomRule | undefined {
    const action = typeof args?.action === 'string' ? args.action.toLowerCase() : '';
    const signature = action ? `${toolName}:${action}`.toLowerCase() : toolName.toLowerCase();
    const name = toolName.toLowerCase();

    for (const rule of this.rules) {
      if (!rule.enabled) continue;
      const pattern = rule.pattern.toLowerCase().trim();
      if (globMatch(pattern, signature) || globMatch(pattern, name)) {
        return rule;
      }
    }
    return undefined;
  }

  /** Legacy shape used by older callers. */
  public evaluate(
    toolName: string,
    args: Record<string, any>
  ): { decision: RuleMode; matchedRule?: CustomRule } {
    const matchedRule = this.match(toolName, args);
    return matchedRule ? { decision: matchedRule.mode, matchedRule } : { decision: 'allow' };
  }
}

function globMatch(pattern: string, value: string): boolean {
  if (!pattern.includes('*')) return pattern === value;
  const escaped = pattern
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${escaped}$`, 'i').test(value);
}
