CREATE TABLE IF NOT EXISTS `room_limits` (
	`bucket` text PRIMARY KEY NOT NULL,
	`ready_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `room_limits_refill` ON `room_limits` (`ready_at`);