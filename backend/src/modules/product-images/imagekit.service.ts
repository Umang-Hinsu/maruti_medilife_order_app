import ImageKit, { toFile } from '@imagekit/nodejs';
import { z } from 'zod';
import { env } from '../../config/env.js';
import type { ImageKitConfig } from '../../config/imagekit.js';
import { ProductImageError } from './image-error.js';
import { fileIdSchema, invalidManagedImage, managedImagePath, readManagedImageUrl, type ImageScope } from './image-reference.js';
import { maxImageBytes, type ValidatedWebp } from './image-validation.js';

type Upload = { folder: string; name: string; bytes: Buffer };

export type ImageProvider = {
  upload: (input: Upload) => Promise<unknown>;
  get: (fileId: string) => Promise<unknown>;
  lookup?: (folder: string, name: string) => Promise<unknown[]>;
  delete: (fileId: string) => Promise<void>;
};

// These references are internal only. Obtain them from trusted product metadata or a durable cleanup record.
type ManagedImage = { productId: string; imageFileId: string; imageUrl: string };

const uploadResponse = z.object({
  fileId: fileIdSchema,
  url: z.string().max(2048),
  filePath: z.string().optional(),
  size: z.number().int().positive().max(maxImageBytes),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  fileType: z.literal('image').optional(),
  isPrivateFile: z.literal(false).optional(),
});
const managedFileResponse = z.object({ fileId: fileIdSchema, filePath: z.string() });

export function createImageKitProvider(config: ImageKitConfig, fetch?: typeof globalThis.fetch): ImageProvider {
  const sdk = new ImageKit({ privateKey: config.privateKey, timeout: config.timeoutMs, maxRetries: 0, logLevel: 'off', fetch });
  return {
    upload: async ({ folder, name, bytes }) => sdk.files.upload({
      file: await toFile(bytes, name, { type: 'image/webp' }), folder, fileName: name,
      useUniqueFileName: false, overwriteFile: false, isPrivateFile: false,
    }),
    get: async (fileId) => sdk.files.get(fileId),
    lookup: async (folder, name) => sdk.assets.list({ path: folder + '/', type: 'file', limit: 2, searchQuery: `name: "${name}"` }),
    delete: async (fileId) => { await sdk.files.delete(fileId); },
  };
}

const missingConfig = () => new ProductImageError(503, 'IMAGE_STORAGE_NOT_CONFIGURED', 'Image storage is not configured.');
const invalidUpload = () => new ProductImageError(502, 'IMAGE_UPLOAD_INVALID_RESPONSE', 'Image storage returned an invalid upload response.');

function providerStatus(error: unknown) {
  return typeof error === 'object' && error !== null && 'status' in error ? error.status : undefined;
}

function mapProviderError(error: unknown, action: 'UPLOAD' | 'DELETE') {
  const status = providerStatus(error);
  if (error instanceof ImageKit.APIConnectionTimeoutError || status === 408 || status === 504) {
    return new ProductImageError(504, 'IMAGE_STORAGE_TIMEOUT', 'Image storage did not respond in time.');
  }
  if (status === 429) return new ProductImageError(503, 'IMAGE_STORAGE_RATE_LIMITED', 'Image storage is busy. Try again later.');
  const message = error instanceof Error ? error.message : '';
  if (action === 'UPLOAD' && (status === 413 || status === 507
    || (status === 403 && /(?:storage|upload) limit|quota exceeded/i.test(message)))) {
    return new ProductImageError(503, 'IMAGE_STORAGE_LIMIT_REACHED', 'The image storage limit has been reached.');
  }
  if (status === 401 || status === 403) {
    return new ProductImageError(502, 'IMAGE_STORAGE_AUTH_FAILED', 'Image storage could not authenticate the request.');
  }
  if (action === 'UPLOAD' && (status === 400 || status === 422)) {
    return new ProductImageError(422, 'IMAGE_UPLOAD_REJECTED', 'Image storage rejected this file. Choose another image or contact support.');
  }
  return new ProductImageError(502, `IMAGE_${action}_FAILED`,
    action === 'UPLOAD' ? 'The image could not be uploaded.' : 'The image could not be deleted.');
}

