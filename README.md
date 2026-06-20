# Anonymous Chat — Telegram Bot

A Telegraf-based bot that lets anyone message an admin anonymously. Every
incoming message (text, photo, video, voice, document, and more) is
forwarded to the admin along with the sender's full name, username, and
Telegram user ID. The admin can reply directly to a forwarded message in
Telegram and the bot will relay that reply back to the original sender.

## Features

- Accepts messages from any user.
- Forwards every message to a single admin (by Telegram ID).
- Forwarded messages include: full name, username, user ID, and the
  message content itself.
- Supports text, photos, videos, voice notes, and documents (plus audio,
  stickers, video notes, animations, contacts, and locations).
- Admin can reply by replying to the forwarded message in chat.
- File-based + console logging, with global error handlers so the process
  doesn't crash on a single bad update.

## Project structure

```
anonymous-chat-bot/
├── index.js          # Bot source code
├── package.json
├── .env.example       # Template for required environment variables
├── .gitignore
└── logs/              # Created automatically at runtime
```

## 1. Prerequisites

- Node.js 18 or newer
- A Telegram bot token from [@BotFather](https://t.me/BotFather)
- Your numeric Telegram user ID (get it from [@userinfobot](https://t.me/userinfobot))

> ⚠️ **Security note:** Treat your bot token like a password. If you ever
> paste it into a chat, document, or public repo, revoke and regenerate it
> immediately via @BotFather → `/revoke`.

## 2. Local setup

```bash
git clone <your-repo-url> anonymous-chat-bot
cd anonymous-chat-bot
npm install
cp .env.example .env
```

Edit `.env` and fill in your real values:

```
BOT_TOKEN=123456789:AAabcDEFghIJKlmnoPQRstuVWXyz
ADMIN_ID=5260296585
```

Run it:

```bash
npm start
```

You should see a log line confirming the bot launched, and a "Bot is now
online" message sent to the admin's Telegram account.

---

## 3. Deployment: VPS (Ubuntu)

1. **Update the server and install Node.js (v18+):**

   ```bash
   sudo apt update && sudo apt upgrade -y
   curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
   sudo apt install -y nodejs git
   node -v
   ```

2. **Clone your project and install dependencies:**

   ```bash
   git clone <your-repo-url> anonymous-chat-bot
   cd anonymous-chat-bot
   npm install --omit=dev
   ```

3. **Create your `.env` file:**

   ```bash
   cp .env.example .env
   nano .env   # fill in BOT_TOKEN and ADMIN_ID, save with Ctrl+O, exit with Ctrl+X
   ```

4. **Run the bot persistently with PM2** (recommended, restarts on crash/reboot):

   ```bash
   sudo npm install -g pm2
   pm2 start index.js --name anonymous-chat-bot
   pm2 save
   pm2 startup    # follow the printed instructions to enable boot startup
   ```

   Useful PM2 commands:

   ```bash
   pm2 logs anonymous-chat-bot   # view live logs
   pm2 restart anonymous-chat-bot
   pm2 stop anonymous-chat-bot
   ```

   Alternatively, use a `systemd` service if you prefer not to use PM2 —
   create `/etc/systemd/system/anonymous-chat-bot.service` pointing
   `ExecStart` at `node /path/to/index.js`, with `EnvironmentFile=/path/to/.env`,
   then `sudo systemctl enable --now anonymous-chat-bot`.

---

## 4. Deployment: Railway

1. Push this project to a GitHub repository.
2. Go to [railway.app](https://railway.app) → **New Project** → **Deploy from GitHub repo**.
3. Select your repository.
4. In the Railway dashboard, open **Variables** and add:
   - `BOT_TOKEN` = your bot token
   - `ADMIN_ID` = your Telegram user ID
5. Railway auto-detects Node.js and runs `npm install` then `npm start`
   (from `package.json`). No extra build config needed.
6. Once deployed, check the **Deployments → Logs** tab to confirm you see
   `Anonymous Chat Bot started successfully`.

Since this bot uses long polling (not webhooks), there's no need to
configure a public domain or port on Railway — it works as a background
worker out of the box.

---

## 5. Deployment: Render

1. Push this project to a GitHub repository.
2. Go to [render.com](https://render.com) → **New** → **Background Worker**
   (long polling bots should be a *Background Worker*, not a *Web Service*,
   since they don't listen on an HTTP port).
3. Connect your repository.
4. Configure:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
5. Under **Environment**, add environment variables:
   - `BOT_TOKEN` = your bot token
   - `ADMIN_ID` = your Telegram user ID
6. Deploy. Check the **Logs** tab for the startup confirmation message.

> If you only have access to a free **Web Service** tier instead of
> Background Worker, the bot will still run fine — Render just expects
> something to bind to `$PORT`. You can optionally add a tiny HTTP server
> (e.g. `http.createServer((req,res)=>res.end('OK')).listen(process.env.PORT||3000)`)
> at the bottom of `index.js` purely to satisfy Render's health check,
> without affecting bot functionality.

---

## 6. How replying works

When a message is forwarded to the admin, the bot remembers which
Telegram user it came from. If the admin **replies** (Telegram's native
reply feature) to that forwarded message, the bot relays the admin's
reply back to the original sender. This mapping is currently stored in
memory, so it resets if the bot restarts — for high-volume or
long-running production use, consider persisting it to SQLite, Redis, or
a JSON file.

## 7. Customization ideas

- Add `/broadcast` for the admin to message all known users.
- Persist the reply-mapping and user list to a database.
- Add rate limiting per user to prevent spam/abuse.
- Add a block/ban command for the admin.
