export interface Env {
  DB: D1Database;
  /** From @BotFather. Set as a Worker secret / GitHub Actions secret — never in git. */
  TELEGRAM_BOT_TOKEN: string;
  /** Random secret Telegram echoes in X-Telegram-Bot-Api-Secret-Token. Worker secret. */
  TELEGRAM_WEBHOOK_SECRET: string;
  BOT_USERNAME: string;
}
