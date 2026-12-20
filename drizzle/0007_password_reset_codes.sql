CREATE TABLE password_reset_codes (
  username_key TEXT PRIMARY KEY REFERENCES users(username_key) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX password_reset_expiration ON password_reset_codes(expires_at);
