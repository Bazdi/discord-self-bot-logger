ALTER TABLE `roles` ADD COLUMN `position` integer;
--> statement-breakpoint
ALTER TABLE `attachments` ADD COLUMN `sha256` text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_attachments_sha256` ON `attachments`(`sha256`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `member_roles` (
  `guild_id` text NOT NULL,
  `user_id` text NOT NULL,
  `role_id` text NOT NULL,
  `updated_at` integer,
  PRIMARY KEY (`guild_id`, `user_id`, `role_id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_member_roles_user` ON `member_roles`(`guild_id`, `user_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `app_meta` (
  `key` text PRIMARY KEY NOT NULL,
  `value` text NOT NULL,
  `updated_at` integer
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `auth_users` (
  `username` text PRIMARY KEY NOT NULL,
  `password_hash` text NOT NULL,
  `role` text NOT NULL DEFAULT 'viewer',
  `totp_secret` text,
  `totp_enabled` integer NOT NULL DEFAULT 0,
  `created_at` integer,
  `updated_at` integer
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `auth_sessions` (
  `id` text PRIMARY KEY NOT NULL,
  `username` text NOT NULL,
  `created_at` integer NOT NULL,
  `expires_at` integer NOT NULL,
  `user_agent` text,
  `ip` text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_auth_sessions_expires` ON `auth_sessions`(`expires_at`);
