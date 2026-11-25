import { DatabaseSync } from 'node:sqlite';
import * as path from 'node:path';
import * as fs from 'node:fs';

export class MemoryDatabase {
  private static instance: MemoryDatabase;
  private db: DatabaseSync;
  private dbPath: string;

  private constructor() {
    const storageDir = path.resolve(process.cwd(), 'storage', 'memory');
    if (!fs.existsSync(storageDir)) {
      fs.mkdirSync(storageDir, { recursive: true });
    }
    this.dbPath = path.join(storageDir, 'carbon.sqlite');
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.initTables();
  }

  public static getInstance(): MemoryDatabase {
    if (!MemoryDatabase.instance) {
      MemoryDatabase.instance = new MemoryDatabase();
    }
    return MemoryDatabase.instance;
  }

  public getDb(): DatabaseSync {
    return this.db;
  }

  public getPath(): string {
    return this.dbPath;
  }

  private initTables(): void {
    // Entities (people, projects, concepts, places)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS entities (
        id TEXT PRIMARY KEY,
        name TEXT UNIQUE NOT NULL,
        type TEXT NOT NULL,
        relationship_to_user TEXT,
        description TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    // Entity Relations (Graph links: Othman -> friend_of -> Ahmed)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS entity_relations (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        relation_type TEXT NOT NULL,
        confidence REAL DEFAULT 1.0,
        created_at INTEGER NOT NULL
      );
    `);

    // Facts (Preferences, personal facts, rules, credentials metadata)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS facts (
        id TEXT PRIMARY KEY,
        entity_id TEXT,
        category TEXT NOT NULL,
        content TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        source TEXT NOT NULL,
        confidence REAL DEFAULT 1.0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    // Specific Behavioral & Personality Traits
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS traits (
        id TEXT PRIMARY KEY,
        subject TEXT NOT NULL,
        trait_name TEXT NOT NULL,
        trait_value TEXT NOT NULL,
        notes TEXT,
        created_at INTEGER NOT NULL
      );
    `);

    // Ambient Behavior Tracking Logs (desktop activity, open windows, focus sessions)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS behavior_logs (
        id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        active_window TEXT NOT NULL,
        app_name TEXT NOT NULL,
        activity_summary TEXT,
        tags TEXT
      );
    `);

    // Complete Interaction History across all 4 interfaces
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS interactions (
        id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        interface TEXT NOT NULL,
        user_input TEXT NOT NULL,
        carbon_response TEXT NOT NULL,
        latency_ms INTEGER
      );
    `);

    // Linguistic Style Profiles (WhatsApp tone, formal email tone, common slang/vocabulary)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS style_profiles (
        id TEXT PRIMARY KEY,
        target TEXT UNIQUE NOT NULL,
        tone TEXT NOT NULL,
        vocabulary_rules TEXT,
        common_phrases TEXT,
        raw_observations TEXT,
        updated_at INTEGER NOT NULL
      );
    `);

    // Background & Parallel Task Supervisor Tracking
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        progress TEXT,
        result TEXT,
        error TEXT,
        started_at INTEGER NOT NULL,
        finished_at INTEGER
      );
    `);

    // Zero-LLM Deterministic Cron Watches (ProactiveScheduler)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS cron_watches (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        watch_type TEXT NOT NULL,
        target TEXT,
        interval_sec INTEGER NOT NULL DEFAULT 30,
        target_channel TEXT NOT NULL DEFAULT 'telegram',
        notify_prompt TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        one_shot INTEGER NOT NULL DEFAULT 0,
        last_state TEXT,
        last_checked_at INTEGER,
        created_at INTEGER NOT NULL
      );
    `);

    // Persistent Runtime Preferences & Cross-Interface State
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS app_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    // Performance Indexes
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_entities_name ON entities(name);
      CREATE INDEX IF NOT EXISTS idx_facts_category ON facts(category);
      CREATE INDEX IF NOT EXISTS idx_facts_status ON facts(status);
      CREATE INDEX IF NOT EXISTS idx_behavior_timestamp ON behavior_logs(timestamp);
      CREATE INDEX IF NOT EXISTS idx_interactions_timestamp ON interactions(timestamp);
      CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
      CREATE INDEX IF NOT EXISTS idx_cron_enabled ON cron_watches(enabled);
    `);
  }
}
