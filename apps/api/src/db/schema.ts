import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const staffRoleEnum = pgEnum('staff_role', [
  'super_admin',
  'diocese_approver',
  'forane_vicar',
  'church_vicar',
  'librarian',
]);

export const localeEnum = pgEnum('app_locale', ['en', 'ml']);

export const dioceses = pgTable(
  'dioceses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    code: text('code').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('dioceses_code_uidx').on(t.code)],
);

export const foranes = pgTable(
  'foranes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    dioceseId: uuid('diocese_id')
      .notNull()
      .references(() => dioceses.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    code: text('code').notNull(),
    // References churches.id via DEFERRABLE INITIALLY DEFERRED FK created in SQL migration
    seatChurchId: uuid('seat_church_id'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('foranes_diocese_code_uidx').on(t.dioceseId, t.code)],
);

export const churches = pgTable(
  'churches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    dioceseId: uuid('diocese_id')
      .notNull()
      .references(() => dioceses.id, { onDelete: 'restrict' }),
    foraneId: uuid('forane_id')
      .notNull()
      .references(() => foranes.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    code: text('code').notNull(),
    place: text('place'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('churches_diocese_code_uidx').on(t.dioceseId, t.code),
    index('churches_forane_idx').on(t.foraneId),
  ],
);

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    fullName: text('full_name').notNull(),
    preferredLocale: localeEnum('preferred_locale').notNull().default('en'),
    isActive: boolean('is_active').notNull().default(true),
    failedLoginCount: integer('failed_login_count').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_email_lower_uidx').on(t.email)],
);

export const roleAssignments = pgTable(
  'role_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    role: staffRoleEnum('role').notNull(),
    dioceseId: uuid('diocese_id').references(() => dioceses.id, { onDelete: 'restrict' }),
    foraneId: uuid('forane_id').references(() => foranes.id, { onDelete: 'restrict' }),
    churchId: uuid('church_id').references(() => churches.id, { onDelete: 'restrict' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull().defaultNow(),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    assignedBy: uuid('assigned_by').references(() => users.id, { onDelete: 'restrict' }),
    revokeReason: text('revoke_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('role_assignments_active_idx').on(t.userId, t.revokedAt, t.startsAt, t.endsAt)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('sessions_token_hash_uidx').on(t.tokenHash),
    index('sessions_user_expires_idx').on(t.userId, t.expiresAt),
  ],
);

export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('password_reset_tokens_hash_uidx').on(t.tokenHash)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorRole: text('actor_role'),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id'),
    dioceseId: uuid('diocese_id').references(() => dioceses.id, { onDelete: 'set null' }),
    foraneId: uuid('forane_id').references(() => foranes.id, { onDelete: 'set null' }),
    churchId: uuid('church_id').references(() => churches.id, { onDelete: 'set null' }),
    isOverride: boolean('is_override').notNull().default(false),
    reason: text('reason'),
    requestId: text('request_id'),
    diff: jsonb('diff'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_logs_created_idx').on(t.createdAt),
    index('audit_logs_resource_idx').on(t.resourceType, t.resourceId),
    index('audit_logs_church_idx').on(t.churchId, t.createdAt),
  ],
);

export const retentionSettings = pgTable(
  'retention_settings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    scopeType: text('scope_type').notNull(),
    dioceseId: uuid('diocese_id').references(() => dioceses.id, { onDelete: 'cascade' }),
    memberInactivityDays: integer('member_inactivity_days').notNull().default(365),
    returnedLoanRetentionDays: integer('returned_loan_retention_days').notNull().default(730),
    auditLogRetentionDays: integer('audit_log_retention_days').notNull().default(1825),
    requestExpiryDays: integer('request_expiry_days').notNull().default(7),
    defaultLoanDays: integer('default_loan_days').notNull().default(14),
    interChurchLoanDays: integer('inter_church_loan_days').notNull().default(30),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('retention_settings_scope_uidx').on(t.scopeType, t.dioceseId)],
);

export const systemSettings = pgTable('system_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
