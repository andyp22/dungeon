import { describeIssues } from '@dungeon/shared';
import { z } from 'zod';

type Source = Record<string, string | undefined>;

/** The bridge hands out game secrets, so it never listens beyond this machine. Not configurable. */
const BRIDGE_HOST = '127.0.0.1';

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgres:// connection URL' });

const databaseSchema = z.object({ DATABASE_URL: postgresUrl });

const testDatabaseSchema = databaseSchema.extend({ TEST_DATABASE_URL: postgresUrl });

const configSchema = databaseSchema
  .extend({
    GM_PROVIDER: z.enum(['agent-sdk', 'anthropic-api', 'fake']).default('agent-sdk'),
    ANTHROPIC_API_KEY: z.string().optional(),
    GM_MODEL: z.string().default('claude-opus-5-6'),
    FOUNDRY_URL: z.url({ protocol: /^https?$/, error: 'must be an http:// or https:// URL' }).default('http://127.0.0.1:30000'),
    FOUNDRY_DM_USER: z.string().default('Dungeon Master'),
    FOUNDRY_DM_PASSWORD: z.string().default(''),
    BRIDGE_TOKEN: z.string({ error: 'must be set; the README says how to make one' }).min(32, 'must have at least 32 characters'),
    BRIDGE_PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  })
  .refine((env) => env.GM_PROVIDER !== 'anthropic-api' || env.ANTHROPIC_API_KEY, {
    path: ['ANTHROPIC_API_KEY'],
    error: 'must be set when GM_PROVIDER is anthropic-api',
  });

/** An empty value, as in .env.example, means not set. The error names the variables, not their values. */
function parse<Output>(schema: z.ZodType<Output>, source: Source): Output {
  const set = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const parsed = schema.safeParse(set);
  if (!parsed.success) throw new Error(`Invalid environment. ${describeIssues(parsed.error)}`);
  return parsed.data;
}

/** Everything the service needs, checked at start. Pass `process.env`. */
export function loadConfig(source: Source) {
  const env = parse(configSchema, source);
  return {
    databaseUrl: env.DATABASE_URL,
    gm: { provider: env.GM_PROVIDER, model: env.GM_MODEL, apiKey: env.ANTHROPIC_API_KEY },
    foundry: { url: env.FOUNDRY_URL, user: env.FOUNDRY_DM_USER, password: env.FOUNDRY_DM_PASSWORD },
    bridge: { host: BRIDGE_HOST, port: env.BRIDGE_PORT, token: env.BRIDGE_TOKEN },
  };
}

export type Config = ReturnType<typeof loadConfig>;

/** Only the database, for tools that need nothing else. */
export const loadDatabaseUrl = (source: Source) => parse(databaseSchema, source).DATABASE_URL;

/** The driver decodes the path, and lets a `dbname` or `database` parameter override it. */
function databaseName(url: string): string | undefined {
  const { pathname, searchParams } = new URL(url);
  if (searchParams.has('dbname') || searchParams.has('database')) return undefined;
  return decodeURIComponent(pathname.slice(1));
}

/** The database integration tests wipe. Refuses anything that could be play data. */
export function loadTestDatabaseUrl(source: Source): string {
  const env = parse(testDatabaseSchema, source);
  const name = databaseName(env.TEST_DATABASE_URL);
  if (!name?.endsWith('_test') || name === databaseName(env.DATABASE_URL)) {
    throw new Error('TEST_DATABASE_URL must name, in its path, a database ending in _test that is not the one in DATABASE_URL.');
  }
  return env.TEST_DATABASE_URL;
}
