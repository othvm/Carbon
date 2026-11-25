import { RulesEngine, type RuleMode } from './rules-engine.js';

export type RiskLevel = 'safe' | 'moderate' | 'critical';

export interface PermissionCheckResult {
  allowed: boolean;
  riskLevel: RiskLevel;
  reason?: string;
}

export interface ToolSecurityEvaluation {
  decision: 'allow' | 'deny' | 'ask';
  reason?: string;
  approvalId?: string;
  rulePattern?: string;
}

export class PermissionGatekeeper {
  private static instance: PermissionGatekeeper;

  public static getInstance(): PermissionGatekeeper {
    if (!PermissionGatekeeper.instance) {
      PermissionGatekeeper.instance = new PermissionGatekeeper();
    }
    return PermissionGatekeeper.instance;
  }

  public assessToolCall(toolName: string, _args: Record<string, any>): PermissionCheckResult {
    // Read-only memory and workspace file operations are the only implicit allow-list.
    if (toolName.startsWith('memory_') || toolName === 'workspace_read_file' || toolName === 'workspace_write_file') {
      return { allowed: true, riskLevel: 'safe' };
    }

    // Code execution, arbitrary browser JavaScript, external MCP tools and side-effecting
    // integrations must be explicitly allowed by a user rule first. This prevents an LLM
    // prompt injection from turning into host execution.
    if (toolName === 'workspace_run_command' || toolName === 'workspace_run_python' || toolName === 'browser_evaluate' || toolName.startsWith('mcp_')) {
      return { allowed: false, riskLevel: 'critical', reason: `Blocked by default: ${toolName} requires an explicit, narrowly-scoped user rule.` };
    }

    return { allowed: true, riskLevel: 'moderate' };
  }

  /**
   * Unified security evaluation: checks user-defined RulesEngine first so explicit
   * allow/ask/deny rules take precedence over default critical-tool blocks.
   */
  public evaluateWithRules(
    toolName: string,
    args: Record<string, any>,
    rulesEngine: RulesEngine = RulesEngine.getInstance()
  ): ToolSecurityEvaluation {
    const ruleCheck = rulesEngine.evaluate(toolName, args);
    if (ruleCheck.matchedRule) {
      if (ruleCheck.decision === 'deny') {
        return {
          decision: 'deny',
          reason: `Blocked by Custom Rule: ${ruleCheck.matchedRule.description || ruleCheck.matchedRule.pattern}`,
          rulePattern: ruleCheck.matchedRule.pattern,
        };
      }
      if (ruleCheck.decision === 'ask') {
        return {
          decision: 'ask',
          approvalId: ruleCheck.approvalId,
          rulePattern: ruleCheck.matchedRule.pattern,
          reason: `Action paused by Custom Rule (${ruleCheck.matchedRule.pattern}). Ask Othman to approve "${ruleCheck.approvalId}" first.`,
        };
      }
      return { decision: 'allow', rulePattern: ruleCheck.matchedRule.pattern };
    }

    const assess = this.assessToolCall(toolName, args);
    if (!assess.allowed) {
      return { decision: 'deny', reason: assess.reason || 'Action denied by gatekeeper' };
    }
    return { decision: 'allow' };
  }
}
