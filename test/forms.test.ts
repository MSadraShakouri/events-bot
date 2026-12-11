import { describe, expect, it } from "vitest";
import {
  deleteFormField,
  isPhantomIntro,
  managedFields,
  moveFormField,
  nextStableKey,
  normalizeFormAnswer,
  validateFormAnswer,
  validateFormDefinition,
  visibleFields,
  type FormDefinition,
} from "../src/core/forms";
import { attachFormToEvent, createForm, createFormVersion, getFormWithDefinition, listFormsByCreator, listFormsByEvent, listUnattachedFormsByCreator, updateFormMeta } from "../src/db/forms";
import { fieldListKeyboard, fieldTypeKeyboard, formFieldKeyboard, formHomeKeyboard, numberedFieldLines, profileFieldPickerKeyboard } from "../src/core/handlers";
import { fa } from "../src/platforms/telegram/texts";

type Row = Record<string, unknown>;

class FakeStatement {
  constructor(
    private db: FakeDB,
    private sql: string,
    private args: unknown[] = [],
  ) {}

  bind(...args: unknown[]) {
    return new FakeStatement(this.db, this.sql, args);
  }

  normalized() {
    return this.sql.replace(/\s+/g, " ").trim();
  }

  async first<T>(): Promise<T | null> {
    const sql = this.normalized();
    if (sql.startsWith("SELECT * FROM forms WHERE id = ?")) {
      return (this.db.forms.get(this.args[0] as string) ?? null) as T | null;
    }
    if (sql.startsWith("SELECT * FROM form_versions WHERE form_id = ? AND is_current = 1")) {
      const versions = [...this.db.versions.values()]
        .filter((v) => v.form_id === this.args[0] && v.is_current === 1)
        .sort((a, b) => (b.version_number as number) - (a.version_number as number));
      return (versions[0] ?? null) as T | null;
    }
    if (sql.startsWith("SELECT MAX(version_number) AS max_version")) {
      const versions = [...this.db.versions.values()].filter((v) => v.form_id === this.args[0]);
      const max = versions.reduce((m, v) => Math.max(m, v.version_number as number), 0);
      return { max_version: max || null } as T;
    }
    return null;
  }

  async all<T>(): Promise<{ results: T[] }> {
    const sql = this.normalized();
    if (sql.startsWith("SELECT * FROM form_fields WHERE form_version_id = ?")) {
      const results = this.db.fields
        .filter((f) => f.form_version_id === this.args[0])
        .sort((a, b) => (a.sort_order as number) - (b.sort_order as number))
        .map((f) => ({ ...f }) as T);
      return { results };
    }
    if (sql.startsWith("SELECT * FROM forms WHERE event_id = ?")) {
      const results = [...this.db.forms.values()]
        .filter((f) => f.event_id === this.args[0])
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .map((f) => ({ ...f }) as T);
      return { results };
    }
    if (sql.startsWith("SELECT * FROM forms WHERE creator_user_id = ? AND event_id IS NULL")) {
      const results = [...this.db.forms.values()]
        .filter((f) => f.creator_user_id === this.args[0] && !f.event_id)
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .map((f) => ({ ...f }) as T);
      return { results };
    }
    if (sql.startsWith("SELECT * FROM forms WHERE creator_user_id = ?")) {
      const results = [...this.db.forms.values()]
        .filter((f) => f.creator_user_id === this.args[0])
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .map((f) => ({ ...f }) as T);
      return { results };
    }
    return { results: [] };
  }

  async run() {
    const sql = this.normalized();
    if (sql.startsWith("INSERT INTO forms")) {
      const [id, creator, eventId, title, description, outro, created, updated] = this.args as (string | null)[];
      this.db.forms.set(id!, {
        id,
        creator_user_id: creator,
        event_id: eventId,
        title,
        description,
        outro,
        status: "draft",
        current_version: 1,
        created_at: created,
        updated_at: updated,
      });
      return {};
    }
    if (sql.startsWith("UPDATE forms SET") && sql.includes("WHERE id = ?")) {
      const cols = [...sql.matchAll(/(\w+) = \?/g)].map((m) => m[1]!);
      const formId = this.args[this.args.length - 1] as string;
      const form = this.db.forms.get(formId);
      if (form) {
        cols.forEach((col, i) => {
          const key = col === "updated_at" ? "updated_at" : col;
          form[key] = this.args[i];
        });
      }
      return {};
    }
    if (sql.startsWith("INSERT INTO form_versions")) {
      const [id, formId, version, definition, created] = this.args as unknown[];
      this.db.versions.set(id as string, {
        id,
        form_id: formId,
        version_number: version,
        definition_json: definition,
        is_current: 1,
        created_at: created,
      });
      return {};
    }
    if (sql.startsWith("INSERT INTO form_fields")) {
      const [id, versionId, stableKey, label, type, required, options, condition, profileKey, sortOrder] = this.args as [
        string,
        string,
        string,
        string,
        string,
        number,
        string | null,
        string | null,
        string | null,
        number,
      ];
      this.db.fields.push({
        id,
        form_version_id: versionId,
        stable_key: stableKey,
        label,
        field_type: type,
        required,
        options_json: options,
        condition_json: condition,
        profile_field_key: profileKey,
        sort_order: sortOrder,
      });
      return {};
    }
    if (sql.startsWith("UPDATE form_versions SET is_current = 0")) {
      for (const version of this.db.versions.values()) {
        if (version.form_id === this.args[0]) version.is_current = 0;
      }
      return {};
    }
    if (sql.startsWith("UPDATE forms SET current_version = ?")) {
      const [version, updated, id] = this.args as [number, string, string];
      const form = this.db.forms.get(id);
      if (form) {
        form.current_version = version;
        form.updated_at = updated;
      }
      return {};
    }
    throw new Error(`Fake: unhandled SQL: ${sql}`);
  }
}

