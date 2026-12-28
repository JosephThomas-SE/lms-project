import { z } from 'zod';

export const COPY_CONDITIONS = ['good', 'worn', 'damaged', 'lost'] as const;
export type CopyCondition = (typeof COPY_CONDITIONS)[number];

export const COPY_STATUSES = [
  'available',
  'lent_local',
  'reserved',
  'lent_inter_church',
  'lost',
  'damaged',
  'archived',
] as const;
export type CopyStatus = (typeof COPY_STATUSES)[number];

export const DEFAULT_CATEGORIES = [
  'സുവിശേഷ ഗ്രന്ഥങ്ങൾ',
  'വി. കുർബാന ഒരു പഠനം',
  'ആധ്യാത്മിക ഗ്രന്ഥങ്ങൾ',
  'കഥകൾ, നാടകങ്ങൾ, ഫലിതങ്ങൾ',
  'മനഃശാസ്ത്ര ഗ്രന്ഥങ്ങൾ',
  'റഫറൻസ് ഗ്രന്ഥങ്ങൾ',
  'പലവക',
] as const;

export const DEFAULT_AGE_GROUPS = [
  'All Ages',
  'Lower Primary',
  'Upper Primary',
  'High School',
  'Higher Secondary',
  'Youth / Teachers',
] as const;

export const createTitleSchema = z.object({
  churchId: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(300),
  author: z.string().trim().max(250).default(''),
  language: z.string().trim().min(2).max(16).default('ml'),
  category: z.string().trim().min(1).max(120).default('പലവക'),
  ageGroup: z.string().trim().min(1).max(60).default('All Ages'),
  isbn: z.string().trim().max(32).nullable().optional(),
  publisher: z.string().trim().max(200).nullable().optional(),
  coverUrl: z.string().trim().url().max(500).nullable().optional(),
  initialCopies: z
    .array(
      z.object({
        accessionCode: z.string().trim().min(1).max(64),
        condition: z.enum(COPY_CONDITIONS).default('good'),
        replacementPriceInr: z.number().nonnegative().max(100000).nullable().optional(),
      }),
    )
    .optional(),
});

export const updateTitleSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  author: z.string().trim().max(250).optional(),
  language: z.string().trim().min(2).max(16).optional(),
  category: z.string().trim().min(1).max(120).optional(),
  ageGroup: z.string().trim().min(1).max(60).optional(),
  isbn: z.string().trim().max(32).nullable().optional(),
  publisher: z.string().trim().max(200).nullable().optional(),
  coverUrl: z.string().trim().url().max(500).nullable().optional(),
});

export const createCopySchema = z.object({
  titleId: z.string().uuid(),
  accessionCode: z.string().trim().min(1).max(64),
  condition: z.enum(COPY_CONDITIONS).default('good'),
  replacementPriceInr: z.number().nonnegative().max(100000).nullable().optional(),
});

export const updateCopySchema = z.object({
  accessionCode: z.string().trim().min(1).max(64).optional(),
  condition: z.enum(COPY_CONDITIONS).optional(),
  status: z.enum(COPY_STATUSES).optional(),
  replacementPriceInr: z.number().nonnegative().max(100000).nullable().optional(),
});

export const catalogSearchQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  scope: z.enum(['own', 'forane', 'diocese']).default('own'),
  language: z.string().trim().max(16).optional(),
  category: z.string().trim().max(120).optional(),
  ageGroup: z.string().trim().max(60).optional(),
  availableOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});

/**
 * Neutralizes spreadsheet formula injection (CSV/XLSX export safety).
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}
