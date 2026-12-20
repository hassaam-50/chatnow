CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY,
  verifier_digest TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX admin_sessions_expiration ON admin_sessions(expires_at);
