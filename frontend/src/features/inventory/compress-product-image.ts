const maxOriginalSize = 5_000_000;
const maxDecodedPixels = 24_000_000;
export const maxUploadSize = 300_000;

function inspectImage(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const marker = (offset: number, length: number) => String.fromCharCode(...bytes.subarray(offset, offset + length));
  const malformed = () => new Error('The selected image could not be opened.');
  const animated = () => new Error('Choose a still image. Animated images are unsupported.');
  if (bytes.length < 12) throw malformed();
  if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    if (bytes.length < 33 || view.getUint32(8) !== 13 || marker(12, 4) !== 'IHDR') throw malformed();
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    for (let i = 8; i + 12 <= bytes.length;) {
      const next = i + 12 + view.getUint32(i);
      if (next > bytes.length) throw malformed();
      const kind = marker(i + 4, 4);
      if (kind === 'acTL') throw animated();
      if (kind === 'IEND') return { type: 'image/png', width, height };
      i = next;
    }
    throw malformed();
  }
  if (marker(0, 4) === 'RIFF' && marker(8, 4) === 'WEBP') {
    if (bytes.length !== view.getUint32(4, true) + 8) throw malformed();
    let dimensions: { width: number; height: number } | undefined;
    const uint24 = (i: number) => bytes[i] + bytes[i + 1] * 256 + bytes[i + 2] * 65536;
    for (let i = 12; i < bytes.length;) {
      if (i + 8 > bytes.length) throw malformed();
      const size = view.getUint32(i + 4, true);
      const data = i + 8;
      const next = data + size + (size % 2);
      if (next > bytes.length) throw malformed();
      const kind = marker(i, 4);
      if (kind === 'ANIM' || kind === 'ANMF') throw animated();
      if (kind === 'VP8X' && size >= 10) {
        if (bytes[data] & 2) throw animated();
        dimensions = { width: 1 + uint24(data + 4), height: 1 + uint24(data + 7) };
      }
      if (!dimensions && kind === 'VP8 ' && size >= 10) {
        dimensions = { width: view.getUint16(data + 6, true) & 0x3fff, height: view.getUint16(data + 8, true) & 0x3fff };
      }
      if (!dimensions && kind === 'VP8L' && size >= 5) {
        const bits = view.getUint32(data + 1, true);
        dimensions = { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
      }
      i = next;
    }
    if (dimensions) return { type: 'image/webp', ...dimensions };
    throw malformed();
  }
  if (view.getUint16(0) === 0xffd8) {
    const sizeMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
    for (let i = 2; i + 4 <= bytes.length;) {
      if (bytes[i++] !== 0xff) break;
      while (bytes[i] === 0xff) i++;
      const kind = bytes[i++];
      if (i + 2 > bytes.length || kind === 0xda || kind === 0xd9) break;
      const size = view.getUint16(i);
      if (size < 2 || i + size > bytes.length) break;
      if (sizeMarkers.has(kind) && size >= 8) return { type: 'image/jpeg', width: view.getUint16(i + 5), height: view.getUint16(i + 3) };
      i += size;
    }
    throw malformed();
  }
  throw new Error('Choose a JPG, JPEG, PNG or WebP image.');
}

async function decode(file: Blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Some browsers can decode an image element even when bitmap decoding is unsupported.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const source = new Image();
    source.src = url;
    await source.decode();
    return { source, width: source.naturalWidth, height: source.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error('The selected image could not be opened.');
  }
}

export async function compressProductImage(file: File, signal: AbortSignal) {
  if (!file.size) throw new Error('The selected image is empty.');
  if (file.size > maxOriginalSize) throw new Error('The selected image exceeds 5 MB.');
  const declared = inspectImage(await file.arrayBuffer());
  if (!declared.width || !declared.height || declared.width * declared.height > maxDecodedPixels) {
    throw new Error('Choose an image with at most 24 megapixels.');
  }
  if (file.type && file.type !== declared.type) throw new Error('The file type does not match its image content.');
  signal.throwIfAborted();
  const image = await decode(file);
  const canvas = document.createElement('canvas');
  try {
    if (!image.width || !image.height || image.width * image.height > maxDecodedPixels) throw new Error('Choose an image with at most 24 megapixels.');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot compress images.');
    const scale = Math.min(1, 1200 / Math.max(image.width, image.height));
    let withinLimit: { blob: Blob; width: number; height: number } | undefined;
    for (const factor of [1, 0.83, 0.68]) {
      signal.throwIfAborted();
      const width = canvas.width = Math.max(1, Math.round(image.width * scale * factor));
      const height = canvas.height = Math.max(1, Math.round(image.height * scale * factor));
      context.imageSmoothingQuality = 'high';
      context.drawImage(image.source, 0, 0, width, height);
      for (const quality of [0.88, 0.8, 0.72]) {
        signal.throwIfAborted();
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
        signal.throwIfAborted();
        if (!blob || blob.type !== 'image/webp') throw new Error('This browser cannot encode WebP images.');
        if (blob.size <= 200_000) return { blob, width, height };
        if (blob.size <= maxUploadSize) withinLimit ??= { blob, width, height };
      }
    }
    if (withinLimit) return withinLimit;
    throw new Error('The image could not fit within 300 KB. Choose another image.');
  } finally {
    image.close();
    canvas.width = canvas.height = 0;
  }
}
