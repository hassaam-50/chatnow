CREATE TABLE chat_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 64),
  created_by TEXT NOT NULL REFERENCES users(username_key),
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE group_members (
  group_id TEXT NOT NULL REFERENCES chat_groups(id),
  username_key TEXT NOT NULL REFERENCES users(username_key),
  joined_at INTEGER NOT NULL,
  joined_after_id INTEGER NOT NULL DEFAULT 0,
  read_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(group_id, username_key)
);
--> statement-breakpoint
CREATE INDEX group_members_user ON group_members(username_key,group_id);
--> statement-breakpoint
CREATE TABLE group_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL REFERENCES chat_groups(id),
  sender_key TEXT NOT NULL REFERENCES users(username_key),
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 2000),
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX group_messages_group ON group_messages(group_id,id);
--> statement-breakpoint
CREATE INDEX group_messages_sender_time ON group_messages(sender_key,created_at);
