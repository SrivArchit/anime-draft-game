import { z } from 'zod';

// What GET /api/health returns.
export const healthSchema = z.strictObject({
  status: z.enum(['ok', 'degraded']),
  database: z.enum(['connected', 'disconnected']),
  characters: z.number().int(),
});

export type Health = z.infer<typeof healthSchema>;
