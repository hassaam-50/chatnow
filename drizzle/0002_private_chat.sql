ALTER TABLE users ADD COLUMN password_salt TEXT;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN password_hash TEXT;
--> statement-breakpoint
ALTER TABLE sessions ADD COLUMN password_authenticated INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE friendships (
  user_a TEXT NOT NULL REFERENCES users(username_key),
  user_b TEXT NOT NULL REFERENCES users(username_key),
  requested_by TEXT NOT NULL REFERENCES users(username_key),
  status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined')),
  updated_at INTEGER NOT NULL,
  a_read_id INTEGER NOT NULL DEFAULT 0,
  b_read_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_a,user_b),
  CHECK(user_a < user_b),
  CHECK(requested_by IN (user_a,user_b))
);
--> statement-breakpoint
CREATE INDEX friendships_b ON friendships(user_b,status);
--> statement-breakpoint
CREATE TABLE private_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_a TEXT NOT NULL,
  user_b TEXT NOT NULL,
  sender_key TEXT NOT NULL REFERENCES users(username_key),
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 2000),
  created_at INTEGER NOT NULL,
  FOREIGN KEY(user_a,user_b) REFERENCES friendships(user_a,user_b),
  CHECK(sender_key IN (user_a,user_b))
);
--> statement-breakpoint
CREATE INDEX private_messages_pair ON private_messages(user_a,user_b,id);
--> statement-breakpoint
CREATE INDEX private_messages_sender_time ON private_messages(sender_key,created_at);
--> statement-breakpoint
CREATE TABLE auth_attempts (
  attempt_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
