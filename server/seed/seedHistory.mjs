import { getPool, transaction } from '../db.mjs';
import { hasForeignAzureSeed, lockAzureSeedTables } from '../modules/azure/repositories/seed.mjs';
import { publishInventorySnapshot } from '../modules/azure/repositories/publishInventorySnapshot.mjs';
import { validateSnapshot } from '../modules/azure/normalization/validateSnapshot.mjs';
import { SeedError } from './errors.mjs';
import { SEED_SOURCE, SEED_VERSION } from './constants.mjs';

export async function seedHistory(frame, days, pool, env = process.env) {
  if (env.NODE_ENV === 'production')
    throw new SeedError('Historial de prueba deshabilitado en producción.');
  return transaction(async (db) => {
    await lockAzureSeedTables(db);
    if (await hasForeignAzureSeed(db))
      throw new SeedError(
        'El historial de demostración requiere una base vacía o con datos de prueba.',
      );
    const {
      rows: [head],
    } = await db.query(
      `SELECT r.id, r.generated_at, r.metadata FROM inventory_heads h
       JOIN inventory_runs r ON r.id = h.run_id WHERE h.provider = 'azure'`,
    );
    if (head?.metadata.demoHistory) return { skipped: true, runId: head.id };
    const now = head?.generated_at || new Date();
    // If db:seed was already used, keep its snapshot as the head and backfill the earlier dates.
    const result = { runId: head?.id, skipped: false, snapshots: days };
    for (const offset of Array.from({ length: days }, (_, index) => days - index - 1)) {
      if (!offset && head) {
        await db.query("UPDATE inventory_heads SET run_id = $1 WHERE provider = 'azure'", [
          head.id,
        ]);
        await db.query(
          'UPDATE inventory_runs SET metadata = metadata || \'{"demoHistory":true}\' WHERE id = $1',
          [head.id],
        );
        break;
      }
      const { files, metadata } = frame(offset, now);
      if (metadata.source !== SEED_SOURCE || metadata.seedVersion !== SEED_VERSION)
        throw new SeedError('Origen de prueba inválido.');
      validateSnapshot(files, { complete: true });
      const published = await publishInventorySnapshot(db, files, metadata);
      if (!offset) result.runId = published.runId;
    }
    return result;
  }, pool || getPool());
}
