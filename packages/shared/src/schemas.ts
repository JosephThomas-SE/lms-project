import { z } from 'zod';
import { STAFF_ROLES } from './roles.js';

export const uuidSchema = z.string().uuid();
export const localeSchema = z.enum(['en', 'ml']);

export const loginInputSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(200),
});

export const forgotPasswordInputSchema = z.object({
  email: z.string().trim().email().max(255),
});

export const resetPasswordInputSchema = z.object({
  token: z.string().min(16).max(256),
  newPassword: z.string().min(8).max(200),
});

export const createDioceseSchema = z.object({
  name: z.string().trim().min(2).max(160),
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/i),
});

export const updateDioceseSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  isActive: z.boolean().optional(),
  reason: z.string().trim().min(5).max(500).optional(),
});

export const createForaneSchema = z.object({
  dioceseId: uuidSchema,
  name: z.string().trim().min(2).max(160),
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/i),
  seatChurchName: z.string().trim().min(2).max(160),
  seatChurchCode: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/i),
  seatChurchPlace: z.string().trim().max(160).optional(),
});

export const updateForaneSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  seatChurchId: uuidSchema.optional(),
  isActive: z.boolean().optional(),
  reason: z.string().trim().min(5).max(500).optional(),
});

export const createChurchSchema = z.object({
  dioceseId: uuidSchema,
  foraneId: uuidSchema,
  name: z.string().trim().min(2).max(160),
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/i),
  place: z.string().trim().max(160).optional(),
});

export const updateChurchSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  place: z.string().trim().max(160).nullable().optional(),
  isActive: z.boolean().optional(),
  reason: z.string().trim().min(5).max(500).optional(),
});

export const createUserSchema = z.object({
  email: z.string().trim().email().max(255),
  fullName: z.string().trim().min(2).max(160),
  password: z.string().min(8).max(200),
  preferredLocale: localeSchema.default('en'),
});

export const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(160).optional(),
  preferredLocale: localeSchema.optional(),
  isActive: z.boolean().optional(),
  reason: z.string().trim().min(5).max(500).optional(),
});

export const createRoleAssignmentSchema = z.object({
  userId: uuidSchema,
  role: z.enum(STAFF_ROLES),
  dioceseId: uuidSchema.nullable().default(null),
  foraneId: uuidSchema.nullable().default(null),
  churchId: uuidSchema.nullable().default(null),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  reason: z.string().trim().min(5).max(500).optional(),
});

export const revokeRoleAssignmentSchema = z.object({
  reason: z.string().trim().min(5).max(500),
  endsAt: z.string().datetime().optional(),
});