class FakeDB {
  forms = new Map<string, Row>();
  versions = new Map<string, Row>();
  fields: Row[] = [];
  prepare(sql: string) {
    return new FakeStatement(this, sql);
  }
  async batch(stmts: FakeStatement[]) {
    for (const stmt of stmts) await stmt.run();
    return [];
  }
}

const db = () => new FakeDB() as unknown as D1Database;

const definition: FormDefinition = {
  fields: [
    { stableKey: "needs_transport", label: "آیا وسیله رفت‌وآمد دارید؟", type: "yes_no", required: true, sortOrder: 0 },
    {
      stableKey: "transport_detail",
      label: "جزئیات وسیله",
      type: "short_text",
      required: true,
      condition: { fieldKey: "needs_transport", equals: "yes" },
      sortOrder: 1,
    },
    { stableKey: "phone_number", label: "شماره موبایل", type: "profile_field", profileFieldKey: "phone_number", required: true, sortOrder: 2 },
    { stableKey: "interest", label: "علاقه‌مندی‌ها", type: "multiple_choice", options: ["workshop", "tour", "course"], required: false, sortOrder: 3 },
  ],
};

describe("form definitions", () => {
  it("rejects duplicate keys, bad profile links and forward conditions", () => {
    expect(
      validateFormDefinition({
        fields: [
          { stableKey: "x", label: "X", type: "short_text", required: true },
          { stableKey: "x", label: "Again", type: "short_text", required: false },
          { stableKey: "p", label: "P", type: "profile_field", profileFieldKey: "missing", required: false },
          { stableKey: "c", label: "C", type: "short_text", required: false, condition: { fieldKey: "later", equals: "yes" } },
        ],
      }),
    ).toEqual(expect.arrayContaining([
      expect.stringContaining("تکراری"),
      expect.stringContaining("پروفایل"),
      expect.stringContaining("قبلی"),
    ]));
  });

  it("hides conditional fields until their parent answer matches", () => {
    expect(visibleFields(definition, { needs_transport: "no" }).map((f) => f.stableKey)).toEqual([
      "needs_transport",
      "phone_number",
      "interest",
    ]);
    expect(visibleFields(definition, { needs_transport: "yes" }).map((f) => f.stableKey)).toContain("transport_detail");
  });

  it("reuses saved profile data and validates custom answers", () => {
    const profile = { phone_number: "9123456789" };
    const phoneField = definition.fields.find((f) => f.stableKey === "phone_number")!;
    expect(validateFormAnswer(phoneField, "", profile)).toBeNull();
    expect(normalizeFormAnswer(phoneField, "", profile)).toBe("9123456789");

    const interest = definition.fields.find((f) => f.stableKey === "interest")!;
    expect(validateFormAnswer(interest, '["workshop","bad"]')).toContain("معتبر نیست");
    expect(normalizeFormAnswer(interest, '["workshop","course"]')).toBe('["workshop","course"]');
  });
});

describe("form persistence", () => {
  it("creates version 1 and appends a new current version without mutating the old one", async () => {
    const fake = db();
    const created = await createForm(fake, "creator-1", "فرم تست", definition, "توضیح");
    expect(created.currentVersion).toBe(1);
    expect((await getFormWithDefinition(fake, created.id))?.definition.fields).toHaveLength(4);

    const nextDefinition: FormDefinition = {
      fields: [{ stableKey: "nickname", label: "نام مستعار", type: "short_text", required: false }],
    };
    const v2 = await createFormVersion(fake, created.id, nextDefinition);
    expect(v2.currentVersion).toBe(2);

    const current = await getFormWithDefinition(fake, created.id);
    expect(current?.versionId).toBe(v2.versionId);
    expect(current?.definition.fields[0]?.stableKey).toBe("nickname");

    const fakeInternal = fake as unknown as FakeDB;
    const oldVersion = [...fakeInternal.versions.values()].find((v) => v.version_number === 1)!;
    const oldFields = fakeInternal.fields.filter((f) => f.form_version_id === oldVersion.id);
    expect(oldFields).toHaveLength(4);
    expect(await listFormsByCreator(fake, "creator-1")).toHaveLength(1);
  });
});

