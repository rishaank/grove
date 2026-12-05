const fs = require('node:fs/promises');
const path = require('node:path');
const { Client } = require('pg');

async function migrate() {
  const connectionString = process.env.GROVE_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Set GROVE_DATABASE_URL or DATABASE_URL before migrating.');
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query(await fs.readFile(path.join(__dirname, 'accounts.sql'), 'utf8'));
  } finally {
    await client.end();
  }
  console.log('Grove account tables are ready.');
}

migrate().catch(error => {
  console.error('Grove account migration failed:', error.code || error.message);
  process.exitCode = 1;
});
