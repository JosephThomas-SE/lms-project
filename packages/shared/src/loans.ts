import { z } from 'zod';
import { COPY_CONDITIONS } from './catalog.js';

export const PARENTAL_CONSENT_STATUSES = [
  'pending',
  'verified',
  'withdrawn',
  'not_required',
] as const;
export type ParentalConsentStatus = (typeof PARENTAL_CONSENT_STATUSES)[number];

export const LOAN_STATUSES = ['active', 'overdue', 'returned', 'lost', 'damaged'] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

export const createMemberSchema = z.object({
  churchId: z.string().uuid().optional(),
  fullName: z.string().trim().min(1).max(160),
  classLabel: z.string().trim().min(1).max(60),
  parentalConsentStatus: z.enum(PARENTAL_CONSENT_STATUSES).default('pending'),
  consentReference: z.string().trim().max(120).nullable().optional(),
});

export const updateMemberSchema = z.object({
  fullName: z.string().trim().min(1).max(160).optional(),
  classLabel: z.string().trim().min(1).max(60).optional(),
  archived: z.boolean().optional(),
});

export const recordConsentSchema = z.object({
  status: z.enum(PARENTAL_CONSENT_STATUSES),
  consentReference: z.string().trim().max(120).nullable().optional(),
});

export const createLoanSchema = z.object({
  copyId: z.string().uuid(),
  memberId: z.string().uuid(),
  dueAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const returnLoanSchema = z.object({
  condition: z.enum(COPY_CONDITIONS).default('good'),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const updateLoanStatusSchema = z.object({
  status: z.enum(['lost', 'damaged']),
  reason: z.string().trim().min(5).max(500),
});
