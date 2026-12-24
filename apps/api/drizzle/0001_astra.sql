CREATE TABLE `astra_call` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`payer` text NOT NULL,
	`purpose` text NOT NULL,
	`reserved` integer NOT NULL,
	`cost` integer,
	`created_at` integer NOT NULL,
	`settled_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `astra_call_month_idx` ON `astra_call` (`payer`,`created_at`);--> statement-breakpoint
CREATE INDEX `astra_call_user_idx` ON `astra_call` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `astra_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`sealed_key` text,
	`key_hint` text,
	`cap` integer,
	`shared` integer DEFAULT false NOT NULL,
	`problem` text,
	`problem_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `job` ADD `interpreted_attempt` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `song` ADD `astra` text;