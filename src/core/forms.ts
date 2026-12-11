/**
 * Form builder foundation (PLAN §5).
 *
 * This module is deliberately storage-agnostic: it defines the typed form
 * schema, validates definitions, resolves conditional visibility, and
 * validates/normalizes answers. Persistence lives in src/db/forms.ts.
 *
 * Profile fields are first-class: a field of type "profile_field" reuses
 * one of the 14 profile fields. If the participant already has that value
 * saved, forms do not ask again; otherwise the answer is validated with the
 * same rules as the profile editor and will be saved back to the profile
 * by the future application flow.
 */

import {
  FIELD_BY_KEY,
  canonicalPhone,
  parseBirthday,
  toLatinDigits,
} from "./profileFields";

export type FormFieldType =
  | "short_text"
  | "long_text"
  | "number"
  | "date"
  | "phone"
  | "yes_no"
  | "single_choice"
  | "multiple_choice"
  | "file"
  | "info"
  | "heading"
  | "profile_field";

export interface FormCondition {
  /** Stable key of the earlier field whose answer controls visibility. */
  fieldKey: string;
  /** The field is visible when the referenced answer equals this value. */
  equals: string;
}

export interface FormFieldDefinition {
  stableKey: string;
  label: string;
  type: FormFieldType;
  required: boolean;
  options?: string[];
  condition?: FormCondition;
  profileFieldKey?: string;
  sortOrder?: number;
}

export interface FormDefinition {
  fields: FormFieldDefinition[];
}

const FIELD_TYPES = new Set<string>([
  "short_text",
  "long_text",
  "number",
  "date",
  "phone",
  "yes_no",
  "single_choice",
  "multiple_choice",
  "file",
  "info",
  "heading",
  "profile_field",
]);

const KEY_RE = /^[a-z][a-z0-9_]{1,63}$/;

/** Validate a builder definition before it is persisted. */
export function validateFormDefinition(definition: FormDefinition): string[] {
  const errors: string[] = [];
  if (!definition || !Array.isArray(definition.fields)) {
    return ["فرم باید فهرستی از سوال‌ها داشته باشد."];
  }
  // Drafts may be empty (created with just a title); a form is only
  // submittable once it has questions, which is checked elsewhere.

  const seen = new Set<string>();
  const earlier = new Set<string>();

  for (const field of definition.fields) {
    if (!KEY_RE.test(field.stableKey)) {
      errors.push(`کلید سوال «${field.stableKey}» معتبر نیست (حروف کوچک انگلیسی و _).`);
    }
    if (seen.has(field.stableKey)) {
      errors.push(`کلید سوال «${field.stableKey}» تکراری است.`);
    }
    seen.add(field.stableKey);

    if (!field.label?.trim()) {
      errors.push(`سوال «${field.stableKey}» متن ندارد.`);
    }
    if (!FIELD_TYPES.has(field.type)) {
      errors.push(`نوع سوال «${field.stableKey}» شناخته شده نیست.`);
    }

    if ((field.type === "single_choice" || field.type === "multiple_choice") && (!field.options || field.options.length < 2)) {
      errors.push(`سوال «${field.stableKey}» باید دست‌کم دو گزینه داشته باشد.`);
    }
    if (field.options && new Set(field.options).size !== field.options.length) {
      errors.push(`گزینه‌های سوال «${field.stableKey}» تکراری است.`);
    }

    if (field.type === "profile_field") {
      if (!field.profileFieldKey || !FIELD_BY_KEY.has(field.profileFieldKey)) {
        errors.push(`سوال «${field.stableKey}» به یک فیلد پروفایل معتبر وصل نیست.`);
      }
    } else if (field.profileFieldKey) {
      errors.push(`سوال «${field.stableKey}» فقط در نوع فیلد پروفایل می‌تواند به پروفایل وصل شود.`);
    }

    if (field.condition) {
      if (!earlier.has(field.condition.fieldKey)) {
        errors.push(`شرط سوال «${field.stableKey}» باید به یک سوال قبلی اشاره کند.`);
      }
    }
    earlier.add(field.stableKey);
  }

  return errors;
}

/** The placeholder row old forms were created with — never a real question. */
export function isPhantomIntro(field: FormFieldDefinition): boolean {
  return field.stableKey === "intro" && field.type === "info" && field.label === "مقدمه";
}

/** Fields the builder should show/manage — phantom placeholder excluded. */
export function managedFields(fields: FormFieldDefinition[]): FormFieldDefinition[] {
  return fields.filter((f) => !isPhantomIntro(f));
}

/** Only real questions get a number in preview/lists. */
export function isNumberedField(field: FormFieldDefinition): boolean {
  return field.type !== "info" && field.type !== "heading";
}

/** Unique `field_N` key for a newly added question. */
export function nextStableKey(fields: FormFieldDefinition[]): string {
  const used = new Set(fields.map((f) => f.stableKey));
  let n = fields.length + 1;
  while (used.has(`field_${n}`)) n += 1;
  return `field_${n}`;
}

export type FieldMove = "up" | "down" | "first" | "last";

/**
 * Reorder one field. Returns the new field list, or null when the move
 * is impossible (not found, already there, or it would break a
 * conditional rule). Pure — the caller persists the new version.
 */
