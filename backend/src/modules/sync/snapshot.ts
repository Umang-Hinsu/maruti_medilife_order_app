import type { Response } from 'express';

const MAX_SNAPSHOT_BYTES = 4_000_000;

export function matchesSnapshotETag(header: string | undefined, etag: string) {
  const candidates = header?.split(',').map((tag) => tag.trim().replace(/^W\//, ''));
  return candidates?.includes('*') || candidates?.includes(etag.replace(/^W\//, ''));
}

export function sendSnapshot(res: Response, snapshot: { etag: string; data?: object }) {
  if (!snapshot.data) {
    res.set('ETag', snapshot.etag).status(304).end();
    return;
  }
  const body = JSON.stringify({ data: snapshot.data });
  if (Buffer.byteLength(body) > MAX_SNAPSHOT_BYTES) {
    res.status(503).json({ error: {
      code: 'SNAPSHOT_TOO_LARGE', message: 'Data exceeds the full snapshot size limit.',
    } });
    return;
  }
  res.set('ETag', snapshot.etag).type('application/json').send(body);
}
