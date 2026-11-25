import { RulesEngine, type RuleMode } from './rules-engine.js';
import { ApprovalBroker } from './approvals.js';
import { MemoryDatabase } from '../memory/database.js';

export type RiskLevel = 'safe' | 'moderate' | 'critical';

/**
 * Three user-selectable security levels:
 *  - request : every side effect asks; only read-only tools run silently.
 *  - auto    : safe + moderate run silently, critical asks (default).
 *  - full    : nothing asks; the user has granted blanket permission.
 *
 * Explicit `deny` rules (and a small set of protected, self-escalating actions)
 * are honoured in every level — "full access" is a grant from the user, not a
 * licence for the model to rewrite its own permissions.
 */
export type SecurityMode = 'request' | 'auto' | 'full';

export interface SecurityEvaluation {
  decision: 'allow' | 'deny' | 'ask';
  risk: RiskLevel;
  reason?: string;
  approvalId?: string;
  rulePattern?: string;
}

export interface EvaluateOptions {
  mode?: SecurityMode;
  origin?: 'agent' | 'human';
  /** Headless callers (MCP stdio) cannot answer questions: report instead of queueing. */
  suppressApproval?: boolean;
}

const SAFE_TOOLS = new Set([
  'skills_list',
  'skills_load',
  'workspace_read_file',
  'api_list_services',
  'api_read_guide',
  'cron_list_watches',
  'mcp_list_servers',
  'task_status',
  'llm_providers',
  'browser_list_installed',
  'system_check_hardware',
  'system_inspect_active_window',
  'system_list_windows',
  'memory_query',
  'memory_recall',
  'memory_list_entities',
]);

const SAFE_SIGNATURES = new Set([
  'rules_manage:list',
  'rules_manage:pending',
  'google_oauth_setup:check_scopes',
  'carbon_control:status',
]);

const CRITICAL_TOOLS = new Set([
  'workspace_run_command',
  'workspace_run_python',
  'cli_execute',
  'browser_evaluate',
  'browser_interact',
  'system_launch_app',
  'mcp_add_and_connect',
  'mcp_call_tool',
  'mcp_remove_server',
  'mcp_build_custom_server',
  'api_save_integration',
  'api_import_openapi',
  'api_request',
  'deep_research',
]);

const CRITICAL_SIGNATURES = new Set([
  'rules_manage:add',
  'rules_manage:remove',
  'rules_manage:approve',
  'rules_manage:reject',
  'carbon_control:shutdown_service',
  'google_gmail:send',
  'google_gmail:trash',
  'google_calendar:delete_event',
  'google_drive:delete',
  'google_docs_sheets_slides:batch_update',
  'google_contacts_forms_youtube:create',
]);

/** Actions the model must never perform on its own behalf, in any mode. */
const AGENT_FORBIDDEN = new Set([
  'rules_manage:add',
  'rules_manage:remove',
  'rules_manage:approve',
  'rules_manage:reject',
]);

