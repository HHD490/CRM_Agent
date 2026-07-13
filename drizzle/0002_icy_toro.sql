ALTER TABLE `sessions` ADD `reconciliation_required` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `transcript_segments` ADD `analysis_status` text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
UPDATE `transcript_segments` SET `analysis_status` = 'completed';
