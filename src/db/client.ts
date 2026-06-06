import { Database } from 'bun:sqlite';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import { resolveOrchestratorDbPath } from '../storage-paths';

function applyPragmas(connection: Database): void {
  connection.run('PRAGMA journal_mode = WAL');
  connection.run('PRAGMA busy_timeout = 5000');
  connection.run('PRAGMA foreign_keys = ON');
  connection.run('PRAGMA synchronous = NORMAL');
}

let activeDbPath = '';

function openDatabase(dbPath = resolveOrchestratorDbPath()): Database {
  mkdirSync(dirname(dbPath), { recursive: true });
  const connection = new Database(dbPath);
  applyPragmas(connection);
  activeDbPath = dbPath;
  return connection;
}

export let db = openDatabase();

export function getActiveDbPath(): string {
  return activeDbPath;
}

export function closeDbConnection(): void {
  db.close();
}

export function reopenDbConnection(): void {
  db = openDatabase();
}

// Transaction helper
export function transaction<T>(fn: () => T): T {
  return db.transaction(fn)();
}

// --- Savepoint helpers (nestable transaction units) ---
//
// Repo writes use SAVEPOINTs instead of raw `BEGIN TRANSACTION` so they
// COMPOSE: a write stays atomic when called standalone (a savepoint opened
// outside a transaction implicitly starts one; releasing the outermost
// savepoint commits it) AND nests inside an outer transaction()/savepoint
// without the SQLite "cannot start a transaction within a transaction" error.
// This is what lets composeStory wrap many repo writes in ONE atomic
// transaction instead of relying on best-effort compensation.
//
// Names are fixed internal identifiers (never user input). Distinct per repo
// function so a nested call never mis-targets an enclosing savepoint.
export function savepoint(name: string): void {
  db.run(`SAVEPOINT ${name}`);
}

export function releaseSavepoint(name: string): void {
  db.run(`RELEASE SAVEPOINT ${name}`);
}

export function rollbackToSavepoint(name: string): void {
  db.run(`ROLLBACK TO SAVEPOINT ${name}`);
  db.run(`RELEASE SAVEPOINT ${name}`);
}

// UUID helper - generates a random UUID v4 as hex string (no dashes)
export function generateId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Timestamp helper
export function now(): string {
  return new Date().toISOString();
}
