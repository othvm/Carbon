import type { Skill, SkillToolHandler } from '../../core/skills-engine/skill-types.js';
import type { ToolDefinition } from '../../core/llm/types.js';
import { CognitiveEngine } from '../../core/memory/cognitive-engine.js';
import { WorkspaceManager } from '../../core/runtime/workspace-manager.js';

const analyzeTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'social_analyze_communication',
    description: 'Analyze chat logs or message transcripts (WhatsApp, Telegram, etc.) to discover relationships, family/friends ties, speaking style, and update cognitive memory.',
    parameters: {
      type: 'object',
      properties: {
        source_content: {
          type: 'string',
          description:
            'Direct transcript text, or a path inside workspace/ (scratch or artifacts) to an exported conversation. Files elsewhere on the disk are refused.',
        },
        contact_name: {
          type: 'string',
          description: 'Name of the contact or group being analyzed (e.g. "Mom", "Ahmed", "Family Group").',
        },
        platform: {
          type: 'string',
          description: 'Platform name (e.g. "WhatsApp", "Telegram", "Email", "General").',
        },
        inferred_relationship: {
          type: 'string',
          description: 'Optional relationship hint (e.g. "mother", "father", "friend", "colleague").',
        },
      },
      required: ['source_content', 'contact_name'],
    },
  },
};

const handler: SkillToolHandler = async (toolName, args) => {
  if (toolName !== 'social_analyze_communication') throw new Error(`Unknown tool: ${toolName}`);

  const engine = CognitiveEngine.getInstance();
  let content = String(args.source_content || '');

  // Only Carbon's own workspace is readable. This tool used to read any path on
  // disk (documents, browser profiles, key files) just because it existed.
  const looksLikePath =
    !content.includes('\n') &&
    content.trim().length < 512 &&
    /^([a-zA-Z]:[\\/]|\\\\)[^<>|"?*]+\.[a-z0-9]{1,6}$/i.test(content.trim());
  if (looksLikePath) {
    const read = WorkspaceManager.getInstance().readWorkspaceTextFile(content.trim());
    content = read.content;
  }

  const lines = content.split('\n').filter((l: string) => l.trim().length > 0);
  const sampleCount = Math.min(lines.length, 300);

  // Relationship classification
  let relation = args.inferred_relationship || 'contact';
  const lowerName = args.contact_name.toLowerCase();
  if (lowerName.includes('ماما') || lowerName.includes('أمي') || lowerName.includes('mother') || lowerName.includes('mom')) {
    relation = 'mother';
  } else if (lowerName.includes('بابا') || lowerName.includes('أبي') || lowerName.includes('father') || lowerName.includes('dad')) {
    relation = 'father';
  } else if (lowerName.includes('أخ') || lowerName.includes('brother')) {
    relation = 'brother';
  } else if (lowerName.includes('أخت') || lowerName.includes('sister')) {
    relation = 'sister';
  }

  const platform = args.platform || 'chat';

  // 1. Register or update entity in Cognitive Living Memory
  const entityId = engine.addEntity(
    args.contact_name,
    'person',
    relation,
    `Social connection discovered via ${platform} communication (${lines.length} lines)`
  );

  // 2. Store social fact
  engine.storeFact(
    `عثمان يتواصل مع ${args.contact_name} عبر ${platform} (العلاقة: ${relation})`,
    'social',
    entityId,
    `social_intelligence_${platform.toLowerCase()}`
  );

  const sampleLines = lines.slice(0, 300);
  const sampleText = sampleLines.join('\n');
  const arabicChars = (sampleText.match(/[\u0600-\u06FF]/g) || []).length;
  const latinChars = (sampleText.match(/[A-Za-z]/g) || []).length;
  const langLabel = arabicChars > latinChars * 1.5 ? 'Arabic' : latinChars > arabicChars * 1.5 ? 'English' : 'Bilingual (Arabic/English)';
  const avgLen = sampleLines.length ? Math.round(sampleText.length / sampleLines.length) : 0;
  const exclamCount = (sampleText.match(/[!؟?]/g) || []).length;
  const tone = exclamCount > sampleLines.length * 0.25 ? `expressive, ${langLabel}` : avgLen < 45 ? `concise, ${langLabel}` : `conversational, ${langLabel}`;

  const wordCounts = new Map<string, number>();
  for (const w of sampleText.toLowerCase().split(/[\s.,!?؟،:;"'()\[\]{}]+/)) {
    if (w.length >= 3) wordCounts.set(w, (wordCounts.get(w) || 0) + 1);
  }
  const topWords = Array.from(wordCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([w]) => w);

  // 3. Register or update linguistic style profile from actual sample metrics
  engine.upsertStyleProfile(
    `social_${args.contact_name}`,
    tone,
    `Average message length ${avgLen} chars; primary language ${langLabel}.`,
    topWords.length > 0 ? topWords.join(', ') : 'N/A',
    `Extracted from ${sampleLines.length} lines of communication logs.`
  );

  return {
    success: true,
    contact: args.contact_name,
    relation,
    platform,
    linesProcessed: lines.length,
    message: `Communication analyzed for "${args.contact_name}" on ${platform}. Relationship inferred as (${relation}), social entity registered in Cognitive Memory, and linguistic style model updated.`,
  };
};

export const socialIntelligenceSkill: Skill = {
  name: 'social-intelligence',
  displayName: 'Social Intelligence & Relationship Analyzer',
  description: 'Analyze social communications and chats to infer relationships, style patterns, and update cognitive memory.',
  triggers: [
    'social',
    'chat',
    'message',
    'conversation',
    'relationship',
    'friends',
    'family',
    'style',
    'whatsapp',
    'telegram',
    'شات',
    'محادثة',
    'رسائل',
    'علاقات',
    'أصحابي',
    'أهلي',
    'أسلوبي',
    'واتساب',
    'تليجرام',
  ],
  tools: [analyzeTool],
  handler,
};

export default socialIntelligenceSkill;
