import { readFileSync } from 'node:fs';
import { parseEnv as parseDotEnv } from 'node:util';
import { LIMITS } from '@dungeon/shared';
import { describe, expect, it } from 'vitest';
import { loadConfig, loadDatabaseUrl, loadLookConfig, loadPaintConfig, loadTestDatabaseUrl } from './config';

const TOKEN = '0123456789abcdef0123456789abcdef';
const example = parseDotEnv(readFileSync(new URL('../../.env.example', import.meta.url), 'utf8'));
const env: Record<string, string | undefined> = { ...example, BRIDGE_TOKEN: TOKEN, FOUNDRY_DM_PASSWORD: 'dm-secret' };

describe('loadConfig', () => {
  it('reads .env.example once the token and the DM password are filled in', () => {
    expect(loadConfig(env)).toEqual({
      databaseUrl: 'postgres://dungeon:dungeon@127.0.0.1:5434/dungeon',
      gm: { provider: 'agent-sdk', model: 'claude-opus-5-6', planModel: 'claude-opus-5-6', apiKey: undefined },
      foundry: { url: 'http://127.0.0.1:30000', user: 'Dungeon Master', password: 'dm-secret' },
      maps: { foundryData: undefined },
      bridge: { host: '127.0.0.1', port: 3100, token: TOKEN },
    });
  });

  it('listens on the loopback interface whatever the environment says', () => {
    expect(loadConfig({ ...env, BRIDGE_HOST: '0.0.0.0', HOST: '0.0.0.0' }).bridge.host).toBe('127.0.0.1');
  });

  it('needs only the database, the token and the DM password; the rest has defaults', () => {
    const config = loadConfig({ DATABASE_URL: env.DATABASE_URL, BRIDGE_TOKEN: TOKEN, FOUNDRY_DM_PASSWORD: 'dm-secret' });
    expect(config).toEqual(loadConfig(env));
  });

  it.each([
    ['BRIDGE_TOKEN', ''],
    ['BRIDGE_TOKEN', 'too-short'],
    ['BRIDGE_PORT', 'abc'],
    ['BRIDGE_PORT', '0'],
    ['BRIDGE_PORT', '70000'],
    ['DATABASE_URL', ''],
    ['DATABASE_URL', 'http://127.0.0.1/dungeon'],
    ['FOUNDRY_URL', 'file:///etc/passwd'],
    ['FOUNDRY_DM_PASSWORD', ''],
    ['GM_PROVIDER', 'gpt'],
  ])('refuses %s=%j and names it', (name, value) => {
    expect(() => loadConfig({ ...env, [name]: value })).toThrow(new RegExp(name));
  });

  it.each([
    [31, false],
    [32, true],
    [LIMITS.token, true],
    [LIMITS.token + 1, false],
  ])('with a token of %i characters, accepts it: %s', (length, accepted) => {
    const load = () => loadConfig({ ...env, BRIDGE_TOKEN: 'x'.repeat(length) });
    if (accepted) expect(load().bridge.token).toHaveLength(length);
    else expect(load).toThrow(/BRIDGE_TOKEN/);
  });

  it('takes the model that plans campaigns from PLAN_MODEL', () => {
    expect(loadConfig({ ...env, GM_MODEL: 'a', PLAN_MODEL: 'b' }).gm).toMatchObject({ model: 'a', planModel: 'b' });
  });

  it('takes the Foundry data folder, which it needs only to show a map of the library', () => {
    expect(loadConfig(env).maps).toEqual({ foundryData: undefined });
    expect(loadConfig({ ...env, FOUNDRY_DATA_PATH: 'E:/Foundry/UserData' }).maps).toEqual({ foundryData: 'E:/Foundry/UserData' });
  });

  it('needs an API key for the Messages API only', () => {
    const api = { ...env, GM_PROVIDER: 'anthropic-api' };
    expect(() => loadConfig(api)).toThrow(/ANTHROPIC_API_KEY/);
    expect(loadConfig({ ...api, ANTHROPIC_API_KEY: 'k' }).gm.apiKey).toBe('k');
  });

  it('never repeats a value in the error', () => {
    const bad = { ...env, BRIDGE_TOKEN: 'short-secret', DATABASE_URL: 'http://dungeon:db-secret@127.0.0.1/x' };
    let message = '';
    try {
      loadConfig(bad);
    } catch (error) {
      message = String(error);
    }
    expect(message).toMatch(/BRIDGE_TOKEN.*DATABASE_URL|DATABASE_URL.*BRIDGE_TOKEN/);
    expect(message).not.toContain('secret');
  });
});

