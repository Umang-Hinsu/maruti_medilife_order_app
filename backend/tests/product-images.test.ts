import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { parseImageKitConfig } from '../src/config/imagekit.js';
import { managedImagePath } from '../src/modules/product-images/image-reference.js';
import { validateCompressedWebp, type ValidatedWebp } from '../src/modules/product-images/image-validation.js';
import { createImageKitProvider, createProductImageStorage } from '../src/modules/product-images/imagekit.service.js';

const urlEndpoint = 'https://ik.imagekit.io/fixture';
const input = { IMAGEKIT_PRIVATE_KEY: 'private_mock_fixture', IMAGEKIT_URL_ENDPOINT: urlEndpoint };
const config = parseImageKitConfig(input)!;
const productId = randomUUID();
const imageId = randomUUID();
const fileId = 'abcdef0123456789abcdef01';
const path = managedImagePath('test', productId, imageId);
const imageUrl = urlEndpoint + path;
const reference = { productId, imageFileId: fileId, imageUrl };
const webp = (width: number, height: number) => sharp({
  create: { width, height, channels: 3, background: '#557799' },
}).webp().toBuffer();
let image: ValidatedWebp;

beforeAll(async () => { image = await validateCompressedWebp(await webp(24, 12), 'image/webp'); });

describe('optional ImageKit configuration', () => {
  it('validates credentials syntax, HTTPS endpoint and timeout without requiring a public key', () => {
    expect(config).toMatchObject({ urlEndpoint, timeoutMs: 8000 });
    expect(parseImageKitConfig({ ...input, IMAGEKIT_PUBLIC_KEY: 'public_fixture', IMAGEKIT_TIMEOUT_MS: '1000' })?.timeoutMs).toBe(1000);
    expect(parseImageKitConfig({ ...input, IMAGEKIT_PUBLIC_KEY: '' })).toBeDefined();
    for (const invalid of [
      {}, { IMAGEKIT_PRIVATE_KEY: input.IMAGEKIT_PRIVATE_KEY },
      { ...input, IMAGEKIT_PRIVATE_KEY: 'bad' }, { ...input, IMAGEKIT_TIMEOUT_MS: '30' },
      { ...input, IMAGEKIT_URL_ENDPOINT: 'not a URL' },
      { ...input, IMAGEKIT_URL_ENDPOINT: 'https://ik.imagekit.io' },
      { ...input, IMAGEKIT_URL_ENDPOINT: 'http://images.example.com' },
      { ...input, IMAGEKIT_URL_ENDPOINT: 'https://user:pass@images.example.com' },
      { ...input, IMAGEKIT_URL_ENDPOINT: 'https://images.example.com/?tr=x' },
      { ...input, IMAGEKIT_URL_ENDPOINT: 'https://images.example.com/path/%2e%2e' },
    ]) expect(parseImageKitConfig(invalid)).toBeUndefined();
  });

  it('keeps unrelated application startup working and rejects unconfigured storage operations safely', async () => {
    await request(createApp()).get('/api/v1/health').expect(200);
    const storage = createProductImageStorage();
    await expect(storage.upload(productId, imageId, image)).rejects.toMatchObject({ status: 503, code: 'IMAGE_STORAGE_NOT_CONFIGURED' });
    await expect(storage.delete(reference)).rejects.toMatchObject({ status: 503, code: 'IMAGE_STORAGE_NOT_CONFIGURED' });
  });
});

