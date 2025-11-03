const path = require('path');
const Database = require('better-sqlite3');

const dbPath = path.join(__dirname, '..', 'data', 'events.db');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  source_event_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  starts_at TEXT,
  ends_at TEXT,
  location TEXT,
  price TEXT,
  category TEXT,
  url TEXT,
  image_url TEXT,
  raw_data TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(source, source_event_id)
);
`);

const existingColumns = db
  .prepare("PRAGMA table_info(events)")
  .all()
  .map((column) => column.name);

if (!existingColumns.includes('category')) {
  db.exec(`ALTER TABLE events ADD COLUMN category TEXT;`);
}

module.exports = db;
