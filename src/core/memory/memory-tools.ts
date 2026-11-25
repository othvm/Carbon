import type { ToolDefinition } from '../llm/types.js';
import { CognitiveEngine } from './cognitive-engine.js';

export const MEMORY_TOOLS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'memory_query',
      description: 'Search living cognitive memory for facts, entities, traits, personal preferences, or family/social relationships.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Keywords to search in cognitive memory (e.g. "Othman", "preferences", "projects", "friends").',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_store_fact',
      description: 'Save a new confirmed fact, preference, rule, or piece of knowledge about Othman or his surroundings.',
      parameters: {
        type: 'object',
        properties: {
          content: {
            type: 'string',
            description: 'The exact fact to remember (e.g. "Othman prefers working at night without interruptions").',
          },
          category: {
            type: 'string',
            description: 'Category: "preference", "personal", "work", "lifestyle", "contact", or "general".',
          },
          entity_name: {
            type: 'string',
            description: 'Optional name of the person or entity this fact belongs to.',
          },
        },
        required: ['content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_update_fact',
      description: 'Update an existing fact with new or corrected information.',
      parameters: {
        type: 'object',
        properties: {
          fact_id: {
            type: 'string',
            description: 'The ID of the fact to update.',
          },
          new_content: {
            type: 'string',
            description: 'The updated fact text.',
          },
          reason: {
            type: 'string',
            description: 'Why this fact was updated.',
          },
        },
        required: ['fact_id', 'new_content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_dispute_fact',
      description: 'Mark a fact as disputed or incorrect and register the user correction.',
      parameters: {
        type: 'object',
        properties: {
          fact_id: {
            type: 'string',
            description: 'The ID of the disputed fact.',
          },
          correction: {
            type: 'string',
            description: 'The accurate correction provided by the user.',
          },
        },
        required: ['fact_id', 'correction'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_delete_fact',
      description: 'Permanently remove a fact from active memory as requested by the user.',
      parameters: {
        type: 'object',
        properties: {
          fact_id: {
            type: 'string',
            description: 'The ID of the fact to delete.',
          },
        },
        required: ['fact_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_add_entity',
      description: 'Register a person (family member, friend, colleague), project, or concept in the entity relationship graph.',
      parameters: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'Full name or identifier (e.g. "Mom", "Ahmed Ali", "Project Carbon").',
          },
          type: {
            type: 'string',
            description: 'Type: "person", "project", "tool", "place", or "concept".',
          },
          relationship_to_user: {
            type: 'string',
            description: 'Relationship to Othman (e.g. "mother", "close_friend", "manager", "client").',
          },
          description: {
            type: 'string',
            description: 'Short profile or description.',
          },
        },
        required: ['name', 'type'],
      },
    },
  },
];

export async function handleMemoryToolCall(
  toolName: string,
  args: Record<string, any>
): Promise<any> {
  const engine = CognitiveEngine.getInstance();

  switch (toolName) {
    case 'memory_query': {
      const results = engine.searchAllMemory(args.query);
      return {
        success: true,
        summary: `Found ${results.facts.length} facts, ${results.entities.length} entities, ${results.relations.length} relations`,
        data: results,
      };
    }

    case 'memory_store_fact': {
      let entityId: string | undefined;
      if (args.entity_name) {
        const ent = engine.getEntityByName(args.entity_name);
        entityId = ent ? ent.id : engine.addEntity(args.entity_name, 'concept');
      }
      const factId = engine.storeFact(
        args.content,
        args.category || 'general',
        entityId,
        'carbon_autonomous'
      );
      return { success: true, message: `Fact stored successfully`, fact_id: factId };
    }

    case 'memory_update_fact': {
      const ok = engine.updateFact(args.fact_id, args.new_content, args.reason);
      return ok
        ? { success: true, message: `Fact ${args.fact_id} updated` }
        : { success: false, error: `Fact ${args.fact_id} not found` };
    }

    case 'memory_dispute_fact': {
      const ok = engine.disputeFact(args.fact_id, args.correction);
      return ok
        ? { success: true, message: `Fact disputed and corrected` }
        : { success: false, error: `Fact ${args.fact_id} not found` };
    }

    case 'memory_delete_fact': {
      const ok = engine.deleteFact(args.fact_id);
      return ok
        ? { success: true, message: `Fact ${args.fact_id} deleted` }
        : { success: false, error: `Fact ${args.fact_id} not found` };
    }

    case 'memory_add_entity': {
      const id = engine.addEntity(
        args.name,
        args.type,
        args.relationship_to_user,
        args.description
      );
      return { success: true, message: `Entity registered`, entity_id: id };
    }

    default:
      throw new Error(`Unknown memory tool: ${toolName}`);
  }
}
