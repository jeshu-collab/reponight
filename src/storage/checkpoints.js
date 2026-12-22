import { DatabaseSync } from 'node:sqlite';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export class Checkpoints {
  constructor(root) {
    this.root = resolve(root);
    mkdirSync(this.root, { recursive: true });
    this.db = new DatabaseSync(join(this.root, 'state.sqlite'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, config TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workflows (
        id TEXT PRIMARY KEY, run_id TEXT NOT NULL, name TEXT NOT NULL,
        status TEXT NOT NULL, error TEXT, UNIQUE(run_id, name)
      );
      CREATE TABLE IF NOT EXISTS checkpoints (
        workflow_id TEXT NOT NULL, stage TEXT NOT NULL, output TEXT NOT NULL,
        completed_at TEXT NOT NULL, PRIMARY KEY(workflow_id, stage)
      );
    `);
  }

  openRun(id, config) {
    id ??= randomUUID();
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error('Invalid run ID');
    const existing = this.db.prepare('SELECT config FROM runs WHERE id = ?').get(id);
    if (existing && existing.config !== JSON.stringify(config)) {
      throw new Error('Run configuration differs from its saved configuration');
    }
    if (!existing) this.db.prepare('INSERT INTO runs VALUES (?, ?, ?)').run(id, JSON.stringify(config), new Date().toISOString());
    return id;
  }

  workflow(runId, name) {
    const id = runId + ':' + name;
    this.db.prepare("INSERT OR IGNORE INTO workflows VALUES (?, ?, ?, 'pending', NULL)").run(id, runId, name);
    return id;
  }

  status(id, status, error = null) {
    this.db.prepare('UPDATE workflows SET status = ?, error = ? WHERE id = ?').run(status, error, id);
    this.event(id, 'workflow.' + status, error ? { error } : {});
  }

  event(id, event, details = {}) {
    const record = { time: new Date().toISOString(), workflowId: id, event, ...details };
    const runId = id.split(':')[0];
    const directory = join(this.root, runId);
    mkdirSync(directory, { recursive: true });
    appendFileSync(join(directory, id.split(':')[1] + '.jsonl'), JSON.stringify(record) + '\n');
  }

  get(id, stage) {
    const row = this.db.prepare('SELECT output FROM checkpoints WHERE workflow_id = ? AND stage = ?').get(id, stage);
    return row ? { found: true, value: JSON.parse(row.output) } : { found: false };
  }

  async stage(id, name, task) {
    const saved = this.get(id, name);
    if (saved.found) {
      this.event(id, 'stage.reused', { stage: name });
      return saved.value;
    }
    this.event(id, 'stage.started', { stage: name });
    const output = await task();
    this.db.prepare('INSERT INTO checkpoints VALUES (?, ?, ?, ?)').run(id, name, JSON.stringify(output), new Date().toISOString());
    this.event(id, 'stage.completed', { stage: name });
    return output;
  }

  close() { this.db.close(); }
}
