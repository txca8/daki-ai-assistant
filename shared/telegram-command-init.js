// Distributed once-only initialization for Telegram command registration.
// Local WeakMap avoids D1 reads on every update; a D1 lease coordinates isolates.
const initializationByDatabase = new WeakMap();

export async function runTelegramCommandRegistrationOnce(db, stateKey, register) {
  if (!db || (typeof db !== "object" && typeof db !== "function")) {
    throw new Error("D1 binding DB is missing");
  }
  if (typeof register !== "function") throw new TypeError("register must be a function");

  const local = initializationByDatabase.get(db);
  if (local?.promise) {
    await local.promise;
    return;
  }
  if (local?.retryAfter && Date.now() < local.retryAfter) return;

  const pending = (async () => {
    const leaseToken = `running:${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const claim = await db.prepare(`
      INSERT INTO system_daki_state(system_scope,state_key,state_value,updated_at)
      VALUES('bot',?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(system_scope,state_key) DO UPDATE SET
        state_value=excluded.state_value, updated_at=CURRENT_TIMESTAMP
      WHERE system_daki_state.state_value != '1'
        AND (
          system_daki_state.state_value NOT LIKE 'running:%'
          OR system_daki_state.updated_at < datetime('now','-5 minutes')
        )
      RETURNING state_value
    `).bind(stateKey, leaseToken).first();

    if (claim?.state_value !== leaseToken) {
      // Distinguish a completed marker from another isolate's active lease.
      // A completed marker is cached permanently in this isolate; an active
      // lease is retried later without issuing a D1 query on every update.
      const current = await db.prepare(
        "SELECT state_value FROM system_daki_state WHERE system_scope='bot' AND state_key=?"
      ).bind(stateKey).first();
      return current?.state_value === "1";
    }

    try {
      await register();
      await db.prepare(`
        UPDATE system_daki_state
        SET state_value='1', updated_at=CURRENT_TIMESTAMP
        WHERE system_scope='bot' AND state_key=? AND state_value=?
      `).bind(stateKey, leaseToken).run();
      return true;
    } catch (error) {
      await db.prepare(`
        DELETE FROM system_daki_state
        WHERE system_scope='bot' AND state_key=? AND state_value=?
      `).bind(stateKey, leaseToken).run().catch(() => {});
      throw error;
    }
  })();

  initializationByDatabase.set(db, { promise: pending });
  try {
    const registered = await pending;
    if (!registered) {
      initializationByDatabase.set(db, { retryAfter: Date.now() + 60_000 });
    }
  } catch (error) {
    initializationByDatabase.set(db, { retryAfter: Date.now() + 60_000 });
    throw error;
  }
}
