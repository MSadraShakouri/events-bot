/**
 * Platform-agnostic core types (PLAN §19: business logic independent of chat UI
 * via platform adapters). Nothing in src/core may import Telegram/Bale types.
 */

export type Platform = "telegram";

export interface PlatformUser {
  platform: Platform;
  /** Platform-side UID (Telegram user id). Initial identity mechanism (PLAN §3). */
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

export interface OutgoingMessage {
  chatId: string;
  text: string;
  /** Inline keyboard as rows of { label, callbackData } — adapter renders per platform. */
  keyboard?: Array<Array<{ label: string; callbackData: string }>>;
}
