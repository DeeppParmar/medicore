import fs from 'node:fs';
import path from 'node:path';
import { execSql, query, closeDb } from './client';

export async function runMigrations(): Promise<string[]> {
  const distMigrations = path.resolve(__dirname, 'migrations');
  const srcMigrations = path.resolve(__dirname, '../../src/db/migrations');
  const migrationsDir = fs.existsSync(distMigrations) ? distMigrations : srcMigrations;
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  await execSql(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const appliedRes = await query<{ version: string }>('SELECT version FROM schema_migrations');
  const applied = new Set(appliedRes.rows.map((r) => r.version));
  const newlyApplied: string[] = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await execSql(sql);
    await query('INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING', [file]);
    newlyApplied.push(file);
  }

  return newlyApplied;
}

if (require.main === module) {
  runMigrations()
    .then(async (applied) => {
      console.log('Migrations applied:', applied.length ? applied.join(', ') : 'none (up to date)');
      await closeDb();
    })
    .catch(async (err) => {
      console.error('Migration failed:', err);
      await closeDb();
      process.exit(1);
    });
}
