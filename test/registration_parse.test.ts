import { describe, expect, it } from "vitest";
import { parseCallback } from "../src/platforms/telegram/texts";
import { getFormWithDefinition, createForm, createFormVersion } from "../src/db/forms";
import { getOrCreateDraft, getApplication, saveAnswer, submitApplication } from "../src/db/applications";

const U = "123e4567-e89b-12d3-a456-426614174000";

describe("registration callback parsing (Phase 4)", () => {
  it("single-UUID + bare tokens parse; double-UUID is unknown", () => {
    expect(parseCallback(`ast:${U}`)).toEqual({ kind: "appStart", formId: U });
    expect(parseCallback("mr")).toEqual({ kind: "myRegs" });
    expect(parseCallback("anx")).toEqual({ kind: "appNext" });
    expect(parseCallback("aru")).toEqual({ kind: "appReuse" });
    expect(parseCallback("aed")).toEqual({ kind: "appEdit" });
    expect(parseCallback("aop:3")).toEqual({ kind: "appOpt", index: 3 });
    expect(parseCallback("amu:1")).toEqual({ kind: "appMulti", index: 1 });
    expect(parseCallback("ams")).toEqual({ kind: "appMultiSave" });
    expect(parseCallback("asm")).toEqual({ kind: "appSubmit" });
    expect(parseCallback("abf")).toEqual({ kind: "appBackField" });
    expect(parseCallback(`adr:${U}`)).toEqual({ kind: "appResume", applicationId: U });
    expect(parseCallback(`awd:${U}`)).toEqual({ kind: "appWithdraw", applicationId: U });
    expect(parseCallback(`aco:${U}`)).toEqual({ kind: "appCancelOwn", applicationId: U });
    expect(parseCallback(`apy:${U}`)).toEqual({ kind: "appPay", applicationId: U });
    expect(parseCallback(`arv:${U}`)).toEqual({ kind: "appReview", eventId: U });
    expect(parseCallback(`avw:${U}`)).toEqual({ kind: "appView", applicationId: U });
    expect(parseCallback(`aap:${U}`)).toEqual({ kind: "appApprove", applicationId: U });
    expect(parseCallback(`arj:${U}`)).toEqual({ kind: "appReject", applicationId: U });
    expect(parseCallback(`awt:${U}`)).toEqual({ kind: "appWait", applicationId: U });
    expect(parseCallback(`apr:${U}`)).toEqual({ kind: "appPromote", eventId: U });
    expect(parseCallback(`ah:${U}`)).toEqual({ kind: "appHome", applicationId: U });
    expect(parseCallback(`pv:${U}`)).toEqual({ kind: "payVerify", applicationId: U });
    expect(parseCallback(`prj:${U}`)).toEqual({ kind: "payReject", applicationId: U });
    expect(parseCallback(`rfs:${U}`)).toEqual({ kind: "refundNext", applicationId: U });
    expect(parseCallback(`aty:${U}`)).toEqual({ kind: "attendYes", applicationId: U });
    expect(parseCallback(`atn:${U}`)).toEqual({ kind: "attendNo", applicationId: U });
    expect(parseCallback(`atl:${U}`)).toEqual({ kind: "attList", eventId: U });
    expect(parseCallback(`crt:${U}`)).toEqual({ kind: "criteria", eventId: U });
    expect(parseCallback("cta")).toEqual({ kind: "critAdd" });
    expect(parseCallback("cth")).toEqual({ kind: "critHard" });
    expect(parseCallback("ctp")).toEqual({ kind: "critPriority" });
    expect(parseCallback(`ctr:${U}`)).toEqual({ kind: "critRemove", criterionId: U });
    expect(parseCallback(`ctf:first_name`)).toEqual({ kind: "critField", fieldKey: "first_name" });
    expect(parseCallback(`ann:${U}`)).toEqual({ kind: "announce", eventId: U });
    expect(parseCallback("ans:confirmed")).toEqual({ kind: "annSegment", segment: "confirmed" });
    expect(parseCallback("ansi")).toEqual({ kind: "annSend" });
    expect(parseCallback(`csv:${U}`)).toEqual({ kind: "csvExport", eventId: U });
    expect(parseCallback(`fbs:${U}`)).toEqual({ kind: "fbStart", applicationId: U });
    expect(parseCallback("fbr:5")).toEqual({ kind: "fbRate", rating: 5 });
    expect(parseCallback("fby")).toEqual({ kind: "fbAgain", yes: true });
    expect(parseCallback("fbn")).toEqual({ kind: "fbAgain", yes: false });
    expect(parseCallback("fbk")).toEqual({ kind: "fbSkip" });
    expect(parseCallback(`rpa:${U}`)).toEqual({ kind: "repsApply", orgId: U });
    expect(parseCallback(`rpo:${U}`)).toEqual({ kind: "repApprove", applicationId: U });
    expect(parseCallback(`rpr:${U}`)).toEqual({ kind: "repReject", applicationId: U });
    expect(parseCallback("owp")).toEqual({ kind: "ownerPanel" });
    expect(parseCallback("owo")).toEqual({ kind: "ownerOrg" });
    expect(parseCallback(`owa:${U}`)).toEqual({ kind: "ownerAdmin", orgId: U });
    expect(parseCallback("inb")).toEqual({ kind: "inbox" });
    expect(parseCallback(`rma:${U}`)).toEqual({ kind: "reminderAsk", eventId: U });
    expect(parseCallback("rpa2")).toEqual({ kind: "reminderPref", pref: "auto" });
    expect(parseCallback("rpq")).toEqual({ kind: "reminderPref", pref: "ask" });
    expect(parseCallback("rpo2")).toEqual({ kind: "reminderPref", pref: "off" });
    expect(parseCallback(`rms:${U}`)).toEqual({ kind: "reminderSend", eventId: U });
    expect(parseCallback(`nse:${U}`)).toEqual({ kind: "noticeSend", applicationId: U });
    expect(parseCallback(`nho:${U}`)).toEqual({ kind: "noticeHold", applicationId: U });
    expect(parseCallback(`arv:${U}:${U}`).kind).toBe("unknown");
  });
});

