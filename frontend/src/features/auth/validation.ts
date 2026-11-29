import { z } from 'zod';

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'Enter your username.').max(100, 'Use 100 characters or fewer.'),
  password: z.string().min(1, 'Enter your password.')
    .refine((value) => new TextEncoder().encode(value).length <= 72, 'Use a password within the 72-byte limit.'),
});

export type LoginCredentials = z.infer<typeof loginSchema>;
