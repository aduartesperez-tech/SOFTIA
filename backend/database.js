'use strict';

/**
 * SQLite via sql.js (pure JavaScript — no native compilation required).
 *
 * Exports a synchronous `db` proxy whose API matches better-sqlite3:
 *   db.prepare(sql).get(...params)   → row object | undefined
 *   db.prepare(sql).all(...params)   → row object[]
 *   db.prepare(sql).run(...params)   → { lastInsertRowid, changes }
 *   db.exec(sql)                     → run DDL / multi-statement SQL
 *   db.pragma(str)                   → no-op (compatibility shim)
 *
 * Call `await initDb()` once before starting the server.
 * All writes are immediately flushed to disk.
 */

const path    = require('path');
const fs      = require('fs');
const bcrypt  = require('bcryptjs');

const DB_PATH = path.join(__dirname, 'softia.db');

let _sqlDb = null;

// ── Helpers ───────────────────────────────────────────────────
function normaliseParams(args) {
  if (args.length === 0) return [];
  if (args.length === 1 && Array.isArray(args[0])) return args[0];
  return Array.from(args);
}

function flush() {
  const data = _sqlDb.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

// ── Statement wrapper ─────────────────────────────────────────
class Stmt {
  constructor(sql) { this._sql = sql; }

  run(...args) {
    const params = normaliseParams(args);
    _sqlDb.run(this._sql, params);
    const rowid   = (_sqlDb.exec('SELECT last_insert_rowid()')[0]?.values[0][0]) ?? 0;
    const changes = _sqlDb.getRowsModified();
    flush();
    return { lastInsertRowid: rowid, changes };
  }

  get(...args) {
    const params = normaliseParams(args);
    const stmt = _sqlDb.prepare(this._sql);
    stmt.bind(params);
    const row = stmt.step() ? stmt.getAsObject() : undefined;
    stmt.free();
    return row;
  }

  all(...args) {
    const params = normaliseParams(args);
    const stmt = _sqlDb.prepare(this._sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  }
}

// ── Public db object (same API as better-sqlite3) ─────────────
const db = {
  pragma()     { /* no-op — compatibility shim */ },
  exec(sql)    { _sqlDb.run(sql); flush(); },
  prepare(sql) { return new Stmt(sql); },
};

// ── Async initialiser ─────────────────────────────────────────
async function initDb() {
  const initSqlJs = require('sql.js');

  const SQL = await initSqlJs({
    locateFile: f => path.join(path.dirname(require.resolve('sql.js')), f),
  });

  _sqlDb = fs.existsSync(DB_PATH)
    ? new SQL.Database(fs.readFileSync(DB_PATH))
    : new SQL.Database();

  // ── Schema ─────────────────────────────────────────────────
  _sqlDb.run(`
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT    UNIQUE NOT NULL,
      password_hash TEXT    NOT NULL,
      is_admin      INTEGER NOT NULL DEFAULT 0,
      created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Migration: add is_admin to existing databases that lack it
  try {
    _sqlDb.run(`ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0`);
  } catch (_) { /* column already exists — ignore */ }

  _sqlDb.run(`
    CREATE TABLE IF NOT EXISTS conversations (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id            INTEGER NOT NULL,
      chatbot_name       TEXT    NOT NULL DEFAULT 'Assistant',
      personality_prompt TEXT    NOT NULL DEFAULT 'You are a helpful assistant.',
      created_at         DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  _sqlDb.run(`
    CREATE TABLE IF NOT EXISTS messages (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      role            TEXT    NOT NULL CHECK(role IN ('user', 'assistant')),
      content         TEXT    NOT NULL,
      timestamp       DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    )
  `);

  flush();

  // ── Auto-create admin from env vars ────────────────────────
  const adminUser = process.env.ADMIN_USERNAME;
  const adminPass = process.env.ADMIN_PASSWORD;

  if (adminUser && adminPass) {
    const existing = db.prepare('SELECT id, is_admin FROM users WHERE username = ?').get(adminUser);

    if (!existing) {
      const hash = await bcrypt.hash(adminPass, 12);
      db.prepare('INSERT INTO users (username, password_hash, is_admin) VALUES (?, ?, 1)').run(adminUser, hash);
      console.log(`  ✦ Admin account created → "${adminUser}"`);
    } else if (!existing.is_admin) {
      db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(existing.id);
      console.log(`  ✦ Existing user "${adminUser}" promoted to admin`);
    }
  }

  console.log('  ✦ Database ready →', DB_PATH);
}

module.exports          = db;
module.exports.initDb   = initDb;
