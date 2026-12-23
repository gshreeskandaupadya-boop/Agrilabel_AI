import fs from 'node:fs';
import { loadEnvFile } from 'node:process';

// Load .env if present
if (fs.existsSync('.env')) loadEnvFile('.env');

import { createAdminUser } from '../server/auth.js';
import { getDb, closeDb } from '../server/db.js';

async function main() {
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;

  if (!username || !password) {
    console.error('Error: ADMIN_USERNAME and ADMIN_PASSWORD must be set in environment or .env file.');
    process.exit(1);
  }

  if (password.length < 8) {
    console.error('Error: ADMIN_PASSWORD must be at least 8 characters.');
    process.exit(1);
  }

  console.log('Connecting to MongoDB...');
  try {
    await getDb();
    console.log('✓ Connected to MongoDB');
  } catch (err) {
    console.error('✗ MongoDB connection failed:', err);
    process.exit(1);
  }

  console.log(`Creating admin user "${username}"...`);
  try {
    const admin = await createAdminUser(username, password);
    console.log('✓ Admin user created successfully');
    console.log(`  Username: ${admin.username}`);
    console.log(`  Role: ${admin.role}`);
    console.log(`  Created: ${admin.createdAt}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('✗ Failed to create admin:', msg);
    process.exit(1);
  }

  await closeDb();
  console.log('Done.');
}

main();
