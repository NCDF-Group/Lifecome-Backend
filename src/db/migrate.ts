import 'dotenv/config';

import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

/**
 * Standalone migration runner: `npm run db:migrate`. Kept separate from the Nest app so CI/CD
 * can run it as its own step before the app deploys, and so it never needs the full DI container.
 */
async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set.');
  }

  const sql = postgres(databaseUrl, { max: 1 });
  const db = drizzle(sql);

  console.log('Applying migrations from ./drizzle ...');
  await migrate(db, { migrationsFolder: './drizzle' });
  console.log('Migrations applied.');

  // Close within 5 seconds, and exit even if a connection lingers: a deploy waits on this process
  // finishing, and the container's CMD only starts the API once it has.
  await sql.end({ timeout: 5 });
}

main().then(() => process.exit(0)).catch((error: unknown) => {
  console.error('Migration failed:', error);
  process.exit(1);
});
