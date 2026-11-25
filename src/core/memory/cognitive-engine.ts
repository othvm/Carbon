import { MemoryDatabase } from './database.js';
import * as crypto from 'node:crypto';

export interface EntityRecord {
  id: string;
  name: string;
  type: string;
  relationship_to_user?: string | null;
  description?: string | null;
  created_at: number;
  updated_at: number;
}

export interface FactRecord {
  id: string;
  entity_id?: string | null;
  category: string;
  content: string;
  status: 'active' | 'superseded' | 'disputed' | 'deleted';
  source: string;
  confidence: number;
  created_at: number;
  updated_at: number;
}

export interface TraitRecord {
  id: string;
  subject: string;
  trait_name: string;
  trait_value: string;
  notes?: string | null;
  created_at: number;
}

export class CognitiveEngine {
  private static instance: CognitiveEngine;
  private db = MemoryDatabase.getInstance().getDb();

  public static getInstance(): CognitiveEngine {
    if (!CognitiveEngine.instance) {
      CognitiveEngine.instance = new CognitiveEngine();
    }
    return CognitiveEngine.instance;
  }

  // --- ENTITY MANAGEMENT ---
  public addEntity(
    name: string,
    type: string,
    relationshipToUser?: string,
    description?: string
  ): string {
    const existing = this.getEntityByName(name);
    const now = Date.now();

    if (existing) {
      const stmt = this.db.prepare(`
        UPDATE entities
        SET type = ?, relationship_to_user = COALESCE(?, relationship_to_user),
            description = COALESCE(?, description), updated_at = ?
        WHERE id = ?
      `);
      stmt.run(type, relationshipToUser || null, description || null, now, existing.id);
      return existing.id;
    }

    const id = `ent_${crypto.randomUUID().substring(0, 8)}`;
    const stmt = this.db.prepare(`
      INSERT INTO entities (id, name, type, relationship_to_user, description, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(id, name.trim(), type.trim(), relationshipToUser || null, description || null, now, now);
    return id;
  }

  public getEntityByName(name: string): EntityRecord | undefined {
    const stmt = this.db.prepare(`SELECT * FROM entities WHERE LOWER(name) = LOWER(?)`);
    return stmt.get(name.trim()) as EntityRecord | undefined;
  }

  public getEntityById(id: string): EntityRecord | undefined {
    const stmt = this.db.prepare(`SELECT * FROM entities WHERE id = ?`);
    return stmt.get(id) as EntityRecord | undefined;
  }

  public linkEntities(
    sourceId: string,
    targetId: string,
    relationType: string,
    confidence: number = 1.0
  ): string {
    const id = `rel_${crypto.randomUUID().substring(0, 8)}`;
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT INTO entity_relations (id, source_id, target_id, relation_type, confidence, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(id, sourceId, targetId, relationType.trim(), confidence, now);
    return id;
  }

  // --- FACT MANAGEMENT (CRUD) ---
  public storeFact(
    content: string,
    category: string = 'general',
    entityId?: string,
    source: string = 'user_direct',
    confidence: number = 1.0
  ): string {
    const id = `fact_${crypto.randomUUID().substring(0, 8)}`;
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT INTO facts (id, entity_id, category, content, status, source, confidence, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)
    `);
    stmt.run(id, entityId || null, category.trim(), content.trim(), source, confidence, now, now);
    return id;
  }

  public queryFacts(query?: string, category?: string, limit: number = 20): FactRecord[] {
    let sql = `SELECT * FROM facts WHERE status = 'active'`;
    const params: any[] = [];

    if (category) {
      sql += ` AND category = ?`;
      params.push(category);
    }
    if (query && query.trim()) {
      // Split by commas or spaces to find any matching token
      const tokens = query.split(/[,;\s]+/).map(t => t.trim()).filter(t => t.length > 1);
      if (tokens.length > 0) {
        const clauses = tokens.map(() => `content LIKE ?`);
        sql += ` AND (${clauses.join(' OR ')})`;
        for (const tok of tokens) {
          params.push(`%${tok}%`);
        }
      }
    }

    sql += ` ORDER BY updated_at DESC LIMIT ?`;
    params.push(limit);

    const stmt = this.db.prepare(sql);
    return stmt.all(...params) as unknown as FactRecord[];
  }

  public updateFact(factId: string, newContent: string, reason?: string): boolean {
    const existing = this.getFactById(factId);
    if (!existing) return false;

    const now = Date.now();
    // Mark previous fact as superseded
    const superStmt = this.db.prepare(`UPDATE facts SET status = 'superseded', updated_at = ? WHERE id = ?`);
    superStmt.run(now, factId);

    // Insert updated active fact
    const newId = `fact_${crypto.randomUUID().substring(0, 8)}`;
    const insertStmt = this.db.prepare(`
      INSERT INTO facts (id, entity_id, category, content, status, source, confidence, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)
    `);
    const sourceTag = reason ? `updated: ${reason}` : `updated_from_${factId}`;
    insertStmt.run(newId, existing.entity_id || null, existing.category, newContent.trim(), sourceTag, existing.confidence, now, now);
    return true;
  }

  public disputeFact(factId: string, correction: string): boolean {
    const existing = this.getFactById(factId);
    if (!existing) return false;

    const now = Date.now();
    const updateStmt = this.db.prepare(`
      UPDATE facts
      SET status = 'disputed', updated_at = ?
      WHERE id = ?
    `);
    updateStmt.run(now, factId);

    // Add correction as a new active fact
    this.storeFact(correction, existing.category, existing.entity_id || undefined, `dispute_correction_of_${factId}`);
    return true;
  }

  public deleteFact(factId: string): boolean {
    const now = Date.now();
    const stmt = this.db.prepare(`UPDATE facts SET status = 'deleted', updated_at = ? WHERE id = ?`);
    const result = stmt.run(now, factId);
    return Number(result.changes) > 0;
  }

