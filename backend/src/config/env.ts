import { z } from 'zod';
import { parseImageKitConfig } from './imagekit.js';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  FRONTEND_ORIGIN: z.url({ protocol: /^https?$/ })
    .refine((value) => new URL(value).origin === value)
    .optional(),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  JWT_SECRET: z.string().min(32).optional(),
  STOCK_IMPORT_MAX_BYTES: z.coerce.number().int().positive().max(4_000_000).default(3_500_000),
}).superRefine((value, context) => {
  if (value.NODE_ENV !== 'production' && process.env.VERCEL !== '1') return;
  for (const key of ['DATABASE_URL', 'JWT_SECRET', 'FRONTEND_ORIGIN'] as const) {
    if (!value[key]) context.addIssue({ code: 'custom', path: [key], message: 'Required in production' });
  }
  if (value.FRONTEND_ORIGIN && !value.FRONTEND_ORIGIN.startsWith('https://')) {
    context.addIssue({ code: 'custom', path: ['FRONTEND_ORIGIN'], message: 'HTTPS required in production' });
  }
});

const result = envSchema.safeParse(process.env);

if (!result.success) {
  const keys = result.error.issues.map((issue) => issue.path.join('.'));
  throw new Error(`Invalid environment variables: ${keys.join(', ')}`);
}

export const env = { ...result.data, imageKit: parseImageKitConfig(process.env) };
