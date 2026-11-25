import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';

export type RuleMode = 'allow' | 'ask' | 'deny';

export interface CustomRule {
  id: string;
  pattern: string;
  mode: RuleMode;
  description: string;
  enabled: boolean;
  createdAt: number;
}

export interface PendingApproval {
  id: string;
  toolName: string;
  args: Record<string, any>;
  rulePattern: string;
  createdAt: number;
  status: 'pending' | 'approved' | 'rejected';
}

export class RulesEngine {
  private static instance: RulesEngine;
  private rulesPath: string;
  private rules: CustomRule[] = [];
  private pendingApprovals = new Map<string, PendingApproval>();
  private oneTimeApprovedTools = new Set<string>();

  private constructor() {
    this.rulesPath = path.resolve(process.cwd(), 'storage', 'rules.json');
    this.load();
  }

  public static getInstance(): RulesEngine {
    if (!RulesEngine.instance) {
      RulesEngine.instance = new RulesEngine();
    }
    return RulesEngine.instance;
  }

  private load(): void {
    try {
      if (fs.existsSync(this.rulesPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.rulesPath, 'utf-8'));
        if (Array.isArray(parsed.rules)) {
          this.rules = parsed.rules;
          return;
        }
      }
    } catch {}

    this.rules = [
      {
        id: 'default_shutdown_safe',
        pattern: 'carbon_control:shutdown_service',
        mode: 'allow',
        description: 'Allow Othman to shut down Carbon via explicit voice/chat command.',
        enabled: true,
        createdAt: Date.now(),
      },
    ];
    this.save();
  }

  private save(): void {
    const dir = path.dirname(this.rulesPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.rulesPath, JSON.stringify({ rules: this.rules }, null, 2), 'utf-8');
  }

  public listRules(): CustomRule[] {
    return [...this.rules];
  }

  public addRule(pattern: string, mode: RuleMode, description = ''): CustomRule {
    const rule: CustomRule = {
      id: `rule_${crypto.randomUUID().substring(0, 8)}`,
      pattern: pattern.trim(),
      mode,
      description: description || `Rule for ${pattern}`,
      enabled: true,
      createdAt: Date.now(),
    };
    this.rules = this.rules.filter((r) => r.pattern.toLowerCase() !== rule.pattern.toLowerCase());
    this.rules.push(rule);
    this.save();
    return rule;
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

  public evaluate(
    toolName: string,
    args: Record<string, any>
  ): { decision: RuleMode; matchedRule?: CustomRule; approvalId?: string } {
    const argsStr = JSON.stringify(args || {}).toLowerCase();
    const signature = `${toolName}:${String(args?.action || '')}`.toLowerCase();

    for (const rule of this.rules) {
      if (!rule.enabled) continue;
      const p = rule.pattern.toLowerCase();
      if (signature === p || toolName.toLowerCase() === p || argsStr.includes(p)) {
        if (rule.mode === 'ask') {
          const bypassKey = `${toolName}:${JSON.stringify(args || {})}`;
          if (this.oneTimeApprovedTools.has(bypassKey)) {
            this.oneTimeApprovedTools.delete(bypassKey);
            return { decision: 'allow', matchedRule: rule };
          }
          const approvalId = `apr_${crypto.randomUUID().substring(0, 6)}`;
          this.pendingApprovals.set(approvalId, {
            id: approvalId,
            toolName,
            args,
            rulePattern: rule.pattern,
            createdAt: Date.now(),
            status: 'pending',
          });
          return { decision: 'ask', matchedRule: rule, approvalId };
        }
        return { decision: rule.mode, matchedRule: rule };
      }
    }

    return { decision: 'allow' };
  }

  public resolveApproval(approvalId: string, approved: boolean): PendingApproval | null {
    const item = this.pendingApprovals.get(approvalId);
    if (!item) return null;
    item.status = approved ? 'approved' : 'rejected';
    if (approved) {
      this.oneTimeApprovedTools.add(`${item.toolName}:${JSON.stringify(item.args || {})}`);
    }
    return item;
  }

  public listPendingApprovals(): PendingApproval[] {
    return Array.from(this.pendingApprovals.values()).filter((p) => p.status === 'pending');
  }
}
