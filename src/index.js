
import { handleAdmin } from "./admin.js";

const TZ = "Europe/Moscow";

async function telegram(env, method, data) {
  const response = await fetch(
    `https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    }
  );

  const result = await response.json();
  if (!result.ok) throw new Error(result.description);
  return result;
}

function remaining(date) {
  const ms = new Date(date).getTime() - Date.now();

  if (ms <= 0) return "Срок истек";

  const days = Math.floor(ms / 86400000);
  const hours = Math.floor(ms / 3600000) % 24;
  const minutes = Math.floor(ms / 60000) % 60;

  if (days > 0) return `${days} д. ${hours} ч.`;
  if (hours > 0) return `${hours} ч. ${minutes} мин.`;

  return `${Math.max(1, minutes)} мин.`;
}

function status(date) {
  const days = (new Date(date) - Date.now()) / 86400000;

  if (days < 3) return "🔴";
  if (days < 7) return "🟠";
  return "🟢";
}

function formatDate(date) {
  return new Date(date).toLocaleString("ru-RU", {
    timeZone: TZ,
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit"
  });
}

async function showDeadlines(env, chatId, messageId = null) {
  const { results } = await env.deadlines.prepare(`
    SELECT * FROM deadlines
    WHERE julianday(due_at) > julianday('now')
    ORDER BY julianday(due_at)
  `).all();

  const text = results.length
    ? "АКТУАЛЬНЫЕ ДЕДЛАЙНЫ\n\n" +
      results.map(d =>
        `${status(d.due_at)} ${d.subject} — ${d.title}\n` +
        `${formatDate(d.due_at)}\n` +
        `Осталось ${remaining(d.due_at)}`
      ).join("\n\n")
    : "Актуальных дедлайнов пока нет.";

  const keyboard = results.map(d => [{
    text: `${d.subject} — ${d.title}`,
    callback_data: `deadline_${d.id}`
  }]);

  keyboard.push([{
    text: "↻ Обновить",
    callback_data: "list"
  }]);

  await send(env, chatId, messageId, text, keyboard);
}

async function showDeadline(env, chatId, messageId, id) {
  const d = await env.deadlines.prepare(`
    SELECT * FROM deadlines WHERE id = ?
  `).bind(id).first();

  if (!d) return showDeadlines(env, chatId, messageId);

  const text = [
    d.subject.toUpperCase(),
    d.title,
    "",
    `Дедлайн: ${formatDate(d.due_at)} МСК`,
    `${status(d.due_at)} Осталось: ${remaining(d.due_at)}`,
    "",
    "ТРЕБОВАНИЯ",
    d.requirements || "Пока не добавлены",
    "",
    d.criteria ? `КРИТЕРИИ ОЦЕНКИ\n${d.criteria}` : ""
  ].join("\n");

  const keyboard = [];

  if (d.submission_url) {
    keyboard.push([{
      text: "Перейти к сдаче ↗",
      url: d.submission_url
    }]);
  }

  keyboard.push([{
    text: "← Все дедлайны",
    callback_data: "list"
  }]);

  await send(env, chatId, messageId, text, keyboard);
}

async function send(env, chatId, messageId, text, keyboard) {
  const data = {
    chat_id: chatId,
    text,
    reply_markup: {
      inline_keyboard: keyboard
    }
  };

  if (messageId) {
    data.message_id = messageId;

    try {
      await telegram(env, "editMessageText", data);
    } catch (error) {
      if (!error.message.includes("message is not modified")) {
        throw error;
      }
    }
  } else {
    await telegram(env, "sendMessage", data);
  }
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") {
      return new Response("Bot is running");
    }

    if (
      !env.WEBHOOK_SECRET ||
      request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET
    ) {
      return new Response("Forbidden", { status: 403 });
    }

    const update = await request.json();

    if (await handleAdmin(env, update, send, telegram, showDeadlines)) {
      return new Response("OK");
    }

    if (update.message) {
      const message = update.message;
      const command = message.text?.split(" ")[0];

      if (command === "/start" || command === "/deadlines") {
        await showDeadlines(env, message.chat.id);
      } else if (command === "/hidekeyboard" && message.chat.type === "private") {
        await telegram(env, "sendMessage", {
          chat_id: message.chat.id,
          text: "Клавиатура скрыта. Актуальные дедлайны — /deadlines.",
          reply_markup: { remove_keyboard: true }
        });
      }
    }

    if (update.callback_query) {
      const q = update.callback_query;

      await telegram(env, "answerCallbackQuery", {
        callback_query_id: q.id
      });

      if (q.data === "list") {
        await showDeadlines(
          env, q.message.chat.id, q.message.message_id
        );
      } else if (q.data?.startsWith("deadline_")) {
        await showDeadline(
          env,
          q.message.chat.id,
          q.message.message_id,
          q.data.split("_")[1]
        );
      }
    }

    return new Response("OK");
  }
};
