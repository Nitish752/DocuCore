import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  numeric,
  bigserial,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    planTier: text('plan_tier').notNull().default('starter'),
    monthlyPageQuota: integer('monthly_page_quota').notNull().default(5000),
    retentionDaysDefault: integer('retention_days_default').notNull().default(365),
    settingsJsonb: jsonb('settings_jsonb').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('organizations_slug_uidx').on(table.slug)],
);

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    fullName: text('full_name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  },
  (table) => [uniqueIndex('users_email_uidx').on(table.email)],
);

export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('VIEWER'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('memberships_tenant_user_uidx').on(table.tenantId, table.userId),
    index('memberships_tenant_idx').on(table.tenantId),
  ],
);

export const documentTypes = pgTable(
  'document_types',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    displayName: text('display_name').notNull(),
    autoApproveMinConfidence: numeric('auto_approve_min_confidence', {
      precision: 4,
      scale: 3,
    })
      .notNull()
      .default('0.900'),
    mandatoryReviewAmountThreshold: numeric('mandatory_review_amount_threshold', {
      precision: 14,
      scale: 2,
    })
      .notNull()
      .default('10000.00'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('document_types_tenant_key_uidx').on(table.tenantId, table.key),
    index('document_types_tenant_idx').on(table.tenantId),
  ],
);

export const extractionSchemas = pgTable(
  'extraction_schemas',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    documentTypeId: uuid('document_type_id')
      .notNull()
      .references(() => documentTypes.id, { onDelete: 'cascade' }),
    version: text('version').notNull(),
    jsonSchema: jsonb('json_schema').notNull(),
    validationRulesJsonb: jsonb('validation_rules_jsonb').notNull().default([]),
    isPublished: boolean('is_published').notNull().default(false),
    isImmutable: boolean('is_immutable').notNull().default(false),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('extraction_schemas_doc_type_ver_uidx').on(
      table.tenantId,
      table.documentTypeId,
      table.version,
    ),
    index('extraction_schemas_tenant_idx').on(table.tenantId),
  ],
);

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    originalFilename: text('original_filename').notNull(),
    mimeType: text('mime_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    sha256Hash: text('sha256_hash').notNull(),
    storageKey: text('storage_key').notNull(),
    pageCount: integer('page_count').notNull().default(0),
    classificationType: text('classification_type').notNull().default('unknown'),
    reviewStatus: text('review_status').notNull().default('PENDING'),
    isDuplicate: boolean('is_duplicate').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('documents_tenant_sha256_idx').on(table.tenantId, table.sha256Hash),
    index('documents_tenant_review_idx').on(table.tenantId, table.reviewStatus, table.createdAt),
  ],
);

export const processingJobs = pgTable(
  'processing_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    idempotencyKey: text('idempotency_key').notNull(),
    status: text('status').notNull().default('QUEUED'),
    currentStage: text('current_stage').notNull().default('REGISTERED'),
    attemptCount: integer('attempt_count').notNull().default(0),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('processing_jobs_tenant_idemp_uidx').on(table.tenantId, table.idempotencyKey),
    index('processing_jobs_tenant_status_idx').on(table.tenantId, table.status),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id').notNull(),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id').notNull(),
    diffJsonb: jsonb('diff_jsonb').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('audit_logs_tenant_created_idx').on(table.tenantId, table.createdAt)],
);
