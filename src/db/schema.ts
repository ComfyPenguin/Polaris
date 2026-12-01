import { relations, sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const PHOTO_STATUSES = ["processing", "draft", "published", "failed", "deleting"] as const;
export type PhotoStatus = (typeof PHOTO_STATUSES)[number];

export const PHOTO_VARIANT_KINDS = ["thumb", "web", "full", "solve"] as const;
export type PhotoVariantKind = (typeof PHOTO_VARIANT_KINDS)[number];

export const PLATE_SOLVE_JOB_STATUSES = [
  "queued",
  "submitting",
  "polling",
  "enriching",
  "succeeded",
  "failed",
] as const;
export type PlateSolveJobStatus = (typeof PLATE_SOLVE_JOB_STATUSES)[number];

export const CATALOG_SOURCES = ["openngc", "simbad", "manual"] as const;
export type CatalogSource = (typeof CATALOG_SOURCES)[number];

export const DETECTED_OBJECT_SOURCES = ["astrometry", "simbad", "manual"] as const;
export type DetectedObjectSource = (typeof DETECTED_OBJECT_SOURCES)[number];

const utcNowDefault = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const equipmentProfiles = sqliteTable("equipment_profiles", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  telescope: text("telescope"),
  camera: text("camera"),
  mount: text("mount"),
  filterWheel: text("filter_wheel"),
  focalLengthMm: real("focal_length_mm"),
  apertureMm: real("aperture_mm"),
  pixelPitchUm: real("pixel_pitch_um"),
  notes: text("notes"),
  createdAt: text("created_at").notNull().default(utcNowDefault),
  updatedAt: text("updated_at").notNull().default(utcNowDefault),
});

export const photos = sqliteTable(
  "photos",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status", { enum: PHOTO_STATUSES }).notNull().default("processing"),
    capturedAt: text("captured_at"),
    publishedAt: text("published_at"),
    exposureTotalSeconds: real("exposure_total_seconds"),
    subframeCount: integer("subframe_count"),
    subframeSeconds: real("subframe_seconds"),
    isoOrGain: text("iso_or_gain"),
    sensorTempC: real("sensor_temp_c"),
    filtersSummary: text("filters_summary"),
    exifJson: text("exif_json"),
    fitsHeadersJson: text("fits_headers_json"),
    equipmentProfileId: text("equipment_profile_id").references(() => equipmentProfiles.id, {
      onDelete: "set null",
    }),
    raDeg: real("ra_deg"),
    decDeg: real("dec_deg"),
    fovWidthDeg: real("fov_width_deg"),
    fovHeightDeg: real("fov_height_deg"),
    pixelScaleArcsec: real("pixel_scale_arcsec"),
    orientationDeg: real("orientation_deg"),
    createdAt: text("created_at").notNull().default(utcNowDefault),
    updatedAt: text("updated_at").notNull().default(utcNowDefault),
  },
  (table) => [
    index("idx_photos_status_published_at").on(table.status, table.publishedAt),
    index("idx_photos_equipment_profile_id").on(table.equipmentProfileId),
  ],
);

export const photoVariants = sqliteTable(
  "photo_variants",
  {
    id: text("id").primaryKey(),
    photoId: text("photo_id")
      .notNull()
      .references(() => photos.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: PHOTO_VARIANT_KINDS }).notNull(),
    r2Key: text("r2_key").notNull().unique(),
    mimeType: text("mime_type").notNull(),
    width: integer("width"),
    height: integer("height"),
    sizeBytes: integer("size_bytes").notNull(),
    createdAt: text("created_at").notNull().default(utcNowDefault),
  },
  (table) => [uniqueIndex("uq_photo_variants_photo_kind").on(table.photoId, table.kind)],
);

export const plateSolveJobs = sqliteTable(
  "plate_solve_jobs",
  {
    id: text("id").primaryKey(),
    photoId: text("photo_id")
      .notNull()
      .references(() => photos.id, { onDelete: "cascade" }),
    workflowInstanceId: text("workflow_instance_id"),
    astrometrySubmissionId: text("astrometry_submission_id"),
    astrometryJobId: text("astrometry_job_id"),
    status: text("status", { enum: PLATE_SOLVE_JOB_STATUSES }).notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    errorMessage: text("error_message"),
    startedAt: text("started_at"),
    completedAt: text("completed_at"),
    createdAt: text("created_at").notNull().default(utcNowDefault),
    updatedAt: text("updated_at").notNull().default(utcNowDefault),
  },
  (table) => [
    index("idx_plate_solve_jobs_photo_id").on(table.photoId),
    index("idx_plate_solve_jobs_status").on(table.status),
  ],
);

