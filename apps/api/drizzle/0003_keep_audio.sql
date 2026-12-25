ALTER TABLE `user` ADD `keep_audio` integer DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE `song` SET `media_expires_at` = NULL WHERE `owner_id` IN (SELECT `id` FROM `user` WHERE `role` = 'admin');
