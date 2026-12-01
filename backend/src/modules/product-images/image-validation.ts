import sharp, { type Metadata } from 'sharp';
import { ProductImageError } from './image-error.js';

export const maxImageBytes = 300_000;
const maxDimension = 1200;
const maxPixels = maxDimension ** 2;
const validated = Symbol('Validated WebP');

export type ValidatedWebp = {
  readonly [validated]: true;
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
};

const invalidContent = () => new ProductImageError(422, 'INVALID_IMAGE_CONTENT', 'The WebP image could not be decoded.');

function inspectContainer(bytes: Buffer) {
  if (bytes.length < 12 || bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WEBP') {
    throw new ProductImageError(415, 'UNSUPPORTED_IMAGE_FORMAT', 'Upload a compressed WebP image.');
  }
  if (bytes.readUInt32LE(4) !== bytes.length - 8 || bytes.length < 20) throw invalidContent();
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) throw invalidContent();
    const kind = bytes.toString('latin1', offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const next = offset + 8 + length + (length % 2);
    if (next > bytes.length) throw invalidContent();
    if (kind === 'ANIM' || kind === 'ANMF' || (kind === 'VP8X' && length > 0 && (bytes[offset + 8] & 2))) {
      throw new ProductImageError(422, 'ANIMATED_IMAGE_UNSUPPORTED', 'Upload a still image.');
    }
    if (kind === 'EXIF' || kind === 'XMP ') {
      throw new ProductImageError(422, 'IMAGE_METADATA_UNSUPPORTED', 'Compress the image in the product picker to remove embedded metadata.');
    }
    offset = next;
  }
}

export async function validateCompressedWebp(input: Buffer, mimeType?: string): Promise<ValidatedWebp> {
  if (!input.length) throw invalidContent();
  if (input.length > maxImageBytes) throw new ProductImageError(413, 'IMAGE_TOO_LARGE', 'The compressed image exceeds 300 KB.');
  if (mimeType !== undefined && mimeType !== 'image/webp') {
    throw new ProductImageError(415, 'UNSUPPORTED_IMAGE_FORMAT', 'Upload a compressed WebP image.');
  }
  const bytes = Buffer.from(input);
  inspectContainer(bytes);

  let metadata: Metadata;
  try {
    // Metadata reads the header. Pixel decoding below has its own hard pixel limit.
    metadata = await sharp(bytes, { failOn: 'warning', limitInputPixels: false }).metadata();
  } catch {
    throw invalidContent();
  }
  const { width, height, format, pages } = metadata;
  if (format !== 'webp' || !width || !height) throw invalidContent();
  if (pages && pages > 1) throw new ProductImageError(422, 'ANIMATED_IMAGE_UNSUPPORTED', 'Upload a still image.');
  if (width * height > maxPixels || width > maxDimension || height > maxDimension) {
    throw new ProductImageError(422, 'IMAGE_DIMENSIONS_EXCEEDED', 'The image must fit within 1200 by 1200 pixels.');
  }

  try {
    const decoded = await sharp(bytes, { failOn: 'warning', limitInputPixels: maxPixels }).raw().toBuffer({ resolveWithObject: true });
    if (decoded.info.width !== width || decoded.info.height !== height) throw invalidContent();
  } catch {
    throw invalidContent();
  }

  return { [validated]: true, bytes, width, height };
}
