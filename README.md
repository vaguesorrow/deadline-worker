# Deadline Worker

Telegram-бот на Cloudflare Workers с хранением дедлайнов в D1. Команда `/deadlines` показывает актуальные сроки, а `/admin` открывает управление дедлайнами в личном чате с ботом.

## Локальный запуск

```sh
npm ci
npx wrangler d1 execute deadlines --local --file=schema.sql
npx wrangler d1 migrations apply deadlines --local
npm run dev
```

Для работы с Telegram задайте в локальном файле `.dev.vars` переменные `BOT_TOKEN`, `WEBHOOK_SECRET` и `ADMIN_TELEGRAM_ID`. Последняя содержит числовой ID администратора в Telegram. Без неё админка недоступна.

Тесты запускаются командой `npm test -- --run`.

## Развёртывание

1. Создайте бота через BotFather. Для нового развёртывания создайте базу командой `npx wrangler d1 create deadlines` и подставьте её `database_id` в `wrangler.jsonc`. Оставьте имя привязки `deadlines`.
2. Инициализируйте новую базу и примените миграции.

   ```sh
   npx wrangler d1 execute deadlines --remote --file=schema.sql
   npx wrangler d1 migrations apply deadlines --remote
   ```

3. Сохраните параметры через `npx wrangler secret put BOT_TOKEN`, `npx wrangler secret put WEBHOOK_SECRET` и `npx wrangler secret put ADMIN_TELEGRAM_ID`. Для существующего деплоя задайте ID текущего администратора перед обновлением кода.
4. Выполните `npm run deploy` и зарегистрируйте URL Worker через Telegram Bot API. В примере значения берутся из переменных текущей оболочки.

   ```sh
   curl --fail-with-body --request POST \
     "https://api.telegram.org/bot${BOT_TOKEN}/setWebhook" \
     --data-urlencode "url=${WORKER_URL}" \
     --data-urlencode "secret_token=${WEBHOOK_SECRET}"
   ```

[Секреты Workers](https://developers.cloudflare.com/workers/configuration/secrets/) · [Миграции D1](https://developers.cloudflare.com/d1/reference/migrations/) · [Telegram setWebhook](https://core.telegram.org/bots/api#setwebhook)