describe('loadLookConfig', () => {
  it('needs only the database and the model that plays', () => {
    expect(loadLookConfig({ DATABASE_URL: env.DATABASE_URL, GM_MODEL: 'a', PLAN_MODEL: 'b' })).toEqual({ databaseUrl: env.DATABASE_URL, gm: { provider: 'agent-sdk', model: 'a', apiKey: undefined } });
    expect(() => loadLookConfig({ DATABASE_URL: env.DATABASE_URL, GM_PROVIDER: 'anthropic-api' })).toThrow(/ANTHROPIC_API_KEY/);
  });
});

describe('loadDatabaseUrl', () => {
  it('needs nothing else, so migrations run before the rest is set up', () => {
    expect(loadDatabaseUrl({ DATABASE_URL: env.DATABASE_URL })).toBe(env.DATABASE_URL);
  });
});

describe('loadTestDatabaseUrl', () => {
  it('returns the test database', () => {
    expect(loadTestDatabaseUrl(env)).toBe('postgres://dungeon:dungeon@127.0.0.1:5434/dungeon_test');
  });

  it('refuses when it is not set', () => {
    expect(() => loadTestDatabaseUrl({ ...env, TEST_DATABASE_URL: '' })).toThrow(/TEST_DATABASE_URL/);
  });

  // Tests wipe this database.
  it.each([
    ['the play database', 'postgres://dungeon:dungeon@127.0.0.1:5434/dungeon'],
    ['the play database by another host name', 'postgres://dungeon:dungeon@localhost:5434/dungeon'],
    ['the play database percent-encoded', 'postgres://dungeon:dungeon@127.0.0.1:5434/%64ungeon'],
    ['a name not in the path, which the driver would guess', 'postgres://dungeon:dungeon@127.0.0.1:5434'],
    ['a name overridden by a parameter', 'postgres://dungeon:dungeon@127.0.0.1:5434/dungeon_test?database=dungeon'],
    ['a name overridden by dbname', 'postgres://dungeon:dungeon@127.0.0.1:5434/dungeon_test?dbname=dungeon'],
    ['a name that cannot be decoded', 'postgres://dungeon:dungeon@127.0.0.1:5434/%zz_test'],
    ['a database not marked as a test one', 'postgres://dungeon:dungeon@127.0.0.1:5434/other'],
  ])('refuses %s', (_case, url) => {
    expect(() => loadTestDatabaseUrl({ ...env, TEST_DATABASE_URL: url })).toThrow(/TEST_DATABASE_URL/);
  });

  it('refuses when both URLs name the test database', () => {
    expect(() => loadTestDatabaseUrl({ ...env, DATABASE_URL: env.TEST_DATABASE_URL })).toThrow(/TEST_DATABASE_URL/);
  });

  // Without the play database's name there is no telling whether the test one is the same.
  it.each([
    ['is not in the path', 'postgres://dungeon:dungeon@127.0.0.1:5434'],
    ['is empty', 'postgres://dungeon:dungeon@127.0.0.1:5434/'],
    ['comes from dbname', 'postgres://dungeon:dungeon@127.0.0.1:5434/dungeon?dbname=dungeon_test'],
    ['comes from database', 'postgres://dungeon:dungeon@127.0.0.1:5434/dungeon?database=dungeon_test'],
    ['cannot be decoded', 'postgres://dungeon:dungeon@127.0.0.1:5434/%zz'],
  ])('refuses when the name in DATABASE_URL %s', (_case, url) => {
    expect(() => loadTestDatabaseUrl({ ...env, DATABASE_URL: url })).toThrow(/^DATABASE_URL must name/);
  });
});

describe('what painting needs', () => {
  const DATABASE_URL = 'postgres://u:p@127.0.0.1:5434/dungeon';

  it('is the database, and no more hosts than OpenArt unless some are named', () => {
    expect(loadPaintConfig({ DATABASE_URL })).toEqual({ databaseUrl: DATABASE_URL, hosts: [] });
    expect(loadPaintConfig({ DATABASE_URL, OPENART_HOSTS: ' files.example.net, Cdn.example.org ' }).hosts).toEqual(['files.example.net', 'cdn.example.org']);
  });

  it.each(['https://example.net', 'net', 'a.example.net/path', '*.example.net'])('takes no %s as a host', (host) => {
    expect(() => loadPaintConfig({ DATABASE_URL, OPENART_HOSTS: host })).toThrow(/OPENART_HOSTS/);
  });
});
