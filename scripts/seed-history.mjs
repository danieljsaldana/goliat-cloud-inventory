import { loadLocalEnv } from '../server/load-env.mjs';
import { assertSchemaReady } from '../server/database/status.mjs';
import { closePool } from '../server/db.mjs';
import { seedHistory } from '../server/seed/seedHistory.mjs';
import { demoFrame, DEMO_DAYS } from './demo-history.mjs';

try {
  loadLocalEnv();
  await assertSchemaReady();
  console.log(JSON.stringify(await seedHistory(demoFrame, DEMO_DAYS)));
} finally {
  await closePool();
}
