CREATE TABLE `practice_loop` (
	`id` text PRIMARY KEY NOT NULL,
	`song_id` text NOT NULL,
	`name` text NOT NULL,
	`start_bar` integer NOT NULL,
	`end_bar` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`song_id`) REFERENCES `song`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `practice_loop_song_idx` ON `practice_loop` (`song_id`,`start_bar`);--> statement-breakpoint
CREATE TABLE `practice_place` (
	`song_id` text PRIMARY KEY NOT NULL,
	`place` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`song_id`) REFERENCES `song`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `practice_time` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`song_id` text,
	`ms` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`song_id`) REFERENCES `song`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `practice_time_day_idx` ON `practice_time` (`user_id`,`day`,`song_id`);--> statement-breakpoint
CREATE INDEX `practice_time_song_idx` ON `practice_time` (`song_id`);