DROP INDEX `practice_time_day_idx`;--> statement-breakpoint
CREATE INDEX `practice_time_user_idx` ON `practice_time` (`user_id`,`day`);