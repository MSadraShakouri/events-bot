import { newId } from "./users";
import {
  validateFormDefinition,
  type FormDefinition,
  type FormFieldDefinition,
} from "../core/forms";

/**
 * Versioned form persistence (PLAN §5.2).
 *
 * A form has many versions. Only one version is current at a time. Versions
 * are immutable after creation: editing a form creates a new version, so an
 * application can always be interpreted against the exact definition it was
 * submitted with.
 */

export interface StoredForm {
  id: string;
  creatorUserId: string;
  /** The single event this form belongs to, or null for legacy unattached forms. */
  eventId: string | null;
  title: string;
  description: string | null;
  outro: string | null;
  status: "draft" | "published" | "archived";
  currentVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredFormWithDefinition extends StoredForm {
  versionId: string;
  definition: FormDefinition;
}

interface FormRow {
  id: string;
  creator_user_id: string;
  event_id?: string | null;
  title: string;
  description: string | null;
  outro?: string | null;
  status: StoredForm["status"];
  current_version: number;
  created_at: string;
  updated_at: string;
}

interface VersionRow {
  id: string;
  form_id: string;
  version_number: number;
  definition_json: string;
  is_current: number;
  created_at: string;
}

interface FieldRow {
  id: string;
  form_version_id: string;
  stable_key: string;
  label: string;
  field_type: FormFieldDefinition["type"];
  required: number;
  options_json: string | null;
  condition_json: string | null;
  profile_field_key: string | null;
  sort_order: number;
}

const now = () => new Date().toISOString();

function toStoredForm(row: FormRow): StoredForm {
  return {
    id: row.id,
    creatorUserId: row.creator_user_id,
    eventId: row.event_id ?? null,
    title: row.title,
    description: row.description,
    outro: row.outro ?? null,
    status: row.status,
    currentVersion: row.current_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function definitionFromRows(fields: FieldRow[]): FormDefinition {
  return {
    fields: fields.map((row) => ({
      stableKey: row.stable_key,
      label: row.label,
      type: row.field_type,
      required: row.required === 1,
      ...(row.options_json ? { options: JSON.parse(row.options_json) as string[] } : {}),
      ...(row.condition_json ? { condition: JSON.parse(row.condition_json) as FormFieldDefinition["condition"] } : {}),
      ...(row.profile_field_key ? { profileFieldKey: row.profile_field_key } : {}),
      sortOrder: row.sort_order,
    })),
  };
}

function assertValidDefinition(definition: FormDefinition): void {
  const errors = validateFormDefinition(definition);
  if (errors.length > 0) throw new Error(errors.join(" "));
}

/** Create a private draft form with version 1 as the current version. */
export async function createForm(
  db: D1Database,
  creatorUserId: string,
  title: string,
  definition: FormDefinition,
  description?: string,
  outro?: string,
  eventId?: string | null,
): Promise<StoredFormWithDefinition> {
  assertValidDefinition(definition);
  if (!title.trim()) throw new Error("عنوان فرم نمی‌تواند خالی باشد.");

  const ts = now();
  const formId = newId();
  const versionId = newId();

  await db.batch([
    db
      .prepare(
        `INSERT INTO forms (id, creator_user_id, event_id, title, description, outro, status, current_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'draft', 1, ?, ?)`,
      )
      .bind(formId, creatorUserId, eventId ?? null, title.trim(), description?.trim() || null, outro?.trim() || null, ts, ts),
    db
      .prepare(
        `INSERT INTO form_versions (id, form_id, version_number, definition_json, is_current, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`,
      )
      .bind(versionId, formId, 1, JSON.stringify(definition), ts),
    ...definition.fields.map((field, index) =>
      db
        .prepare(
          `INSERT INTO form_fields
             (id, form_version_id, stable_key, label, field_type, required, options_json, condition_json, profile_field_key, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          newId(),
          versionId,
          field.stableKey,
          field.label,
          field.type,
          field.required ? 1 : 0,
          field.options ? JSON.stringify(field.options) : null,
          field.condition ? JSON.stringify(field.condition) : null,
          field.profileFieldKey ?? null,
          field.sortOrder ?? index,
        ),
    ),
  ]);

  return {
    id: formId,
    creatorUserId,
    eventId: eventId ?? null,
    title: title.trim(),
    description: description?.trim() || null,
    outro: outro?.trim() || null,
    status: "draft",
    currentVersion: 1,
    createdAt: ts,
    updatedAt: ts,
    versionId,
    definition,
  };
}

/** Append a new current version without mutating any previous version. */
export async function createFormVersion(
  db: D1Database,
  formId: string,
  definition: FormDefinition,
): Promise<StoredFormWithDefinition> {
  assertValidDefinition(definition);

  const formRow = await db.prepare(`SELECT * FROM forms WHERE id = ?`).bind(formId).first<FormRow>();
  if (!formRow) throw new Error("form not found");

  const maxRow = await db
    .prepare(`SELECT MAX(version_number) AS max_version FROM form_versions WHERE form_id = ?`)
    .bind(formId)
    .first<{ max_version: number | null }>();
  const nextVersion = (maxRow?.max_version ?? formRow.current_version) + 1;
  const versionId = newId();
  const ts = now();

  await db
    .prepare(`UPDATE form_versions SET is_current = 0 WHERE form_id = ? AND is_current = 1`)
    .bind(formId)
    .run();

  await db.batch([
    db
      .prepare(
        `INSERT INTO form_versions (id, form_id, version_number, definition_json, is_current, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`,
      )
      .bind(versionId, formId, nextVersion, JSON.stringify(definition), ts),
    ...definition.fields.map((field, index) =>
      db
        .prepare(
          `INSERT INTO form_fields
             (id, form_version_id, stable_key, label, field_type, required, options_json, condition_json, profile_field_key, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          newId(),
          versionId,
          field.stableKey,
          field.label,
          field.type,
          field.required ? 1 : 0,
          field.options ? JSON.stringify(field.options) : null,
          field.condition ? JSON.stringify(field.condition) : null,
          field.profileFieldKey ?? null,
          field.sortOrder ?? index,
        ),
    ),
    db
      .prepare(`UPDATE forms SET current_version = ?, updated_at = ? WHERE id = ?`)
      .bind(nextVersion, ts, formId),
  ]);

  return {
    ...toStoredForm(formRow),
    currentVersion: nextVersion,
    updatedAt: ts,
    versionId,
    definition,
  };
}

export async function getFormWithDefinition(db: D1Database, formId: string): Promise<StoredFormWithDefinition | null> {
  const formRow = await db.prepare(`SELECT * FROM forms WHERE id = ?`).bind(formId).first<FormRow>();
  if (!formRow) return null;

  const versionRow = await db
    .prepare(`SELECT * FROM form_versions WHERE form_id = ? AND is_current = 1 ORDER BY version_number DESC LIMIT 1`)
    .bind(formId)
    .first<VersionRow>();
  if (!versionRow) return null;

  const fieldRows = await db
    .prepare(`SELECT * FROM form_fields WHERE form_version_id = ? ORDER BY sort_order ASC, stable_key ASC`)
    .bind(versionRow.id)
    .all<FieldRow>();

  return {
    ...toStoredForm(formRow),
    versionId: versionRow.id,
    definition: definitionFromRows(fieldRows.results),
  };
}

/** Title/intro/outro are form metadata, not a new version (PLAN §5.2 covers fields). */
export async function updateFormMeta(
  db: D1Database,
  formId: string,
  meta: { title?: string; description?: string | null; outro?: string | null },
): Promise<void> {
  const sets: string[] = [];
  const args: unknown[] = [];
  if (meta.title !== undefined) { sets.push("title = ?"); args.push(meta.title.trim()); }
  if (meta.description !== undefined) { sets.push("description = ?"); args.push(meta.description?.trim() || null); }
  if (meta.outro !== undefined) { sets.push("outro = ?"); args.push(meta.outro?.trim() || null); }
  if (!sets.length) return;
  sets.push("updated_at = ?");
  args.push(now(), formId);
  await db.prepare(`UPDATE forms SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
}

export async function listFormsByCreator(db: D1Database, creatorUserId: string): Promise<StoredForm[]> {
  const rows = await db
    .prepare(`SELECT * FROM forms WHERE creator_user_id = ? ORDER BY created_at DESC`)
    .bind(creatorUserId)
    .all<FormRow>();
  return rows.results.map(toStoredForm);
}

/** Forms belonging to one event (an event may have several, one per round). */
export async function listFormsByEvent(db: D1Database, eventId: string): Promise<StoredForm[]> {
  const rows = await db
    .prepare(`SELECT * FROM forms WHERE event_id = ? ORDER BY created_at DESC`)
    .bind(eventId)
    .all<FormRow>();
  return rows.results.map(toStoredForm);
}

/** Legacy standalone forms (created before forms lived under events) — claimable from an event. */
export async function listUnattachedFormsByCreator(db: D1Database, creatorUserId: string): Promise<StoredForm[]> {
  const rows = await db
    .prepare(`SELECT * FROM forms WHERE creator_user_id = ? AND event_id IS NULL ORDER BY created_at DESC`)
    .bind(creatorUserId)
    .all<FormRow>();
  return rows.results.map(toStoredForm);
}

/** Attach a form to its single event. Refuses when already attached elsewhere. */
export async function attachFormToEvent(db: D1Database, formId: string, eventId: string): Promise<boolean> {
  const row = await db.prepare(`SELECT * FROM forms WHERE id = ?`).bind(formId).first<FormRow>();
  if (!row || (row.event_id ?? null) !== null) return false;
  await db.prepare(`UPDATE forms SET event_id = ?, updated_at = ? WHERE id = ?`).bind(eventId, now(), formId).run();
  return true;
}
