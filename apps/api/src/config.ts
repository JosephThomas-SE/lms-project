import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  API_HOST: z.string().default('0.0.0.0'),
  API_PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgres://lms_app:lms_app_dev_password@127.0.0.1:5432/sslms'),
  MIGRATOR_DATABASE_URL: z
    .string()
    .min(1)
    .default('postgres://lms_migrator:lms_dev_password@127.0.0.1:5432/sslms'),
  SESSION_COOKIE_NAME: z.string().min(1).default('lms_session'),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(168),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  MAX_FAILED_LOGINS: z.coerce.number().int().positive().default(5),
  LOCKOUT_MINUTES: z.coerce.number().int().positive().default(15),
  SEED_ADMIN_EMAIL: z.string().email().default('admin@sslms.local'),
  SEED_ADMIN_PASSWORD: z.string().min(8).default('ChangeMe!Admin123'),
  SEED_DEMO_PASSWORD: z.string().min(8).default('ChangeMe!Demo123'),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration: ${parsed.error.message}`);
  }
  return parsed.data;
}
