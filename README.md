# Infinite Wiki Bot

Telegram bot that creates an infinitely-branching wiki — tap any word to get its description + 5 related concepts. Runs on Cloudflare Workers with Gemma 4 AI.

## Setup

```bash
npm install
```

## Secrets

```bash
wrangler secret put TELEGRAM_BOT_TOKEN   # from @BotFather → /newbot
wrangler secret put BOT_SECRET           # openssl rand -hex 32
```

## Dev

```bash
cp .dev.vars.example .dev.vars   # fill in real tokens
npm run dev                       # → http://localhost:8787
```

Test AI directly: `http://localhost:8787/debug/ai?word=quantum`

## Deploy

```bash
npm run deploy
# Then visit: https://infinite-wiki-bot.<subdomain>.workers.dev/registerWebhook
```
