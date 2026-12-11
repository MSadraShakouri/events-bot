/**
 * Platform-agnostic core types (PLAN §19: business logic independent of chat UI
 * via platform adapters). Nothing in src/core may import Telegram/Bale types.
 */

export type Platform = "telegram" | "bale";

/** Persian label for a platform (neither is "better" — they are peers, PLAN §1). */
export const PLATFORM_LABEL_FA: Record<Platform, string> = { telegram: "تلگرام", bale: "بله" };
export const otherPlatform = (p: Platform): Platform => (p === "telegram" ? "bale" : "telegram");

export interface PlatformUser {
  platform: Platform;
  /** Platform-side UID (Telegram/Bale user id). Initial identity mechanism (PLAN §3). */
  platformUserId: string;
  username?: string;
  firstName?: string;
  lastName?: string;
}

/** Internal person record: one person = one row, regardless of linked accounts. */
export interface User {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface IncomingMessage {
  platform: Platform;
  platformUserId: string;
  chatId: string;
  text: string;
  /** File attached to the message (§5.1 uploads, §9 receipts). */
  file?: { fileId: string; fileName?: string; mimeType?: string; fileSize?: number };
  /** Best-effort sender display name for owner inbox labels. */
  senderName?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
}

export interface IncomingCallback {
  platform: Platform;
  platformUserId: string;
  chatId: string;
  /** Id of the bot message the button was tapped on (for edit-in-place). */
  messageId?: string;
  callbackQueryId: string;
  /** Opaque, short token (Telegram callback_data limit is 64 bytes, PLAN §1). */
  data: string;
  username?: string;
  firstName?: string;
  lastName?: string;
}

/** Button color (Bot API 9.4+ `style`): old clients just ignore it. */
export type ButtonStyle = "danger" | "success" | "primary";

export interface OutgoingButton {
  label: string;
  callbackData: string;
  style?: ButtonStyle;
}

export interface OutgoingMessage {
  chatId: string;
  /** Plain-text body — always present (Bale + old-client fallback). */
  text: string;
  /** Rich HTML (Bot API 10.1) for Telegram — Bale uses `text` only. */
  html?: string;
  /** Inline keyboard as rows — adapter renders per platform. */
  keyboard?: Array<Array<OutgoingButton>>;
}
