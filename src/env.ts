export interface Env {
  DB: D1Database;
  /** From @BotFather. Set as a Worker secret / GitHub Actions secret — never in git. */
  TELEGRAM_BOT_TOKEN: string;
  /** Random secret Telegram echoes in X-Telegram-Bot-Api-Secret-Token. Worker secret. */
  TELEGRAM_WEBHOOK_SECRET: string;
  /** From @botfather on Bale (ble.ir/botfather). Worker secret — never in git. */
  BALE_BOT_TOKEN?: string;
  /** Secret path segment for the Bale webhook (Bale has no secret-token header): /webhook/bale/<secret>. */
  BALE_WEBHOOK_SECRET?: string;
  /** Owner's Telegram user id — receives recovery tickets (owner-mediated, not self-serve). */
  OWNER_TELEGRAM_ID?: string;
  BOT_USERNAME: string;
}
