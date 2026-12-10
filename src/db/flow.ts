/** Persisted wizard/flow state (PLAN §5.2) — survives /start and interruptions. */

export interface FlowState {
  flow: string;
  step: string;
  context: Record<string, unknown>;
}

export async function getFlow(db: D1Database, userId: string, platform: string): Promise<FlowState | null> {
  const row = await db
    .prepare(`SELECT state_json FROM flow_sessions WHERE user_id = ? AND platform = ?`)
    .bind(userId, platform)
    .first<{ state_json: string }>();
  if (!row) return null;
  try {
    return JSON.parse(row.state_json) as FlowState;
  } catch {
    return null;
  }
}

export async function saveFlow(db: D1Database, userId: string, platform: string, state: FlowState): Promise<void> {
  await db
    .prepare(
      `INSERT OR REPLACE INTO flow_sessions (user_id, platform, state_json, updated_at) VALUES (?, ?, ?, ?)`,
    )
    .bind(userId, platform, JSON.stringify(state), new Date().toISOString())
    .run();
}

export async function clearFlow(db: D1Database, userId: string, platform: string): Promise<void> {
  await db.prepare(`DELETE FROM flow_sessions WHERE user_id = ? AND platform = ?`).bind(userId, platform).run();
}
