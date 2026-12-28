import { describe, expect, it, vi } from 'vitest';
import { jpeg, png, pngChunk } from '../maps/fixtures';
import { PaintRefused, downloadPicture } from './download';

const URL_ = 'https://cdn.openart.ai/a/SECRET-ford.png?sig=1';
const PICTURE = png(1_536, 1_024);
const answer = (body: Buffer | string, init: ResponseInit = {}) => new Response(new Uint8Array(Buffer.from(body as Buffer)), init);
const serving = (...responses: Response[]) => vi.fn<typeof fetch>(() => Promise.resolve(responses.shift() ?? answer('gone', { status: 404 })));
const get = (fetching: typeof fetch, url = URL_, hosts: string[] = []) => downloadPicture(url, { hosts, fetch: fetching });
/** Why it was refused. A refusal never quotes the address, which can say what the picture shows. */
async function refusal(work: Promise<unknown>): Promise<string> {
  const error = await work.then(() => undefined, (e: unknown) => e);
  expect(error).toBeInstanceOf(PaintRefused);
  const { message } = error as Error;
  expect(message).not.toMatch(/SECRET|sig=/);
  return message;
}

describe('downloading a painted map', () => {
  it('gives the picture without what was written into it, and its size', async () => {
    const written = png(1_536, 1_024, [pngChunk('tEXt', 'prompt\0SECRET ford')]);
    const got = await get(serving(answer(written)));
    expect(got).toMatchObject({ kind: 'png', width: 1_536, height: 1_024 });
    expect(got.image.toString('latin1')).not.toContain('SECRET');
    expect((await get(serving(answer(jpeg(1_536, 1_024))))).kind).toBe('jpg');
  });

  it.each([
    'http://cdn.openart.ai/SECRET.png',
    'file:///etc/SECRET',
    'https://example.com/SECRET.png',
    'https://openart.ai.example.com/SECRET.png',
    'https://notopenart.ai/SECRET.png',
    'https://user:SECRET@cdn.openart.ai/a.png',
    'https://cdn.openart.ai:8443/SECRET.png',
    'SECRET',
  ])('asks nothing of %s', async (url) => {
    const fetching = serving(answer(PICTURE));
    await refusal(get(fetching, url));
    expect(fetching).not.toHaveBeenCalled();
  });

  it('names the host that it will not ask, and takes one that the user allows', async () => {
    const url = 'https://files.example.net/SECRET.png';
    expect(await refusal(get(serving(answer(PICTURE)), url))).toMatch(/files\.example\.net.*OPENART_HOSTS/);
    expect((await get(serving(answer(PICTURE)), url, ['example.net'])).kind).toBe('png');
  });

  it('follows a redirect only to where it would have asked anyway', async () => {
    const to = (location: string) => answer('', { status: 302, headers: { location } });
    const good = serving(to('https://openart.ai/b.png'), answer(PICTURE));
    expect((await get(good)).kind).toBe('png');
    expect(good.mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual' });
    const bad = serving(to('https://example.com/SECRET.png'), answer(PICTURE));
    await refusal(get(bad));
    expect(bad).toHaveBeenCalledTimes(1);
    await refusal(get(serving(...Array.from({ length: 9 }, () => to(URL_)))));
  });

  it('refuses what is too large, whether or not it says so', async () => {
    const huge = { 'content-length': String(60 * 1024 * 1024) };
    expect(await refusal(get(serving(answer(PICTURE, { headers: huge }))))).toMatch(/too large/);
    const endless = new ReadableStream<Uint8Array>({ pull: (to) => to.enqueue(new Uint8Array(1024 * 1024)) });
    expect(await refusal(get(serving(new Response(endless))))).toMatch(/too large/);
  });

  it.each([
    ['a failed request', answer('SECRET', { status: 403 }), /403/],
    ['a page', answer('<html>SECRET</html>'), /not a PNG, JPEG or WebP/],
    ['a broken picture', answer(PICTURE.subarray(0, 40)), /damaged/],
    ['a preview', answer(png(384, 256)), /too small/],
  ])('refuses %s', async (_case, response, why) => {
    expect(await refusal(get(serving(response)))).toMatch(why);
  });

  it('says only that it failed when the request cannot be made', async () => {
    const failing = vi.fn<typeof fetch>(() => Promise.reject(new Error(`connect SECRET ${URL_}`)));
    expect(await refusal(get(failing))).toMatch(/failed/);
  });
});
