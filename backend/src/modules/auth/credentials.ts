import { z } from 'zod';

export const usernameSchema = z.string().trim().min(1).max(100);
export const passwordSchema = z.string().min(1)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72);
export const loginSchema = z.strictObject({ username: usernameSchema, password: passwordSchema });

