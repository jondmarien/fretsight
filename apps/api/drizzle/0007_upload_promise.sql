CREATE TABLE `upload_promise` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`song_id` text NOT NULL,
	`title` text NOT NULL,
	`version` integer NOT NULL,
	`created_at` integer NOT NULL,
	`song_deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `upload_promise_song_idx` ON `upload_promise` (`song_id`);--> statement-breakpoint
CREATE INDEX `upload_promise_user_idx` ON `upload_promise` (`user_id`);--> statement-breakpoint
CREATE INDEX `upload_promise_deleted_idx` ON `upload_promise` (`song_deleted_at`);