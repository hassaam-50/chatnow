CREATE TABLE web_push_devices (
  endpoint TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  username_key TEXT NOT NULL REFERENCES users(username_key) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  registered_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX web_push_devices_user ON web_push_devices(username_key, registered_at);
--> statement-breakpoint
CREATE INDEX web_push_devices_session ON web_push_devices(session_hash);