describe("form builder keyboards (single profile entry, ✅/❌ picker)", () => {
  it("question-type list: profile picker is one full-width top row, custom types 2-per-row", () => {
    const kb = fieldTypeKeyboard()!;
    // First row: profile entry, full width, the only way into the picker
    expect(kb[0]!.length).toBe(1);
    expect(kb[0]![0]!.callbackData).toBe("ftv:profile_field");
    expect(kb[0]![0]!.label.startsWith("👤")).toBe(true);
    const flat = kb.flat();
    expect(flat.filter((b) => b!.callbackData === "ftv:profile_field")).toHaveLength(1);
    // Remaining middle rows are the 11 custom types, two per row
    const custom = kb.slice(1, -1).flat();
    expect(custom).toHaveLength(11);
    for (const row of kb.slice(1, -1)) expect(row!.length).toBeLessThanOrEqual(2);
    expect(kb.at(-1)!.length).toBe(1); // back row
  });

  it("form home has no duplicate profile button", () => {
    const flat = formHomeKeyboard("123e4567-e89b-12d3-a456-426614174000")!.flat();
    expect(flat.some((b) => b!.callbackData.startsWith("fpp:"))).toBe(false);
    expect(flat.some((b) => b!.callbackData.startsWith("faq:"))).toBe(true);
  });

  it("form home is 2-per-row; intro/outro show filled/empty emoji", () => {
    const kb = formHomeKeyboard("123e4567-e89b-12d3-a456-426614174000", null, { hasIntro: true, hasOutro: false })!;
    expect(kb.map((r) => r!.length)).toEqual([2, 2, 2, 1]);
    const labels = kb.flat().map((b) => b!.label);
    expect(labels.some((l) => l.startsWith("📄 مقدمه"))).toBe(true);
    expect(labels.some((l) => l.startsWith("❌ متن پایان"))).toBe(true);
  });

  it("profile picker uses ✅/❌ only — no ⬜, no field emoji", () => {
    const kb = profileFieldPickerKeyboard("123e4567-e89b-12d3-a456-426614174000", ["phone_number"])!;
    const toggles = kb.flat().filter((b) => b!.callbackData.startsWith("fptg:"));
    expect(toggles.length).toBeGreaterThan(0);
    for (const b of toggles) {
      expect(b!.label.startsWith("✅ ") || b!.label.startsWith("❌ ")).toBe(true);
      expect(b!.label).not.toContain("⬜");
    }
    expect(toggles.find((b) => b!.callbackData === "fptg:phone_number")!.label.startsWith("✅ ")).toBe(true);
    expect(toggles.find((b) => b!.callbackData !== "fptg:phone_number")!.label.startsWith("❌ ")).toBe(true);
  });

  it("profile picker has no save button", () => {
    const kb = profileFieldPickerKeyboard("123e4567-e89b-12d3-a456-426614174000", [])!;
    expect(kb.flat().some((b) => b!.callbackData === "fps")).toBe(false);
  });

  it("form home exposes field list + title/intro/outro editors", () => {
    const flat = formHomeKeyboard("123e4567-e89b-12d3-a456-426614174000")!.flat();
    const data = flat.map((b) => b!.callbackData);
    expect(data.some((d) => d.startsWith("fls:"))).toBe(true);
    expect(data).toContain("fem:title:123e4567-e89b-12d3-a456-426614174000");
    expect(data).toContain("fem:intro:123e4567-e89b-12d3-a456-426614174000");
    expect(data).toContain("fem:outro:123e4567-e89b-12d3-a456-426614174000");
  });
});