  public getFactById(factId: string): FactRecord | undefined {
    const stmt = this.db.prepare(`SELECT * FROM facts WHERE id = ?`);
    return stmt.get(factId) as FactRecord | undefined;
  }

  // --- TRAITS & BEHAVIOR OBSERVATIONS ---
  public addTrait(subject: string, traitName: string, traitValue: string, notes?: string): string {
    const id = `trt_${crypto.randomUUID().substring(0, 8)}`;
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT INTO traits (id, subject, trait_name, trait_value, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(id, subject.trim(), traitName.trim(), traitValue.trim(), notes || null, now);
    return id;
  }

  public queryTraits(subject?: string): TraitRecord[] {
    if (subject) {
      const stmt = this.db.prepare(`SELECT * FROM traits WHERE LOWER(subject) = LOWER(?)`);
      return stmt.all(subject.trim()) as unknown as TraitRecord[];
    }
    const stmt = this.db.prepare(`SELECT * FROM traits ORDER BY created_at DESC LIMIT 50`);
    return stmt.all() as unknown as TraitRecord[];
  }

  public logBehavior(
    activeWindow: string,
    appName: string,
    activitySummary: string,
    tags?: string
  ): void {
    const id = `beh_${crypto.randomUUID().substring(0, 8)}`;
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT INTO behavior_logs (id, timestamp, active_window, app_name, activity_summary, tags)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(id, now, activeWindow, appName, activitySummary, tags || null);
  }

  public getRecentBehaviors(limit: number = 10): any[] {
    const stmt = this.db.prepare(`SELECT * FROM behavior_logs ORDER BY timestamp DESC LIMIT ?`);
    return stmt.all(limit) as any[];
  }

  // --- INTERACTIONS HISTORY ---
  public recordInteraction(
    ui: string,
    userInput: string,
    carbonResponse: string,
    latencyMs: number = 0
  ): void {
    const id = `int_${crypto.randomUUID().substring(0, 8)}`;
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT INTO interactions (id, timestamp, interface, user_input, carbon_response, latency_ms)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(id, now, ui, userInput, carbonResponse, latencyMs);
  }

  public getRecentInteractions(limit: number = 10): any[] {
    const stmt = this.db.prepare(`SELECT * FROM interactions ORDER BY timestamp DESC LIMIT ?`);
    return stmt.all(limit) as any[];
  }

  // --- LINGUISTIC STYLE PROFILES ---
  public upsertStyleProfile(
    target: string,
    tone: string,
    vocabularyRules?: string,
    commonPhrases?: string,
    rawObservations?: string
  ): void {
    const now = Date.now();
    const existing = this.getStyleProfile(target);
    if (existing) {
      const stmt = this.db.prepare(`
        UPDATE style_profiles
        SET tone = ?, vocabulary_rules = COALESCE(?, vocabulary_rules),
            common_phrases = COALESCE(?, common_phrases),
            raw_observations = COALESCE(?, raw_observations),
            updated_at = ?
        WHERE target = ?
      `);
      stmt.run(tone, vocabularyRules || null, commonPhrases || null, rawObservations || null, now, target);
    } else {
      const id = `sty_${crypto.randomUUID().substring(0, 8)}`;
      const stmt = this.db.prepare(`
        INSERT INTO style_profiles (id, target, tone, vocabulary_rules, common_phrases, raw_observations, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      stmt.run(id, target, tone, vocabularyRules || null, commonPhrases || null, rawObservations || null, now);
    }
  }

  public getStyleProfile(target: string): any {
    const stmt = this.db.prepare(`SELECT * FROM style_profiles WHERE target = ?`);
    return stmt.get(target);
  }

  // --- COMPREHENSIVE MEMORY RECALL ---
  public searchAllMemory(query: string): {
    entities: EntityRecord[];
    facts: FactRecord[];
    traits: TraitRecord[];
    relations: any[];
  } {
    const tokens = Array.from(
      new Set(
        query
          .split(/[,;\s]+/)
          .map((t) => t.trim())
          .filter((t) => t.length > 1)
      )
    );
    const searchTokens = (tokens.length > 0 ? tokens : [query.trim()]).filter(Boolean).slice(0, 6);
    if (searchTokens.length === 0) {
      return { entities: [], facts: [], traits: [], relations: [] };
    }

    const entWhere = searchTokens.map(() => '(name LIKE ? OR relationship_to_user LIKE ? OR description LIKE ?)').join(' OR ');
    const entParams = searchTokens.flatMap((tok) => [`%${tok}%`, `%${tok}%`, `%${tok}%`]);
    const entities = this.db.prepare(`SELECT * FROM entities WHERE ${entWhere} LIMIT 10`).all(...entParams) as unknown as EntityRecord[];

    const facts = this.queryFacts(query, undefined, 15);

    const traitWhere = searchTokens.map(() => '(subject LIKE ? OR trait_name LIKE ? OR trait_value LIKE ?)').join(' OR ');
    const traits = this.db.prepare(`SELECT * FROM traits WHERE ${traitWhere} LIMIT 10`).all(...entParams) as unknown as TraitRecord[];

    const relWhere = searchTokens.map(() => '(e1.name LIKE ? OR e2.name LIKE ? OR r.relation_type LIKE ?)').join(' OR ');
    const relations = this.db.prepare(`
      SELECT r.*, e1.name as source_name, e2.name as target_name
      FROM entity_relations r
      JOIN entities e1 ON r.source_id = e1.id
      JOIN entities e2 ON r.target_id = e2.id
      WHERE ${relWhere}
      LIMIT 10
    `).all(...entParams) as any[];

    return { entities, facts, traits, relations };
  }
}
