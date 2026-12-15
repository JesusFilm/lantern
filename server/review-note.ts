import { z } from 'zod';

// PostgreSQL text cannot contain NUL. Reject lone surrogates before the driver
// can silently replace them and change the submitted question.
export const reviewNote = z
  .string()
  .min(1)
  .max(4000)
  .regex(/\S/)
  .refine(text => !/[\0\uD800-\uDFFF]/u.test(text));