export function createProductImageStorage(config?: ImageKitConfig, options: {
  scope?: ImageScope;
  provider?: ImageProvider;
} = {}) {
  const scope = options.scope ?? 'production';
  let provider = options.provider;
  function configured() {
    if (!config) throw missingConfig();
    return config;
  }

  return {
    path(productId: string, imageId: string) {
      configured();
      return managedImagePath(scope, productId, imageId);
    },

    async lookup(productId: string, imageId: string, intendedPath: string): Promise<ManagedImage | undefined> {
      const settings = configured();
      const path = managedImagePath(scope, productId, imageId);
      if (path !== intendedPath) throw invalidManagedImage();
      const split = path.lastIndexOf('/');
      let rows: unknown[];
      try {
        provider ??= createImageKitProvider(settings);
        if (!provider.lookup) throw invalidUpload();
        rows = await provider.lookup(path.slice(0, split), path.slice(split + 1));
      } catch (error) { throw mapProviderError(error, 'UPLOAD'); }
      const assets = rows.map((row) => managedFileResponse.safeParse(row))
        .flatMap((row) => row.success && row.data.filePath === path ? [row.data] : []);
      if (assets.length > 1) throw invalidUpload();
      if (assets.length === 1) return { productId, imageFileId: assets[0].fileId, imageUrl: settings.urlEndpoint + path };
    },

    async upload(productId: string, imageId: string, image: ValidatedWebp) {
      const settings = configured();
      const path = managedImagePath(scope, productId, imageId);
      const fileNameIndex = path.lastIndexOf('/');
      const folder = path.slice(0, fileNameIndex);
      const name = path.slice(fileNameIndex + 1);
      let result: unknown;
      try {
        provider ??= createImageKitProvider(settings);
        result = await provider.upload({ folder, name, bytes: image.bytes });
      } catch (error) {
        throw mapProviderError(error, 'UPLOAD');
      }
      const parsed = uploadResponse.safeParse(result);
      if (!parsed.success) throw invalidUpload();
      const value = parsed.data;
      const expectedUrl = settings.urlEndpoint + path;
      const responseUrl = URL.parse(value.url);
      if (!responseUrl || responseUrl.username || responseUrl.password || responseUrl.hash
          || value.url.replace(/\?updatedAt=[0-9]+$/, '') !== expectedUrl
          || (value.filePath !== undefined && value.filePath !== path)
          || (value.width !== undefined && value.width !== image.width)
          || (value.height !== undefined && value.height !== image.height)) throw invalidUpload();
      return { imageUrl: expectedUrl, imageFileId: value.fileId, path, size: value.size, width: image.width, height: image.height };
    },

    async delete(image: ManagedImage): Promise<'deleted' | 'missing'> {
      const settings = configured();
      if (!fileIdSchema.safeParse(image.imageFileId).success) throw invalidManagedImage();
      const path = readManagedImageUrl(settings.urlEndpoint, scope, image.productId, image.imageUrl);
      try {
        provider ??= createImageKitProvider(settings);
        const file = managedFileResponse.safeParse(await provider.get(image.imageFileId));
        if (!file.success || file.data.fileId !== image.imageFileId || file.data.filePath !== path) throw invalidManagedImage();
        await provider.delete(image.imageFileId);
        return 'deleted';
      } catch (error) {
        if (error instanceof ProductImageError) throw error;
        if (providerStatus(error) === 404) return 'missing';
        throw mapProviderError(error, 'DELETE');
      }
    },

    deliveryUrls(productId: string, imageUrl: string, imageVersion: string) {
      const settings = configured();
      readManagedImageUrl(settings.urlEndpoint, scope, productId, imageUrl);
      if (!/^[1-9][0-9]{0,18}$/.test(imageVersion)) throw invalidManagedImage();
      return {
        thumbnailUrl: `${imageUrl}?tr=w-120,h-120,c-at_max,f-webp&v=${imageVersion}`,
        fullSizeUrl: `${imageUrl}?tr=w-1200,h-1200,c-at_max,f-webp&v=${imageVersion}`,
      };
    },
  };
}

export const productImageStorage = createProductImageStorage(env.imageKit);