type Row = Record<string, unknown>;

class FakeStatement {
  constructor(private db: FakeDB, private sql: string, private args: unknown[] = []) {}
  bind(...args: unknown[]) { return new FakeStatement(this.db, this.sql, args); }
  normalized() { return this.sql.replace(/\s+/g, " ").trim(); }

  async first<T>(): Promise<T | null> {
    const sql = this.normalized();
    if (sql.startsWith("SELECT * FROM forms WHERE id = ?")) {
      const f = this.db.forms.find((x) => x.id === this.args[0]);
      return (f ? { ...f, current_version: f.current_version ?? 1 } : null) as T | null;
    }
    if (sql.startsWith("SELECT * FROM form_versions WHERE form_id = ?")) {
      return (this.db.versions.find((v) => v.form_id === this.args[0] && v.is_current === 1) ?? null) as T | null;
    }
    if (sql.startsWith("SELECT * FROM applications WHERE event_id = ?")) {
      return (this.db.apps.find((a) => a.event_id === this.args[0] && a.user_id === this.args[1]) ?? null) as T | null;
    }
    if (sql.startsWith("SELECT * FROM applications WHERE id = ?")) {
      return (this.db.apps.find((a) => a.id === this.args[0]) ?? null) as T | null;
    }
    return null;
  }

  async all<T>(): Promise<{ results: T[] }> {
    return { results: [] };
  }

  async run() {
    const sql = this.normalized();
    if (sql.startsWith("INSERT OR IGNORE INTO applications")) {
      const [id, eventId, formId, formVersionId, userId, , , lastActivity, created, updated] = this.args as string[];
      this.db.apps.push({ id, event_id: eventId, form_id: formId, form_version_id: formVersionId, user_id: userId, status: "in_progress", is_priority: 0, meeting_sessions_json: null, answers_json: "{}", submitted_at: null, decided_at: null, decided_by_user_id: null, decision_note: null, last_activity_at: lastActivity, created_at: created, updated_at: updated });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE applications SET answers_json = ?")) {
      const app = this.db.apps.find((x) => x.id === this.args[3]);
      if (app) { app.answers_json = this.args[0] as string; }
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("DELETE FROM scheduled_messages")) return { meta: { changes: 1 } };
    if (sql.startsWith("INSERT INTO scheduled_messages")) return { meta: { changes: 1 } };
    throw new Error(`Fake: unhandled SQL: ${sql}`);
  }
}

class FakeDB {
  forms: Row[] = [{ id: "f1", creator_user_id: "c1", event_id: "e1", title: "فرم تست", description: null, outro: null, status: "draft", current_version: 1 }];
  versions: Row[] = [{ id: "v1", form_id: "f1", version_number: 1, is_current: 1 }];
  apps: Row[] = [];
  prepare(sql: string) { return new FakeStatement(this, sql); }
  async batch(stmts: FakeStatement[]) { for (const s of stmts) await s.run(); return []; }
}
const db = () => new FakeDB() as unknown as D1Database;

describe("registration draft round-trip on a real form definition", () => {
  it("getOrCreateDraft + saveAnswer + getApplication preserves answers and draft status", async () => {
    const fake = db();
    const form = await getFormWithDefinition(fake, "f1");
    expect(form).not.toBeNull();
    const app = await getOrCreateDraft(fake, "e1", "f1", "v1", "u1");
    await saveAnswer(fake, app.id, "q1", "سلام");
    const after = await getApplication(fake, "e1", "u1");
    expect(after?.status).toBe("in_progress");
    expect(after?.answers["q1"]).toBe("سلام");
  });
});