describe('compressed WebP validation', () => {
  it('uses the actual decoded bytes and preserves dimensions', async () => {
    const bytes = await webp(24, 12);
    const result = await validateCompressedWebp(bytes);
    expect(result).toMatchObject({ width: 24, height: 12 });
    expect(result.bytes).toEqual(bytes);
    expect(result.bytes).not.toBe(bytes);
  });

  it('rejects oversize files, malformed payloads, unsupported formats and wrong MIME claims', async () => {
    await expect(validateCompressedWebp(Buffer.alloc(300001), 'image/webp')).rejects.toMatchObject({ code: 'IMAGE_TOO_LARGE' });
    await expect(validateCompressedWebp(Buffer.from('<svg/>'), 'image/webp')).rejects.toMatchObject({ code: 'UNSUPPORTED_IMAGE_FORMAT' });
    await expect(validateCompressedWebp(Buffer.from('MZ'), 'image/webp')).rejects.toMatchObject({ code: 'UNSUPPORTED_IMAGE_FORMAT' });
    await expect(validateCompressedWebp(Buffer.alloc(0), 'image/webp')).rejects.toMatchObject({ code: 'INVALID_IMAGE_CONTENT' });
    await expect(validateCompressedWebp(image.bytes, 'image/jpeg')).rejects.toMatchObject({ code: 'UNSUPPORTED_IMAGE_FORMAT' });
    const broken = Buffer.from(image.bytes);
    broken.fill(0, 20);
    await expect(validateCompressedWebp(broken, 'image/webp')).rejects.toMatchObject({ code: 'INVALID_IMAGE_CONTENT' });
    await expect(validateCompressedWebp(image.bytes.subarray(0, -1))).rejects.toMatchObject({ code: 'INVALID_IMAGE_CONTENT' });
    const unsupported = await sharp(image.bytes).png().toBuffer();
    await expect(validateCompressedWebp(unsupported, 'image/webp')).rejects.toMatchObject({ code: 'UNSUPPORTED_IMAGE_FORMAT' });
    const withExif = await sharp(image.bytes).withMetadata({ orientation: 1 }).webp().toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    await expect(validateCompressedWebp(withExif)).rejects.toMatchObject({ code: 'IMAGE_METADATA_UNSUPPORTED' });
  });

  it('rejects excessive single dimensions, decoded pixel counts and animated WebP', async () => {
    for (const [width, height] of [[1201, 1], [1, 1201], [2000, 2000]]) {
      await expect(validateCompressedWebp(await webp(width, height))).rejects.toMatchObject({ code: 'IMAGE_DIMENSIONS_EXCEEDED' });
    }
    const frameBytes = 4 * 4 * 3;
    const animated = await sharp(Buffer.concat([Buffer.alloc(frameBytes, 30), Buffer.alloc(frameBytes, 200)]), {
      raw: { width: 4, height: 8, channels: 3, pageHeight: 4 },
    }).webp({ delay: [100, 100] }).toBuffer();
    expect((await sharp(animated).metadata()).pages).toBe(2);
    await expect(validateCompressedWebp(animated)).rejects.toMatchObject({ code: 'ANIMATED_IMAGE_UNSUPPORTED' });
  });
});

