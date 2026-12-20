CREATE TABLE push_devices (
  fcm_token TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  username_key TEXT NOT NULL REFERENCES users(username_key) ON DELETE CASCADE,
  registered_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX push_devices_user ON push_devices(username_key, registered_at);
--> statement-breakpoint
CREATE INDEX push_devices_session ON push_devices(session_hash);
