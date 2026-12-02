CREATE TABLE IF NOT EXISTS admin_draft (
    telegram_id INTEGER PRIMARY KEY,
    update_id INTEGER NOT NULL,
    revision TEXT NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    state TEXT
);
