import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';

const arg = process.argv[2];
if (!arg) {
  console.error('Usage: npx tsx scripts/migrate.ts <path-to-sql-file>');
  process.exit(1);
}

const fullPath = path.resolve(arg);
const content = readFileSync(fullPath, 'utf-8');

const statements = content
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter((s) => s.length > 0);

async function main() {
  const { db } = await import('../src/lib/db');
  console.log(`Applying ${statements.length} statement(s) from ${arg}`);
  for (const stmt of statements) {
    const preview = stmt.slice(0, 70).replace(/\s+/g, ' ');
    console.log(`  > ${preview}${stmt.length > 70 ? '…' : ''}`);
    await db.execute(sql.raw(stmt));
  }
  console.log('Migration applied.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
