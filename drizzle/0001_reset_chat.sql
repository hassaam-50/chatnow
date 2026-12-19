DROP TABLE messages;
--> statement-breakpoint
DROP TABLE sessions;
--> statement-breakpoint
DROP TABLE users;
--> statement-breakpoint
CREATE TABLE users (
  username_key TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  username_key TEXT NOT NULL REFERENCES users(username_key),
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX sessions_expiration ON sessions(expires_at);
--> statement-breakpoint
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username_key TEXT NOT NULL REFERENCES users(username_key),
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 1000),
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX messages_user_time ON messages(username_key, created_at);