describe('server-side storage', () => {
  const response = () => ({
    fileId, url: imageUrl + '?updatedAt=123', filePath: path, size: image.bytes.length,
    width: image.width, height: image.height, fileType: 'image',
  });
  function fakeProvider() {
    return {
      upload: vi.fn(async () => response()), get: vi.fn(async () => ({ fileId, filePath: path })),
      delete: vi.fn(async () => {}),
    };
  }

  it('uses the official SDK to send immutable multipart files and delete only the verified test asset', async () => {
    const requests: Request[] = [];
    const mockedFetch: typeof fetch = async (resource, init) => {
      if (resource === 'data:,') return new Response('');
      const call = new Request(resource, init);
      requests.push(call);
      if (call.method === 'POST') return Response.json(response());
      if (call.method === 'GET') return Response.json({ fileId, filePath: path });
      return new Response(null, { status: 204 });
    };
    const store = createProductImageStorage(config, { scope: 'test', provider: createImageKitProvider(config, mockedFetch) });
    expect(requests).toHaveLength(0);
    await expect(store.upload(productId, imageId, image)).resolves.toEqual({
      imageUrl, imageFileId: fileId, path, size: image.bytes.length, width: 24, height: 12,
    });
    const form = await requests[0].formData();
    expect(form.get('folder')).toBe('/maruti-medilife-test/products/' + productId);
    expect(form.get('fileName')).toBe(imageId + '.webp');
    expect(form.get('overwriteFile')).toBe('false');
    expect(form.get('useUniqueFileName')).toBe('false');
    expect(form.get('file')).toBeInstanceOf(File);
    expect(Buffer.from(await (form.get('file') as File).arrayBuffer())).toEqual(image.bytes);
    expect(requests[0].headers.has('authorization')).toBe(true);
    expect(managedImagePath('production', productId, imageId)).not.toBe(path);
    expect(managedImagePath('test', productId, randomUUID())).not.toBe(path);
    expect(store.deliveryUrls(productId, imageUrl, '9').thumbnailUrl).toBe(imageUrl + '?tr=w-120,h-120,c-at_max,f-webp&v=9');
    expect(store.deliveryUrls(productId, imageUrl, '9').fullSizeUrl).toBe(imageUrl + '?tr=w-1200,h-1200,c-at_max,f-webp&v=9');
    await expect(store.delete(reference)).resolves.toBe('deleted');
    expect(requests.map(({ method }) => method)).toEqual(['POST', 'GET', 'DELETE']);
    expect(new URL(requests[2].url).pathname).toBe('/v1/files/' + fileId);
  });

  it('validates upload responses and refuses unexpected URLs, paths, IDs or dimensions', async () => {
    const provider = fakeProvider();
    const store = createProductImageStorage(config, { scope: 'test', provider });
    for (const change of [
      { url: 'https://unknown.example/' }, { filePath: '/legacy/file.webp' },
      { fileId: 'bad' }, { width: 99 }, { size: 300001 },
    ]) {
      provider.upload.mockResolvedValueOnce({ ...response(), ...change });
      await expect(store.upload(productId, imageId, image)).rejects.toMatchObject({ code: 'IMAGE_UPLOAD_INVALID_RESPONSE' });
    }
    await expect(store.upload(productId, '../bad', image)).rejects.toMatchObject({ code: 'INVALID_MANAGED_IMAGE' });
    expect(provider.upload).toHaveBeenCalledTimes(5);
  });

  it('looks up only the exact managed path through the SDK', async () => {
    const mockedFetch: typeof fetch = async (resource, init) => {
      if (resource === 'data:,') return new Response('');
      const call = new Request(resource, init);
      const url = new URL(call.url);
      expect(call.method).toBe('GET');
      expect(url.pathname).toBe('/v1/files');
      expect(url.searchParams.get('path')).toBe('/maruti-medilife-test/products/' + productId + '/');
      expect(url.searchParams.get('searchQuery')).toBe(`name: "${imageId}.webp"`);
      return Response.json([{ fileId, filePath: '/unrelated/' + imageId + '.webp' }, { fileId, filePath: path }]);
    };
    const store = createProductImageStorage(config, { scope: 'test', provider: createImageKitProvider(config, mockedFetch) });
    await expect(store.lookup(productId, imageId, path)).resolves.toEqual(reference);
  });

  it('rejects mismatched, legacy and external assets before deletion, and treats an already missing file as success', async () => {
    const provider = fakeProvider();
    const store = createProductImageStorage(config, { scope: 'test', provider });
    for (const ref of [
      { ...reference, imageFileId: '../other-file' }, { ...reference, imageUrl: '/images/legacy.webp' },
      { ...reference, imageUrl: imageUrl.replace('ik.imagekit.io', 'unknown.example') },
      { ...reference, productId: randomUUID() },
    ]) await expect(store.delete(ref)).rejects.toMatchObject({ code: 'INVALID_MANAGED_IMAGE' });
    expect(provider.get).not.toHaveBeenCalled();
    provider.get.mockResolvedValueOnce({ fileId, filePath: '/another-folder/external.webp' });
    await expect(store.delete(reference)).rejects.toMatchObject({ code: 'INVALID_MANAGED_IMAGE' });
    expect(provider.delete).not.toHaveBeenCalled();
    provider.get.mockRejectedValueOnce({ status: 404 });
    await expect(store.delete(reference)).resolves.toBe('missing');
    provider.delete.mockRejectedValueOnce({ status: 404 });
    await expect(store.delete(reference)).resolves.toBe('missing');
    provider.delete.mockRejectedValueOnce({ status: 503 });
    await expect(store.delete(reference)).rejects.toMatchObject({ code: 'IMAGE_DELETE_FAILED' });
  });

  it('normalizes provider failures without exposing provider response content or issuing hidden retries', async () => {
    for (const [status, message, code] of [
      [408, 'Mock provider timeout', 'IMAGE_STORAGE_TIMEOUT'],
      [401, 'Mock provider credential detail', 'IMAGE_STORAGE_AUTH_FAILED'],
      [403, 'Storage limit exceeded', 'IMAGE_STORAGE_LIMIT_REACHED'],
      [429, 'Mock provider rate limit detail', 'IMAGE_STORAGE_RATE_LIMITED'],
      [500, 'Mock provider failure detail', 'IMAGE_UPLOAD_FAILED'],
    ] as const) {
      const fetch = vi.fn<typeof globalThis.fetch>(async (url) =>
        url === 'data:,' ? new Response('') : Response.json({ message }, { status }));
      const store = createProductImageStorage(config, { scope: 'test', provider: createImageKitProvider(config, fetch) });
      await expect(store.upload(productId, imageId, image)).rejects.toMatchObject({ code, message: expect.not.stringContaining(message) });
      expect(fetch.mock.calls.filter(([url]) => url !== 'data:,')).toHaveLength(1);
    }
  });

  it('enforces the configured SDK request timeout', async () => {
    const settings = { ...config, timeoutMs: 1000 };
    let calls = 0;
    const mockedFetch: typeof fetch = async (url, init) => {
      if (url === 'data:,') return new Response('');
      calls++;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Fixture aborted', 'AbortError')), { once: true });
      });
    };
    const store = createProductImageStorage(settings, { scope: 'test', provider: createImageKitProvider(settings, mockedFetch) });
    await expect(store.upload(productId, imageId, image)).rejects.toMatchObject({ status: 504, code: 'IMAGE_STORAGE_TIMEOUT' });
    expect(calls).toBe(1);
  });
});
