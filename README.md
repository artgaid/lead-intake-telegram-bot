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
4. Add the ID of the private managers' group to `MANAGERS_CHAT_ID`. Add the bot to that group and allow it to send messages.
5. Start the bot in development mode:

   ```bash
   npm run dev
   ```

Send `/start` to the bot in Telegram. The `.env` file is ignored by Git; do not commit bot tokens.

## Available commands

- `npm run dev` — run in development mode with automatic restart on file changes.
- `npm run build` — compile TypeScript into `dist/`.
- `npm start` — run the compiled bot.
- `/start` — start a new request; this command is registered in Telegram's command menu.
- `/seo`, `/call_center`, `/leads` — select a request direction and open its questionnaire directly.
- `/chatid` — show the current group ID for configuring `MANAGERS_CHAT_ID`.
- `/cancel` — cancel the current questionnaire.

After the user's final answer, the bot sends the completed application to `MANAGERS_CHAT_ID` automatically. In-progress questionnaires and applications awaiting retry are stored in `data/sessions.json` and restored after a restart. Sessions are deleted after 30 days without activity. The `data/` directory is ignored by Git and contains personal data; keep it on the machine running the bot and do not commit it.
