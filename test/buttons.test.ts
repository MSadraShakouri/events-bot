import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Guard: nothing the bot sends may be button-less.
 * Every literal sendMessage/editOrSend object in worker.ts must carry a
 * keyboard (at minimum a return button). Panel helpers are covered by
 * their own construction; this scans the literal call sites.
 */
function objectEnd(src: string, openBrace: number): number {
  let depth = 0;
  for (let i = openBrace; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return src.length;
}

function literalSegments(src: string, marker: RegExp): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(marker)) {
    const open = src.indexOf("{", m.index);
    if (open < 0) continue;
    out.push(src.slice(open, objectEnd(src, open) + 1));
  }
  return out;
}

describe("every bot response carries buttons", () => {
  const src = readFileSync("src/worker.ts", "utf8");

  it("no literal sendMessage without a keyboard", () => {
    const segs = literalSegments(src, /sendMessage\(\s*\{/g);
    expect(segs.length).toBeGreaterThan(10);
    const bare = segs.filter((s) => !s.includes("keyboard"));
    expect(bare).toEqual([]);
  });

  it("no literal editOrSend without a keyboard", () => {
    const segs = literalSegments(src, /editOrSend\(client, chatId, messageId,\s*\{/g);
    expect(segs.length).toBeGreaterThan(10);
    const bare = segs.filter((s) => !s.includes("keyboard"));
    expect(bare).toEqual([]);
  });
});
