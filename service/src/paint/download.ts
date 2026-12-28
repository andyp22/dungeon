/**
 * Fetching a painted picture. The address and what it serves are not trusted. A refusal never quotes
 * the address: it can say what the picture shows, and the user is a player.
 */
import { FILE_LIMITS } from '../maps/files';
import { type Picture, pictureOf, withoutMetadata } from '../maps/picture';

/** A painting is not started, saved or listed. The message is safe to show. */
export class PaintRefused extends Error {}

/** Where OpenArt's pictures are taken from, with their subdomains. The user can allow more. */
const HOSTS = ['openart.ai'];
const MAX_REDIRECTS = 3;
/** A preview has a shorter side than any picture that was asked for in full. */
const LEAST_SIDE = 700;
const MOST_BYTES = FILE_LIMITS.picture;
const TIMEOUT_MS = 120_000;

export interface Download {
  /** Hosts besides OpenArt's own. */
  hosts?: readonly string[] | undefined;
  fetch?: typeof fetch | undefined;
}

export type Downloaded = Picture & { image: Buffer };

function checked(address: string, hosts: readonly string[]): URL {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new PaintRefused('That is not an address. Give the full https address of the picture.');
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) {
    throw new PaintRefused('Only plain https addresses are downloaded.');
  }
  if (![...HOSTS, ...hosts].some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))) {
    throw new PaintRefused(
      `Pictures are not taken from ${url.hostname}. If that is where OpenArt keeps them, add it to OPENART_HOSTS in .env and save again: nothing has to be generated again.`,
    );
  }
  return url;
}

async function bodyOf(response: Response): Promise<Buffer> {
  const tooLarge = () => new PaintRefused('The picture is too large.');
  if (Number(response.headers.get('content-length') ?? 0) > MOST_BYTES) throw tooLarge();
  const parts: Uint8Array[] = [];
  let size = 0;
  // Counted as it comes: the length that a server says need not be true.
  for await (const part of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > MOST_BYTES) throw tooLarge();
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function fetched(address: string, { hosts = [], fetch: fetching = fetch }: Download): Promise<Buffer> {
  let url = checked(address, hosts);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const response = await fetching(url, { redirect: 'manual', signal });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      url = checked(new URL(location, url).href, hosts);
      continue;
    }
    if (!response.ok) throw new PaintRefused(`The download failed (HTTP ${response.status}).`);
    return bodyOf(response);
  }
  throw new PaintRefused('The download failed: too many redirects.');
}

/** The picture at an address, without what was written into it. Throws `PaintRefused`. */
export async function downloadPicture(address: string, options: Download = {}): Promise<Downloaded> {
  const bytes = await fetched(address, options).catch((error: unknown) => {
    // Not given as the cause: its message can quote the address.
    throw error instanceof PaintRefused ? error : new PaintRefused('The download failed.');
  });
  const picture = pictureOf(bytes);
  if (!picture) throw new PaintRefused('What is there is not a PNG, JPEG or WebP picture.');
  if (Math.min(picture.width, picture.height) < LEAST_SIDE) {
    throw new PaintRefused(`That picture is too small (${picture.width} x ${picture.height}): give the address of the full picture, not of a preview.`);
  }
  const image = withoutMetadata(bytes);
  if (!image) throw new PaintRefused('That picture is damaged.');
  return { ...picture, image };
}
