import { PROFILE_FIELDS, FIELD_BY_KEY } from "../core/profileFields";

export type Profile = Record<string, string | null>;

const COLUMNS = PROFILE_FIELDS.map((f) => f.key).join(", ");

export async function getProfile(db: D1Database, userId: string): Promise<Profile> {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM profiles WHERE user_id = ?`)
    .bind(userId)
    .first<Record<string, string | null>>();
  const profile: Profile = {};
  for (const f of PROFILE_FIELDS) profile[f.key] = row?.[f.key] ?? null;
  return profile;
}

export async function updateProfileField(db: D1Database, userId: string, key: string, value: string): Promise<void> {
  if (!FIELD_BY_KEY.has(key)) throw new Error(`unknown profile field: ${key}`);
  // Column name comes from the allowlist above (FIELD_BY_KEY), never from user input.
  await db
    .prepare(`UPDATE profiles SET ${key} = ?, updated_at = ? WHERE user_id = ?`)
    .bind(value, new Date().toISOString(), userId)
    .run();
}
