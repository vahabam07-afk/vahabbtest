/**
 * Anonymous Chat Telegram Bot
 * ----------------------------
 * Anyone can message this bot. Every message is forwarded to a single
 * admin, tagged with the sender's full name, username, and Telegram
 * user ID, so the admin always knows who sent it even though the bot
 * is "anonymous" to outside observers.
 *
 * Built with Telegraf v4.
 */

'use strict';

require('dotenv').config();
const { Telegraf } = require('telegraf');
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Config & environment validation
// ---------------------------------------------------------------------------

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = process.env.ADMIN_ID;

if (!BOT_TOKEN) {
  console.error('[FATAL] BOT_TOKEN is missing. Set it in your .env file or environment variables.');
  process.exit(1);
}

if (!ADMIN_ID || !/^-?\d+$/.test(String(ADMIN_ID).trim())) {
  console.error('[FATAL] ADMIN_ID is missing or invalid. It must be a numeric Telegram user ID.');
  process.exit(1);
}

const ADMIN_ID_NUM = Number(String(ADMIN_ID).trim());

// ---------------------------------------------------------------------------
// Simple logger (timestamped console logging; swap for winston/pino if desired)
// ---------------------------------------------------------------------------

const LOG_DIR = path.join(__dirname, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'bot.log');

try {
  if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
} catch (err) {
  console.error('[WARN] Could not create log directory, falling back to console-only logging:', err.message);
}

function log(level, message, meta) {
  const timestamp = new Date().toISOString();
  const metaStr = meta ? ` ${JSON.stringify(meta)}` : '';
  const line = `[${timestamp}] [${level.toUpperCase()}] ${message}${metaStr}`;

  if (level === 'error') {
    console.error(line);
  } else {
    console.log(line);
  }

  try {
    fs.appendFileSync(LOG_FILE, line + '\n');
  } catch (_) {
    // Don't crash the bot just because file logging failed (e.g. read-only FS on some hosts)
  }
}

const logger = {
  info: (msg, meta) => log('info', msg, meta),
  warn: (msg, meta) => log('warn', msg, meta),
  error: (msg, meta) => log('error', msg, meta),
};

// ---------------------------------------------------------------------------
// Bot setup
// ---------------------------------------------------------------------------

const bot = new Telegraf(BOT_TOKEN, {
  handlerTimeout: 15000, // per-update timeout safety net so one slow update can't hang the bot
});

// In-memory map of "forwarded message in admin chat" -> "original sender's user ID"
// This lets the admin simply reply to a forwarded message to message the user back.
// NOTE: this is in-memory only and will reset on restart. For production durability
// at scale, swap this for a small persistent store (SQLite/Redis/JSON file).
const replyMap = new Map();

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildSenderHeader(ctx) {
  const from = ctx.from || {};
  const fullName = escapeHtml(
    [from.first_name, from.last_name].filter(Boolean).join(' ') || 'Unknown'
  );
  const username = from.username ? `@${escapeHtml(from.username)}` : '(no username)';
  const userId = from.id;

  return (
    `📩 <b>New message</b>\n` +
    `👤 <b>Name:</b> ${fullName}\n` +
    `🔗 <b>Username:</b> ${username}\n` +
    `🆔 <b>User ID:</b> <code>${userId}</code>`
  );
}

async function notifyAdminAndMap(ctx, sentMessage) {
  // Map the admin-side message ID back to the original user, so admin can reply to it.
  if (sentMessage && sentMessage.message_id) {
    replyMap.set(sentMessage.message_id, ctx.from.id);
  }
}

// ---------------------------------------------------------------------------
// Middleware: ignore messages sent by the bot account itself / other bots
// ---------------------------------------------------------------------------

bot.use(async (ctx, next) => {
  if (ctx.from && ctx.from.is_bot) {
    return; // silently ignore other bots
  }
  return next();
});

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

bot.start(async (ctx) => {
  try {
    logger.info('New /start', { userId: ctx.from.id, username: ctx.from.username });
    await ctx.reply(
      '👋 Welcome to Anonymous Chat!\n\n' +
        'Send me any message — text, photo, video, voice note, or document — ' +
        'and it will be forwarded anonymously to the admin. They may reply back through me.'
    );
  } catch (err) {
    logger.error('Error in /start handler', { error: err.message });
  }
});

