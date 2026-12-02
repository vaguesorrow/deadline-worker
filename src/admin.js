const PAGE_SIZE = 10;
const FIELDS = [
  { key: "subject", prompt: "Введи предмет.", limit: 100 },
  { key: "title", prompt: "Введи название задания.", limit: 200 },
  { key: "date", prompt: "Введи дату в формате ГГГГ-ММ-ДД." },
  { key: "time", prompt: "Введи время по Москве в формате ЧЧ:ММ." },
  { key: "requirements", prompt: "Введи требования или отправь «-».", limit: 1500 },
  { key: "criteria", prompt: "Введи критерии или отправь «-».", limit: 1500 },
  { key: "submission_url", prompt: "Введи ссылку на сдачу (https:// или http://) или отправь «-».", limit: 1000 }
];

const button = (text, action) => ({ text, callback_data: `admin:${action}` });
const back = [button("← В админку", "menu")];

function owner(event, chat, adminId) {
  return Number.isSafeInteger(adminId) && adminId > 0 && event?.from?.id === adminId && chat?.type === "private" && chat.id === adminId;
}

function validValue(field, value) {
  if (field.key === "date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value);
    return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
  }
  if (field.key === "time") return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (!value || value.length > field.limit) return false;
  if (field.key !== "submission_url" || value === "-") return true;
  try {
    return ["http:", "https:"].includes(new URL(value).protocol) && /^https?:\/\//i.test(value);
  } catch {
    return false;
  }
}

