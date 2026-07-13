CREATE TABLE `opportunities` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`status` text NOT NULL,
	`domain` text NOT NULL,
	`possible_duplicate` integer DEFAULT false NOT NULL,
	`snapshot_json` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `opportunities_session_created_at_id_idx` ON `opportunities` (`session_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `opportunities_status_idx` ON `opportunities` (`status`);--> statement-breakpoint
CREATE INDEX `opportunities_domain_idx` ON `opportunities` (`domain`);--> statement-breakpoint
CREATE INDEX `opportunities_possible_duplicate_idx` ON `opportunities` (`possible_duplicate`);--> statement-breakpoint
CREATE TABLE `opportunity_events` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`opportunity_id` text NOT NULL,
	`type` text NOT NULL,
	`timestamp` text NOT NULL,
	`event_json` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `opportunity_events_opportunity_time_id_idx` ON `opportunity_events` (`opportunity_id`,`timestamp`,`id`);--> statement-breakpoint
CREATE INDEX `opportunity_events_session_time_id_idx` ON `opportunity_events` (`session_id`,`timestamp`,`id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`source_type` text NOT NULL,
	`title` text NOT NULL,
	`domain` text NOT NULL,
	`domain_mode` text DEFAULT 'auto' NOT NULL,
	`status` text NOT NULL,
	`speaker_map_json` text DEFAULT '{}' NOT NULL,
	`rolling_summary` text DEFAULT '' NOT NULL,
	`audio_path` text,
	`created_at` text NOT NULL,
	`ended_at` text
);
--> statement-breakpoint
CREATE INDEX `sessions_created_at_id_idx` ON `sessions` (`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `suppressed_evidence` (
	`session_id` text NOT NULL,
	`segment_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`session_id`, `segment_id`),
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `sync_records` (
	`id` text PRIMARY KEY NOT NULL,
	`opportunity_id` text NOT NULL,
	`target` text NOT NULL,
	`status` text NOT NULL,
	`external_id` text,
	`error` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `sync_records_opportunity_idx` ON `sync_records` (`opportunity_id`);--> statement-breakpoint
CREATE INDEX `sync_records_status_idx` ON `sync_records` (`status`);--> statement-breakpoint
CREATE TABLE `transcript_segments` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`start_ms` integer NOT NULL,
	`role` text NOT NULL,
	`segment_json` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `transcript_segments_session_time_id_idx` ON `transcript_segments` (`session_id`,`start_ms`,`id`);