ALTER TABLE `astra_settings` ADD `provider` text DEFAULT 'openai' NOT NULL;--> statement-breakpoint
ALTER TABLE `astra_settings` ADD `endpoint_url` text;--> statement-breakpoint
ALTER TABLE `astra_settings` ADD `endpoint_sealed_key` text;--> statement-breakpoint
ALTER TABLE `astra_settings` ADD `endpoint_model` text;--> statement-breakpoint
ALTER TABLE `astra_settings` ADD `endpoint_check_songs` integer DEFAULT false NOT NULL;