bot.help(async (ctx) => {
  try {
    await ctx.reply(
      'ℹ️ Just send a message (text, photo, video, voice, or document) and it will be delivered to the admin.\n' +
        'If the admin replies, you will receive their response here.'
    );
  } catch (err) {
    logger.error('Error in /help handler', { error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Admin-only: reply to a user by replying to the forwarded message
// ---------------------------------------------------------------------------

bot.on('message', async (ctx, next) => {
  const isFromAdmin = ctx.from && ctx.from.id === ADMIN_ID_NUM;
  const isReply = ctx.message && ctx.message.reply_to_message;

  if (isFromAdmin && isReply) {
    const repliedToId = ctx.message.reply_to_message.message_id;
    const targetUserId = replyMap.get(repliedToId);

    if (targetUserId) {
      try {
        await ctx.telegram.copyMessage(targetUserId, ctx.chat.id, ctx.message.message_id);
        await ctx.reply('✅ Reply sent to the user.');
        logger.info('Admin reply forwarded to user', { targetUserId });
      } catch (err) {
        logger.error('Failed to deliver admin reply to user', {
          targetUserId,
          error: err.message,
        });
        await ctx.reply(
          `⚠️ Could not deliver your reply (the user may have blocked the bot). Error: ${err.message}`
        );
      }
      return; // handled — don't fall through to the generic forwarding logic below
    }
  }

  return next();
});

// ---------------------------------------------------------------------------
// Core feature: forward every user message to the admin with sender details
// ---------------------------------------------------------------------------

async function handleIncomingMessage(ctx) {
  // Don't forward the admin's own non-reply messages to themselves
  if (ctx.from && ctx.from.id === ADMIN_ID_NUM) {
    return;
  }

  try {
    const header = buildSenderHeader(ctx);

    // Send the header first so the admin has context before the content arrives
    await ctx.telegram.sendMessage(ADMIN_ID_NUM, header, { parse_mode: 'HTML' });

    // copyMessage forwards the actual content (text/photo/video/voice/document/etc.)
    // without revealing it was "forwarded" (no "Forwarded from" tag), preserving anonymity,
    // and works uniformly across all supported message types.
    const sentMessage = await ctx.telegram.copyMessage(
      ADMIN_ID_NUM,
      ctx.chat.id,
      ctx.message.message_id
    );

    await notifyAdminAndMap(ctx, sentMessage);

    logger.info('Message forwarded to admin', {
      userId: ctx.from.id,
      username: ctx.from.username,
      type: Object.keys(ctx.message).find((k) =>
        ['text', 'photo', 'video', 'voice', 'document', 'audio', 'sticker', 'video_note'].includes(k)
      ),
    });

    await ctx.reply('✅ Your message has been delivered.');
  } catch (err) {
    logger.error('Failed to forward message to admin', {
      userId: ctx.from && ctx.from.id,
      error: err.message,
    });
    await ctx.reply('⚠️ Sorry, something went wrong delivering your message. Please try again later.').catch(() => {});
  }
}

// Explicit handlers per required content type (text, photo, video, voice, document),
// all routed through the same forwarding logic. Telegraf's copyMessage call above
// already handles the actual payload type, these filters just ensure we react to
// exactly the message kinds requested.
bot.on(['text', 'photo', 'video', 'voice', 'document'], async (ctx) => {
  // Skip command messages like /start, /help (already handled above)
  if (ctx.message.text && ctx.message.text.startsWith('/')) {
    return;
  }
  await handleIncomingMessage(ctx);
});

// Catch-all for other supported media Telegram might send (audio, stickers, video notes, etc.)
bot.on(['audio', 'sticker', 'video_note', 'animation', 'contact', 'location'], async (ctx) => {
  await handleIncomingMessage(ctx);
});

// ---------------------------------------------------------------------------
// Global error handling
// ---------------------------------------------------------------------------

bot.catch((err, ctx) => {
  logger.error('Unhandled error while processing update', {
    updateType: ctx.updateType,
    error: err.message,
    stack: err.stack,
  });
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', { reason: reason && reason.message ? reason.message : reason });
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { error: err.message, stack: err.stack });
  // Don't exit immediately; Telegraf can often continue running. Exit only on truly fatal cases.
});

// ---------------------------------------------------------------------------
// Launch
// ---------------------------------------------------------------------------

bot
  .launch()
  .then(() => {
    logger.info('Anonymous Chat Bot started successfully (long polling).');
    ctxNotifyAdminOnBoot();
  })
  .catch((err) => {
    logger.error('Failed to launch bot', { error: err.message });
    process.exit(1);
  });

async function ctxNotifyAdminOnBoot() {
  try {
    await bot.telegram.sendMessage(ADMIN_ID_NUM, '🤖 Anonymous Chat Bot is now online and listening for messages.');
  } catch (err) {
    logger.warn('Could not send startup notification to admin (this is non-fatal)', {
      error: err.message,
    });
  }
}

// Graceful shutdown
process.once('SIGINT', () => {
  logger.info('Received SIGINT, shutting down gracefully...');
  bot.stop('SIGINT');
});
process.once('SIGTERM', () => {
  logger.info('Received SIGTERM, shutting down gracefully...');
  bot.stop('SIGTERM');
});
