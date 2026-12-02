# lead-intake-telegram-bot

Telegram bot for collecting SEO, call center, and lead generation requests and forwarding them to a managers' chat.

## Local development

Requirements: Node.js 22 or newer and npm.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create your local environment file:

   ```bash
   cp .env.example .env
   ```

3. Add the bot token from @BotFather to `BOT_TOKEN` in `.env`.
4. Start the bot in development mode:

   ```bash
   npm run dev
   ```

Send `/start` to the bot in Telegram. The `.env` file is ignored by Git; do not commit bot tokens.

## Available commands

- `npm run dev` — run in development mode with automatic restart on file changes.
- `npm run build` — compile TypeScript into `dist/`.
- `npm start` — run the compiled bot.

The `MANAGERS_CHAT_ID` setting is reserved for the next implementation stage.
