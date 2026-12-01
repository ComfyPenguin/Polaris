CREATE TABLE `catalog_objects` (
	`id` text PRIMARY KEY NOT NULL,
	`designation` text NOT NULL,
	`messier` text,
	`ngc` text,
	`ic` text,
	`common_name` text,
	`aliases` text,
	`object_type` text NOT NULL,
	`constellation` text,
	`ra_deg` real,
	`dec_deg` real,
	`magnitude` real,
	`major_axis_arcmin` real,
	`minor_axis_arcmin` real,
	`position_angle_deg` real,
	`hubble_type` text,
	`search_text` text NOT NULL,
	`source` text DEFAULT 'openngc' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_objects_designation_unique` ON `catalog_objects` (`designation`);--> statement-breakpoint
CREATE INDEX `idx_catalog_objects_messier` ON `catalog_objects` (`messier`);--> statement-breakpoint
CREATE INDEX `idx_catalog_objects_ngc` ON `catalog_objects` (`ngc`);--> statement-breakpoint
CREATE INDEX `idx_catalog_objects_ic` ON `catalog_objects` (`ic`);--> statement-breakpoint
CREATE INDEX `idx_catalog_objects_constellation` ON `catalog_objects` (`constellation`);--> statement-breakpoint
CREATE INDEX `idx_catalog_objects_object_type` ON `catalog_objects` (`object_type`);--> statement-breakpoint
CREATE INDEX `idx_catalog_objects_common_name` ON `catalog_objects` (`common_name`);--> statement-breakpoint
CREATE TABLE `detected_objects` (
	`id` text PRIMARY KEY NOT NULL,
	`photo_id` text NOT NULL,
	`catalog_object_id` text,
	`raw_label` text NOT NULL,
	`pixel_x` real,
	`pixel_y` real,
	`ra_deg` real,
	`dec_deg` real,
	`confidence` real,
	`source` text DEFAULT 'astrometry' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`catalog_object_id`) REFERENCES `catalog_objects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_detected_objects_photo_id` ON `detected_objects` (`photo_id`);--> statement-breakpoint
CREATE INDEX `idx_detected_objects_catalog_object_id` ON `detected_objects` (`catalog_object_id`);--> statement-breakpoint
CREATE TABLE `equipment_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`telescope` text,
	`camera` text,
	`mount` text,
	`filter_wheel` text,
	`focal_length_mm` real,
	`aperture_mm` real,
	`pixel_pitch_um` real,
	`notes` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `photo_variants` (
	`id` text PRIMARY KEY NOT NULL,
	`photo_id` text NOT NULL,
	`kind` text NOT NULL,
	`r2_key` text NOT NULL,
	`mime_type` text NOT NULL,
	`width` integer,
	`height` integer,
	`size_bytes` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `photo_variants_r2_key_unique` ON `photo_variants` (`r2_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_photo_variants_photo_kind` ON `photo_variants` (`photo_id`,`kind`);--> statement-breakpoint
CREATE TABLE `photos` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`status` text DEFAULT 'processing' NOT NULL,
	`captured_at` text,
	`published_at` text,
	`exposure_total_seconds` real,
	`subframe_count` integer,
	`subframe_seconds` real,
	`iso_or_gain` text,
	`sensor_temp_c` real,
	`filters_summary` text,
	`exif_json` text,
	`fits_headers_json` text,
	`equipment_profile_id` text,
	`ra_deg` real,
	`dec_deg` real,
	`fov_width_deg` real,
	`fov_height_deg` real,
	`pixel_scale_arcsec` real,
	`orientation_deg` real,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`equipment_profile_id`) REFERENCES `equipment_profiles`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `photos_slug_unique` ON `photos` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_photos_status_published_at` ON `photos` (`status`,`published_at`);--> statement-breakpoint
CREATE INDEX `idx_photos_equipment_profile_id` ON `photos` (`equipment_profile_id`);--> statement-breakpoint
CREATE TABLE `plate_solve_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`photo_id` text NOT NULL,
	`workflow_instance_id` text,
	`astrometry_submission_id` text,
	`astrometry_job_id` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`error_message` text,
	`started_at` text,
	`completed_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_plate_solve_jobs_photo_id` ON `plate_solve_jobs` (`photo_id`);--> statement-breakpoint
CREATE INDEX `idx_plate_solve_jobs_status` ON `plate_solve_jobs` (`status`);