export async function handleAdmin(env, update, send, telegram, showDeadlines) {
  const message = update.message;
  const query = update.callback_query;
  const command = message?.text?.split(/\s/, 1)[0];
  const open = command === "/admin";
  const cancel = command === "/cancel";
  const adminButton = query?.data?.startsWith("admin:");
  if (adminButton) await telegram(env, "answerCallbackQuery", { callback_query_id: query.id });

  const adminId = Number(env.ADMIN_TELEGRAM_ID);
  const chat = (message ?? query?.message)?.chat;
  if (!owner(message ?? query, chat, adminId)) return Boolean(open || cancel || adminButton);
  if (query && !adminButton) return false;
  if (!open && !cancel && !adminButton && (!message?.text || command.startsWith("/"))) return false;

  const db = env.deadlines;
  const id = update.update_id;
  const revision = crypto.randomUUID();
  const reply = (text, keyboard = [], edit = true) =>
    send(env, chat.id, edit ? query?.message?.message_id : null, text, keyboard);
  const writeDraft = state => db.prepare(`
    INSERT INTO admin_draft (telegram_id, update_id, revision, state) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT (telegram_id) DO UPDATE
    SET update_id = ?2, revision = ?3, state = ?4, updated_at = unixepoch()
    WHERE admin_draft.update_id < ?2 OR admin_draft.updated_at <= unixepoch() - 604800
  `).bind(adminId, id, revision, state === null ? null : JSON.stringify(state));
  const updated = "EXISTS (SELECT 1 FROM admin_draft WHERE telegram_id = ? AND revision = ?)";

  async function menu() {
    const count = await db.prepare(`
      SELECT count(*) AS total FROM deadlines WHERE julianday(due_at) > julianday('now')
    `).first("total");
    await reply(`Управление дедлайнами\n\nАктивных дедлайнов: ${count}`, [
      [button("+ Добавить дедлайн", "add")],
      [button("Редактировать дедлайн", "edit:0")],
      [button("Удалить дедлайн", "delete:0")],
      [button("Архив", "archive:0")],
      [button("← К списку дедлайнов", "list")]
    ]);
  }

  if (open || cancel) {
    await writeDraft(null).run();
    await menu();
    return true;
  }

  if (adminButton) {
    const [, action, argument, fieldIndex] = query.data.split(":");
    const number = Number(argument);
    if (action === "menu" || action === "list") {
      await writeDraft(null).run();
      if (action === "list") await showDeadlines(env, chat.id, query.message.message_id);
      else await menu();
    } else if (action === "add") {
      await writeDraft({ values: [] }).run();
      await reply(FIELDS[0].prompt, [back]);
    } else if (["edit", "delete", "archive"].includes(action) && Number.isSafeInteger(number) && number >= 0) {
      await writeDraft(null).run();
      const archive = action === "archive";
      const { results } = await db.prepare(`
        SELECT id, subject, title, due_at FROM deadlines
        WHERE (julianday(due_at) > julianday('now')) = ?
        ORDER BY julianday(due_at) ${archive ? "DESC" : "ASC"}, id
        LIMIT ? OFFSET ?
      `).bind(archive ? 0 : 1, PAGE_SIZE + 1, number * PAGE_SIZE).all();
      const rows = results.slice(0, PAGE_SIZE);
      const navigation = [];
      if (number > 0) navigation.push(button("← Назад", `${action}:${number - 1}`));
      if (results.length > PAGE_SIZE) navigation.push(button("Далее →", `${action}:${number + 1}`));
      const keyboard = archive ? [] : rows.map(row => [
        button(`${row.subject} — ${row.title}`.slice(0, 70), `${action === "edit" ? "fields" : "confirm"}:${row.id}`)
      ]);
      if (navigation.length) keyboard.push(navigation);
      const heading = { edit: "Выбери дедлайн для редактирования.", delete: "Выбери дедлайн для удаления.", archive: "Архив" }[action];
      const lines = archive ? rows.map(row =>
        `${row.subject.slice(0, 65)} — ${row.title.slice(0, 100)}\n${new Date(row.due_at).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} МСК`
      ) : [];
      await reply([heading, ...lines, ...(rows.length ? [] : ["Дедлайнов пока нет."])].join("\n\n"), [...keyboard, back]);
    } else if (["fields", "field", "confirm", "remove"].includes(action) && Number.isSafeInteger(number) && number > 0) {
      const row = await db.prepare("SELECT * FROM deadlines WHERE id = ?").bind(number).first();
      if (!row) {
        await reply("Дедлайн уже удалён.", [back]);
      } else if (action === "fields") {
        await writeDraft(null).run();
        const labels = ["Предмет", "Название", "Дата", "Время", "Требования", "Критерии", "Ссылка"];
        await reply(`Что изменить?\n${row.subject} — ${row.title}`, [
          ...labels.map((label, index) => [button(label, `field:${number}:${index}`)]),
          back
        ]);
      } else if (action === "field" && FIELDS[Number(fieldIndex)]) {
        const index = Number(fieldIndex);
        await writeDraft({ deadlineId: number, fieldIndex: index }).run();
        await reply(FIELDS[index].prompt, [back]);
      } else if (action === "confirm") {
        await writeDraft(null).run();
        await reply(`Удалить «${row.title}»?`, [[button("Да, удалить", `remove:${number}`)], back]);
      } else if (action === "remove") {
        const [saved, deleted] = await db.batch([
          writeDraft(null),
          db.prepare(`
            DELETE FROM deadlines WHERE id = ?
              AND ${updated}
          `).bind(number, adminId, revision)
        ]);
        if (saved.meta.changes || deleted.meta.changes) await reply("Дедлайн удалён.", [back]);
      }
    }
    return true;
  }

  const draft = await db.prepare(
    "SELECT update_id, revision, state FROM admin_draft WHERE telegram_id = ? AND updated_at > unixepoch() - 604800"
  ).bind(adminId).first();
  if (!draft?.state || id <= draft.update_id) return false;

  const state = JSON.parse(draft.state);
  const editing = state.deadlineId !== undefined;
  const index = editing ? state.fieldIndex : state.values.length;
  const field = FIELDS[index];
  const value = message.text.trim();
  if (!validValue(field, value)) {
    await reply(`Проверь формат${field.limit ? ` и длину (до ${field.limit} знаков)` : ""}.\n${field.prompt}`, [back]);
    return true;
  }

  const newValue = index >= 4 && value === "-" ? null : value;
  const values = editing ? null : [...state.values, newValue];
  const nextField = values && FIELDS[values.length];
  const nextState = nextField ? JSON.stringify({ values }) : null;
  const advance = db.prepare(`
    UPDATE admin_draft SET update_id = ?, revision = ?, state = ?, updated_at = unixepoch()
    WHERE telegram_id = ? AND revision = ?
  `).bind(id, revision, nextState, adminId, draft.revision);
  if (nextField) {
    if ((await advance.run()).meta.changes) await reply(nextField.prompt, [back]);
    return true;
  }

  let mutation;
  if (editing) {
    // Column names come from FIELDS. Date and time share the existing due_at column.
    const column = ["date", "time"].includes(field.key) ? "due_at" : field.key;
    const expression = {
      date: "? || 'T' || strftime('%H:%M:%S', due_at, '+3 hours') || '+03:00'",
      time: "date(due_at, '+3 hours') || 'T' || ? || ':00+03:00'"
    }[field.key] ?? "?";
    mutation = db.prepare(`UPDATE deadlines SET ${column} = ${expression} WHERE id = ? AND ${updated}`)
      .bind(newValue, state.deadlineId, adminId, revision);
  } else {
    const [subject, title, date, time, requirements, criteria, url] = values;
    mutation = db.prepare(`
      INSERT INTO deadlines (subject, title, due_at, requirements, criteria, submission_url)
      SELECT ?, ?, ?, ?, ?, ? WHERE ${updated}
    `).bind(subject, title, `${date}T${time}:00+03:00`, requirements, criteria, url, adminId, revision);
  }
  const [saved, changed] = await db.batch([advance, mutation]);
  if (saved.meta.changes) {
    await reply(changed.meta.changes ? (editing ? "Изменение сохранено." : "Дедлайн добавлен.") : "Дедлайн уже удалён.", [back]);
  }
  return true;
}