export const catalogObjects = sqliteTable(
  "catalog_objects",
  {
    id: text("id").primaryKey(),
    designation: text("designation").notNull().unique(),
    messier: text("messier"),
    ngc: text("ngc"),
    ic: text("ic"),
    commonName: text("common_name"),
    aliases: text("aliases"),
    objectType: text("object_type").notNull(),
    constellation: text("constellation"),
    raDeg: real("ra_deg"),
    decDeg: real("dec_deg"),
    magnitude: real("magnitude"),
    majorAxisArcmin: real("major_axis_arcmin"),
    minorAxisArcmin: real("minor_axis_arcmin"),
    positionAngleDeg: real("position_angle_deg"),
    hubbleType: text("hubble_type"),
    searchText: text("search_text").notNull(),
    source: text("source", { enum: CATALOG_SOURCES }).notNull().default("openngc"),
    createdAt: text("created_at").notNull().default(utcNowDefault),
    updatedAt: text("updated_at").notNull().default(utcNowDefault),
  },
  (table) => [
    index("idx_catalog_objects_messier").on(table.messier),
    index("idx_catalog_objects_ngc").on(table.ngc),
    index("idx_catalog_objects_ic").on(table.ic),
    index("idx_catalog_objects_constellation").on(table.constellation),
    index("idx_catalog_objects_object_type").on(table.objectType),
    index("idx_catalog_objects_common_name").on(table.commonName),
  ],
);

export const detectedObjects = sqliteTable(
  "detected_objects",
  {
    id: text("id").primaryKey(),
    photoId: text("photo_id")
      .notNull()
      .references(() => photos.id, { onDelete: "cascade" }),
    catalogObjectId: text("catalog_object_id").references(() => catalogObjects.id, {
      onDelete: "set null",
    }),
    rawLabel: text("raw_label").notNull(),
    pixelX: real("pixel_x"),
    pixelY: real("pixel_y"),
    raDeg: real("ra_deg"),
    decDeg: real("dec_deg"),
    confidence: real("confidence"),
    source: text("source", { enum: DETECTED_OBJECT_SOURCES }).notNull().default("astrometry"),
    createdAt: text("created_at").notNull().default(utcNowDefault),
  },
  (table) => [
    index("idx_detected_objects_photo_id").on(table.photoId),
    index("idx_detected_objects_catalog_object_id").on(table.catalogObjectId),
  ],
);

export const equipmentProfilesRelations = relations(equipmentProfiles, ({ many }) => ({
  photos: many(photos),
}));

export const photosRelations = relations(photos, ({ one, many }) => ({
  equipmentProfile: one(equipmentProfiles, {
    fields: [photos.equipmentProfileId],
    references: [equipmentProfiles.id],
  }),
  variants: many(photoVariants),
  plateSolveJobs: many(plateSolveJobs),
  detectedObjects: many(detectedObjects),
}));

export const photoVariantsRelations = relations(photoVariants, ({ one }) => ({
  photo: one(photos, {
    fields: [photoVariants.photoId],
    references: [photos.id],
  }),
}));

export const plateSolveJobsRelations = relations(plateSolveJobs, ({ one }) => ({
  photo: one(photos, {
    fields: [plateSolveJobs.photoId],
    references: [photos.id],
  }),
}));

export const catalogObjectsRelations = relations(catalogObjects, ({ many }) => ({
  detectedObjects: many(detectedObjects),
}));

export const detectedObjectsRelations = relations(detectedObjects, ({ one }) => ({
  photo: one(photos, {
    fields: [detectedObjects.photoId],
    references: [photos.id],
  }),
  catalogObject: one(catalogObjects, {
    fields: [detectedObjects.catalogObjectId],
    references: [catalogObjects.id],
  }),
}));

export type EquipmentProfile = typeof equipmentProfiles.$inferSelect;
export type NewEquipmentProfile = typeof equipmentProfiles.$inferInsert;

export type Photo = typeof photos.$inferSelect;
export type NewPhoto = typeof photos.$inferInsert;

export type PhotoVariant = typeof photoVariants.$inferSelect;
export type NewPhotoVariant = typeof photoVariants.$inferInsert;

export type PlateSolveJob = typeof plateSolveJobs.$inferSelect;
export type NewPlateSolveJob = typeof plateSolveJobs.$inferInsert;

export type CatalogObject = typeof catalogObjects.$inferSelect;
export type NewCatalogObject = typeof catalogObjects.$inferInsert;

export type DetectedObject = typeof detectedObjects.$inferSelect;
export type NewDetectedObject = typeof detectedObjects.$inferInsert;