export function moveFormField(fields: FormFieldDefinition[], stableKey: string, move: FieldMove): FormFieldDefinition[] | null {
  const list = managedFields(fields);
  const from = list.findIndex((f) => f.stableKey === stableKey);
  if (from < 0) return null;
  const to = move === "first" ? 0 : move === "last" ? list.length - 1 : move === "up" ? from - 1 : from + 1;
  if (to < 0 || to >= list.length || to === from) return null;
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  const renumbered = next.map((f, i) => ({ ...f, sortOrder: i }));
  return validateFormDefinition({ fields: renumbered }).length === 0 ? renumbered : null;
}

/** Remove one field. Returns null when another field's condition depends on it. */
export function deleteFormField(fields: FormFieldDefinition[], stableKey: string): FormFieldDefinition[] | null {
  const list = managedFields(fields);
  if (!list.some((f) => f.stableKey === stableKey)) return null;
  if (list.some((f) => f.condition?.fieldKey === stableKey)) return null;
  return list.filter((f) => f.stableKey !== stableKey).map((f, i) => ({ ...f, sortOrder: i }));
}

function answerEquals(values: unknown, expected: string): boolean {
  if (Array.isArray(values)) return values.map(String).includes(expected);
  return String(values ?? "") === expected;
}

/** Fields visible for a partial answer set, in builder order. */
export function visibleFields(
  definition: FormDefinition,
  answers: Record<string, unknown> = {},
): FormFieldDefinition[] {
  return [...definition.fields]
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .filter((field) => !field.condition || answerEquals(answers[field.condition.fieldKey], field.condition.equals));
}

function parseMultipleChoice(raw: string): string[] {
  const value = raw.trim();
  if (value.startsWith("[")) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      // Fall through to comma-separated handling below.
    }
  }
  return value.split(",").map((part) => part.trim()).filter(Boolean);
}

function profileFieldFor(field: FormFieldDefinition) {
  return field.profileFieldKey ? FIELD_BY_KEY.get(field.profileFieldKey) : undefined;
}

function profileValue(field: FormFieldDefinition, profile?: Record<string, string | null>): string | null {
  const key = field.profileFieldKey;
  if (!key || !profile) return null;
  const value = profile[key];
  return value && value.trim() ? value : null;
}

/**
 * Normalize an answer for storage. Multiple-choice answers are stored as a
 * JSON array string so order and commas inside values remain unambiguous.
 */
export function normalizeFormAnswer(
  field: FormFieldDefinition,
  raw: string,
  profile?: Record<string, string | null>,
): string {
  const reused = profileValue(field, profile);
  if (reused) return reused;

  const value = raw.trim();
  switch (field.type) {
    case "number":
      return toLatinDigits(value).replace(/[^0-9.-]/g, "");
    case "phone":
      return canonicalPhone(value) ?? toLatinDigits(value).replace(/[\s-]/g, "");
    case "date": {
      const parsed = parseBirthday(value);
      return typeof parsed === "string"
        ? value
        : `${parsed.year}/${String(parsed.month).padStart(2, "0")}/${String(parsed.day).padStart(2, "0")}`;
    }
    case "multiple_choice":
      return JSON.stringify(parseMultipleChoice(value));
    case "profile_field": {
      const profileField = profileFieldFor(field);
      return profileField?.normalize ? profileField.normalize(value) : value;
    }
    default:
      return value;
  }
}

/** Validate one answer against its definition. Returns a Persian error or null. */
export function validateFormAnswer(
  field: FormFieldDefinition,
  raw: string,
  profile?: Record<string, string | null>,
): string | null {
  if (profileValue(field, profile)) return null;

  const value = raw.trim();
  if (field.type === "info" || field.type === "heading") return null;
  if (!value) return field.required ? `پاسخ «${field.label}» الزامی است.` : null;

  switch (field.type) {
    case "number":
      return /^-?\d+(?:\.\d+)?$/.test(toLatinDigits(value)) ? null : `پاسخ «${field.label}» باید عدد باشد.`;
    case "date":
      return typeof parseBirthday(value) === "string" ? (parseBirthday(value) as string) : null;
    case "phone":
      return canonicalPhone(value) ? null : `شماره «${field.label}» معتبر نیست.`;
    case "yes_no":
      return value === "yes" || value === "no" ? null : `پاسخ «${field.label}» باید بله یا خیر باشد.`;
    case "single_choice":
      return field.options?.includes(value) ? null : `گزینه انتخاب‌شده برای «${field.label}» معتبر نیست.`;
    case "multiple_choice": {
      const selected = parseMultipleChoice(value);
      if (selected.length === 0) return field.required ? `پاسخ «${field.label}» الزامی است.` : null;
      return selected.every((option) => field.options?.includes(option))
        ? null
        : `یکی از گزینه‌های «${field.label}» معتبر نیست.`;
    }
    case "file":
      // Upload bytes are handled by a later phase; v1 stores the platform
      // file id as the answer payload.
      return value.length <= 256 ? null : `شناسه فایل «${field.label}» بیش از حد طولانی است.`;
    case "profile_field": {
      const profileField = profileFieldFor(field);
      if (!profileField) return `فیلد پروفایل «${field.label}» تعریف نشده است.`;
      return profileField.validate?.(value) ?? null;
    }
    default:
      return null;
  }
}

/** Validate all visible answers in a definition. */
export function validateFormAnswers(
  definition: FormDefinition,
  answers: Record<string, string>,
  profile?: Record<string, string | null>,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of visibleFields(definition, answers)) {
    const error = validateFormAnswer(field, answers[field.stableKey] ?? "", profile);
    if (error) errors[field.stableKey] = error;
  }
  return errors;
}
