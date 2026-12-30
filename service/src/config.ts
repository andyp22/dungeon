import { LIMITS, describeIssues } from '@dungeon/shared';
import { z } from 'zod';

type Source = Record<string, string | undefined>;

/** The bridge hands out game secrets, so it never listens beyond this machine. Not configurable. */
const BRIDGE_HOST = '127.0.0.1';

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgres:// connection URL' });

const databaseSchema = z.object({ DATABASE_URL: postgresUrl });

const testDatabaseSchema = databaseSchema.extend({ TEST_DATABASE_URL: postgresUrl });

/** Who the model is. */
const gmFields = {
  GM_PROVIDER: z.enum(['agent-sdk', 'anthropic-api', 'fake']).default('agent-sdk'),
  ANTHROPIC_API_KEY: z.string().optional(),
  GM_MODEL: z.string().default('claude-opus-5-6'),
};
const hasKey = (env: { GM_PROVIDER: string; ANTHROPIC_API_KEY?: string | undefined }) => env.GM_PROVIDER !== 'anthropic-api' || !!env.ANTHROPIC_API_KEY;
const KEY_MISSING = { path: ['ANTHROPIC_API_KEY'], error: 'must be set when GM_PROVIDER is anthropic-api' };

const configSchema = databaseSchema
  .extend({
    ...gmFields,
    PLAN_MODEL: z.string().default('claude-opus-5-6'),
    FOUNDRY_URL: z.url({ protocol: /^https?$/, error: 'must be an http:// or https:// URL' }).default('http://127.0.0.1:30000'),
    FOUNDRY_DM_USER: z.string().default('Dungeon Master'),
    // Without one, any player could pick the DM on the join page and read everything.
    FOUNDRY_DM_PASSWORD: z.string({ error: 'must be set; give the DM user a password in Foundry first' }),
    BRIDGE_TOKEN: z.string({ error: 'must be set; the README says how to make one' }).min(32, 'must have at least 32 characters').max(LIMITS.token, `must have at most ${LIMITS.token} characters`),
    // Needed only to show a map of the library, whose picture is copied there.
    FOUNDRY_DATA_PATH: z.string().optional(),
    BRIDGE_PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  })
  .refine(hasKey, KEY_MISSING);

const lookSchema = databaseSchema.extend(gmFields).refine(hasKey, KEY_MISSING);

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
    gm: { provider: env.GM_PROVIDER, model: env.GM_MODEL, planModel: env.PLAN_MODEL, apiKey: env.ANTHROPIC_API_KEY },
    foundry: { url: env.FOUNDRY_URL, user: env.FOUNDRY_DM_USER, password: env.FOUNDRY_DM_PASSWORD },
    maps: { foundryData: env.FOUNDRY_DATA_PATH },
    bridge: { host: BRIDGE_HOST, port: env.BRIDGE_PORT, token: env.BRIDGE_TOKEN },
  };
}

export type Config = ReturnType<typeof loadConfig>;

/** Only the database, for tools that need nothing else. */
export const loadDatabaseUrl = (source: Source) => parse(databaseSchema, source).DATABASE_URL;

/** For the command that has a model look at the maps of an adventure: the database and the model that plays. */
export function loadLookConfig(source: Source) {
  const env = parse(lookSchema, source);
  return { databaseUrl: env.DATABASE_URL, gm: { provider: env.GM_PROVIDER, model: env.GM_MODEL, apiKey: env.ANTHROPIC_API_KEY } };
}

/** Host names, separated by commas. */
const hostList = z
  .string()
  .transform((list) => list.split(',').map((host) => host.trim().toLowerCase()).filter(Boolean))
  .pipe(z.array(z.string().regex(/^([a-z0-9-]+\.)+[a-z]{2,}$/, 'must be host names such as files.example.net, separated by commas')));

const paintSchema = databaseSchema.extend({ OPENART_HOSTS: hostList.optional() });

/** For the command that keeps the painted maps: the database, and where else than from OpenArt a picture may come. */
export function loadPaintConfig(source: Source) {
  const env = parse(paintSchema, source);
  return { databaseUrl: env.DATABASE_URL, hosts: env.OPENART_HOSTS ?? [] };
}

/**
 * The database a URL names. The driver would guess a name missing from the path, and lets a
 * `dbname` or `database` parameter override it, so those are refused.
 */
function databaseName(variable: string, url: string): string {
  const { pathname, searchParams } = new URL(url);
  const overridden = searchParams.has('dbname') || searchParams.has('database');
  try {
    const name = decodeURIComponent(pathname.slice(1));
    if (name && !overridden) return name;
  } catch {
    // Not decodable: refused below.
  }
  throw new Error(`${variable} must name its database in the URL path, and not in a dbname or database parameter.`);
}

/** The database integration tests wipe. Refuses anything that could be play data. */
export function loadTestDatabaseUrl(source: Source): string {
  const env = parse(testDatabaseSchema, source);
  const play = databaseName('DATABASE_URL', env.DATABASE_URL);
  const test = databaseName('TEST_DATABASE_URL', env.TEST_DATABASE_URL);
  if (!test.endsWith('_test') || test === play) {
    throw new Error('TEST_DATABASE_URL must name a database that ends in _test and is not the one in DATABASE_URL.');
  }
  return env.TEST_DATABASE_URL;
}
