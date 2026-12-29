import { z } from 'zod';
import { REQUEST_STATUSES } from './state-machine.js';

export const createRequestSchema = z.object({
  requesterChurchId: z.string().uuid().optional(),
  requestedTitleId: z.string().uuid(),
  reason: z.string().trim().max(500).optional(),
});

export const transitionRequestSchema = z.object({
  toStatus: z.enum(REQUEST_STATUSES),
  copyId: z.string().uuid().optional(),
  reason: z.string().trim().max(500).optional(),
});