describe("preview numbering, phantom intro, reorder", () => {
  it("Persian numbers once, skipped for info/heading, phantom hidden", () => {
    const fields = [
      { stableKey: "intro", label: "مقدمه", type: "info" as const, required: false },
      { stableKey: "a", label: "سوال یک", type: "short_text" as const, required: true },
      { stableKey: "h", label: "بخش دو", type: "heading" as const, required: false },
      { stableKey: "b", label: "سوال دو", type: "number" as const, required: false },
    ];
    expect(numberedFieldLines(fields)).toEqual(["۱. سوال یک", "بخش دو", "۲. سوال دو"]);
    expect(isPhantomIntro(fields[0]!)).toBe(true);
    expect(managedFields(fields)).toHaveLength(3);
    const preview = fa.formPreview("فرم", numberedFieldLines(fields));
    expect(preview).toContain("۱. سوال یک");
    expect(preview).not.toContain("1. 1.");
    expect(preview).not.toContain("مقدمه");
  });

  it("empty drafts are valid; nextStableKey never collides after deletes", () => {
    expect(validateFormDefinition({ fields: [] })).toEqual([]);
    expect(nextStableKey([{ stableKey: "field_1", label: "a", type: "short_text", required: false }, { stableKey: "field_3", label: "b", type: "short_text", required: false }])).toBe("field_4");
  });

  it("moves jump to first/last and refuse to break conditions", () => {
    expect(moveFormField(definition.fields, "interest", "first")!.map((f) => f.stableKey)[0]).toBe("interest");
    expect(moveFormField(definition.fields, "phone_number", "down")!.map((f) => f.stableKey).indexOf("phone_number")).toBe(3);
    // Moving the parent below its dependent would break the condition too
    expect(moveFormField(definition.fields, "needs_transport", "down")).toBeNull();
    // transport_detail depends on needs_transport: moving it before its parent is refused
    expect(moveFormField(definition.fields, "transport_detail", "first")).toBeNull();
    expect(moveFormField(definition.fields, "needs_transport", "up")).toBeNull(); // already first
  });

  it("delete refuses when a condition depends on the field", () => {
    expect(deleteFormField(definition.fields, "needs_transport")).toBeNull();
    expect(deleteFormField(definition.fields, "interest")!.map((f) => f.stableKey)).not.toContain("interest");
  });

  it("field list labels match preview numbering", () => {
    const kb = fieldListKeyboard("123e4567-e89b-12d3-a456-426614174000", definition.fields)!;
    const labels = kb.flat().map((b) => b!.label);
    expect(labels[0]).toBe("۱. آیا وسیله رفت‌وآمد دارید؟");
    expect(labels[1]).toBe("۲. جزئیات وسیله");
    expect(kb.flat().some((b) => b!.callbackData.startsWith("fmo:"))).toBe(true);
  });

  it("field sheet offers jump moves, delete, and back", () => {
    const data = formFieldKeyboard("field_1")!.flat().map((b) => b!.callbackData);
    expect(data).toContain("fmv:first:field_1");
    expect(data).toContain("fmv:last:field_1");
    expect(data).toContain("fmv:delete:field_1");
    expect(data).toContain("flb");
  });

  it("title/intro/outro metadata updates without a new version", async () => {
    const fake = db();
    const created = await createForm(fake, "creator-1", "فرم تست", { fields: [] });
    expect(created.description).toBeNull();
    expect(created.outro).toBeNull();
    await updateFormMeta(fake, created.id, { title: "عنوان جدید", description: "مقدمه تازه", outro: "پایان" });
    const reloaded = await getFormWithDefinition(fake, created.id);
    expect(reloaded?.title).toBe("عنوان جدید");
    expect(reloaded?.description).toBe("مقدمه تازه");
    expect(reloaded?.outro).toBe("پایان");
    expect(reloaded?.currentVersion).toBe(1);
  });

  it("a form belongs to one event; an event can have many forms", async () => {
    const fake = db();
    const eventId = "123e4567-e89b-12d3-a456-426614174000";
    const inEvent = await createForm(fake, "creator-1", "فرم راند یک", { fields: [] }, undefined, undefined, eventId);
    expect(inEvent.eventId).toBe(eventId);
    expect((await getFormWithDefinition(fake, inEvent.id))?.eventId).toBe(eventId);
    expect((await listFormsByEvent(fake, eventId)).map((f) => f.id)).toEqual([inEvent.id]);
    expect(await listUnattachedFormsByCreator(fake, "creator-1")).toHaveLength(0);

    const legacy = await createForm(fake, "creator-1", "فرم قدیمی", { fields: [] });
    expect(legacy.eventId).toBeNull();
    expect((await listUnattachedFormsByCreator(fake, "creator-1")).map((f) => f.id)).toEqual([legacy.id]);
    expect(await attachFormToEvent(fake, legacy.id, eventId)).toBe(true);
    expect((await getFormWithDefinition(fake, legacy.id))?.eventId).toBe(eventId);
    // Already attached: cannot be claimed by (or moved to) another event
    expect(await attachFormToEvent(fake, legacy.id, "123e4567-e89b-12d3-a456-426614174001")).toBe(false);
    expect(await attachFormToEvent(fake, inEvent.id, eventId)).toBe(false);
    expect((await listFormsByEvent(fake, eventId)).length).toBe(2);
  });
});