function actionOf(args: Record<string, any> | undefined): string {
  const raw = args?.action ?? args?.operation;
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function signatureOf(toolName: string, args: Record<string, any> | undefined): string {
  const action = actionOf(args);
  return action ? `${toolName}:${action}` : toolName;
}

/** Conservative risk ladder: unknown tools are never assumed harmless. */
export function classifyRisk(toolName: string, args: Record<string, any> = {}): RiskLevel {
  const signature = signatureOf(toolName, args);
  const action = actionOf(args);

  if (SAFE_TOOLS.has(toolName) || SAFE_SIGNATURES.has(signature) || toolName.startsWith('memory_')) {
    return 'safe';
  }

  // Dynamically registered third-party MCP tools are named mcp_<server>_<tool>
  // and can do anything the remote server can. They must never be classed as
  // moderate just because their name is not in the static list.
  if (toolName.startsWith('mcp_')) return 'critical';

  if (CRITICAL_TOOLS.has(toolName) || CRITICAL_SIGNATURES.has(signature)) {
    return 'critical';
  }

  // Destructive verbs anywhere in the signature.
  if (/(^|_)(delete|remove|trash|send|execute|install|shutdown|kill)(_|$)/.test(`${toolName}_${action}`)) {
    return 'critical';
  }

  // Watches that run code or fetch arbitrary URLs every N seconds.
  if (toolName === 'cron_create_watch') {
    const watchType = String(args.watch_type || '').toLowerCase();
    if (watchType === 'shell' || watchType === 'url') return 'critical';
    return 'moderate';
  }

  if (toolName === 'browser_navigate_and_read' || toolName === 'api_request') {
    return 'moderate';
  }

  if (toolName === 'system_capture_screen' || toolName === 'system_control_volume') {
    return 'moderate';
  }

  return 'moderate';
}

function describeUnknownTool(toolName: string): string {
  return `Tool "${toolName}" has no declared risk class and is treated as moderate.`;
}

export class SecurityModeStore {
  private static instance: SecurityModeStore;
  private cached: SecurityMode | null = null;

  public static getInstance(): SecurityModeStore {
    if (!SecurityModeStore.instance) {
      SecurityModeStore.instance = new SecurityModeStore();
    }
    return SecurityModeStore.instance;
  }

  public get(): SecurityMode {
    if (this.cached) return this.cached;
    try {
      const row = MemoryDatabase.getInstance()
        .getDb()
        .prepare('SELECT value FROM app_state WHERE key = ?')
        .get('security_mode') as { value?: string } | undefined;
      const value = row?.value;
      if (value === 'request' || value === 'auto' || value === 'full') {
        this.cached = value;
        return value;
      }
    } catch {
      /* database not ready yet — fall through to default */
    }
    this.cached = 'auto';
    return this.cached;
  }

  public set(mode: SecurityMode): SecurityMode {
    if (mode !== 'request' && mode !== 'auto' && mode !== 'full') {
      throw new Error(`Unknown security mode: ${String(mode)}`);
    }
    MemoryDatabase.getInstance()
      .getDb()
      .prepare(
        `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run('security_mode', mode, Date.now());
    this.cached = mode;
    return mode;
  }
}

export class PermissionGatekeeper {
  private static instance: PermissionGatekeeper;

  public static getInstance(): PermissionGatekeeper {
    if (!PermissionGatekeeper.instance) {
      PermissionGatekeeper.instance = new PermissionGatekeeper();
    }
    return PermissionGatekeeper.instance;
  }

  public getMode(): SecurityMode {
    return SecurityModeStore.getInstance().get();
  }

  public setMode(mode: SecurityMode): SecurityMode {
    return SecurityModeStore.getInstance().set(mode);
  }

  /**
   * Single decision point for every tool call, from every interface.
   * Order matters: hard denies → user grants → mode policy.
   */
  public evaluate(
    toolName: string,
    args: Record<string, any> = {},
    options: EvaluateOptions = {}
  ): SecurityEvaluation {
    const mode = options.mode ?? this.getMode();
    const origin = options.origin ?? 'agent';
    const risk = classifyRisk(toolName, args);
    const signature = signatureOf(toolName, args);
    const rules = RulesEngine.getInstance();
    const matched = rules.match(toolName, args);

    // 1. An explicit deny rule is a user instruction and outranks every mode.
    if (matched?.mode === 'deny') {
      return {
        decision: 'deny',
        risk,
        rulePattern: matched.pattern,
        reason: `Blocked by your rule "${matched.description || matched.pattern}".`,
      };
    }

    // 2. The model may never author or resolve its own permissions.
    if (origin === 'agent' && AGENT_FORBIDDEN.has(signature)) {
      return {
        decision: 'deny',
        risk,
        reason:
          'Permission rules can only be changed by you (Hub → Security, or the CLI control center), never by the model.',
      };
    }

    // 3. Full access: the user already granted blanket permission.
    if (mode === 'full') {
      return { decision: 'allow', risk, reason: 'Full access mode.' };
    }

    // 4. A standing user allow-rule replaces the mode policy for that tool.
    if (matched?.mode === 'allow') {
      return { decision: 'allow', risk, rulePattern: matched.pattern };
    }

    const mustAsk = matched?.mode === 'ask' || (mode === 'request' ? risk !== 'safe' : risk === 'critical');

    if (!mustAsk) {
      return { decision: 'allow', risk };
    }

    if (origin === 'human') {
      return { decision: 'allow', risk, reason: 'Requested directly by you.' };
    }

    const reason = this.buildAskReason(toolName, risk, args, matched?.pattern);
    if (options.suppressApproval) {
      return { decision: 'ask', risk, rulePattern: matched?.pattern, reason };
    }
    const record = ApprovalBroker.getInstance().create({
      toolName,
      args,
      risk,
      reason,
      origin,
    });

    return {
      decision: 'ask',
      risk,
      approvalId: record.id,
      rulePattern: matched?.pattern,
      reason,
    };
  }

  private buildAskReason(
    toolName: string,
    risk: RiskLevel,
    args: Record<string, any>,
    rulePattern?: string
  ): string {
    const detail = this.summarizeArgs(args);
    const why = rulePattern
      ? `your rule "${rulePattern}" asks first`
      : risk === 'critical'
        ? 'this action can change your machine or send data outside it'
        : `"${this.getMode()}" mode asks before side effects`;
    return `Approval needed for ${toolName}${detail ? ` (${detail})` : ''}: ${why}.`;
  }

  private summarizeArgs(args: Record<string, any>): string {
    const preferred = ['command', 'code', 'script', 'path_or_url', 'url', 'action', 'name', 'to', 'subject'];
    const parts: string[] = [];
    for (const key of preferred) {
      const value = args?.[key];
      if (typeof value === 'string' && value.trim()) {
        const clean = value.replace(/\s+/g, ' ').trim();
        parts.push(`${key}: ${clean.length > 90 ? `${clean.slice(0, 90)}…` : clean}`);
      }
      if (parts.length >= 2) break;
    }
    if (parts.length === 0) return '';
    return parts.join(' | ');
  }

  /** Backwards-compatible helper for callers that only need risk + reason. */
  public assessToolCall(
    toolName: string,
    args: Record<string, any> = {}
  ): { allowed: boolean; riskLevel: RiskLevel; reason?: string } {
    const riskLevel = classifyRisk(toolName, args);
    const mode = this.getMode();
    const matched = RulesEngine.getInstance().match(toolName, args);
    if (matched?.mode === 'deny') {
      return { allowed: false, riskLevel, reason: matched.description };
    }
    if (mode === 'full' || matched?.mode === 'allow' || riskLevel === 'safe') {
      return { allowed: true, riskLevel };
    }
    if (mode === 'auto' && riskLevel === 'moderate') {
      return { allowed: true, riskLevel };
    }
    return { allowed: false, riskLevel, reason: describeUnknownTool(toolName) };
  }

  /** Legacy entry point kept for the older rule-first call sites. */
  public evaluateWithRules(
    toolName: string,
    args: Record<string, any>,
    _rulesEngine?: RulesEngine,
    options: EvaluateOptions = {}
  ): SecurityEvaluation {
    return this.evaluate(toolName, args, options);
  }
}

export type { RuleMode };
