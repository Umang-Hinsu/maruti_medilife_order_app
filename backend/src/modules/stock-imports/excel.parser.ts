import { crc32 } from 'node:zlib';
import { fromBufferPromise } from 'yauzl';
import { read } from 'xlsx';
import { validateLedger } from './excel.validator.js';
import { MAX_LEDGER_ROWS, MAX_WORKBOOK_BYTES, MAX_WORKBOOK_ENTRIES } from './stock-import.validation.js';
import type { ParseResult } from './stock-import.types.js';

const zipSignature = Buffer.from('504b0304', 'hex');
const oleSignature = Buffer.from('d0cf11e0a1b11ae1', 'hex');

async function checkPackage(file: Buffer) {
  const zip = await fromBufferPromise(file, { lazyEntries: true, validateEntrySizes: true });
  try {
    if (zip.entryCount > MAX_WORKBOOK_ENTRIES) throw new Error('Too many workbook entries');
    const names = new Set<string>();
    let bytes = 0;
    for await (const entry of zip.eachEntry()) {
      bytes += entry.uncompressedSize;
      if (bytes > MAX_WORKBOOK_BYTES || names.has(entry.fileName) || entry.isEncrypted()) {
        throw new Error('Invalid workbook package');
      }
      names.add(entry.fileName);
      let checksum = 0;
      const stream = await zip.openReadStreamPromise(entry);
      for await (const chunk of stream) checksum = crc32(chunk, checksum);
      if (checksum !== entry.crc32) throw new Error('Corrupted workbook entry');
    }
    if (!names.has('[Content_Types].xml') || !names.has('xl/workbook.xml')) {
      throw new Error('Missing OOXML workbook parts');
    }
  } finally {
    zip.close();
  }
}

export async function parseProductLedger(file: Buffer): Promise<ParseResult> {
  const format = file.subarray(0, 4).equals(zipSignature) ? 'OOXML'
    : file.subarray(0, 8).equals(oleSignature) ? 'BIFF' : undefined;

  if (!format) {
    return { valid: false, errors: [{ row: null, code: 'UNSUPPORTED_FILE', message: 'Upload an OOXML or legacy Excel workbook.' }] };
  }

  try {
    if (format === 'OOXML') await checkPackage(file);
    const workbook = read(file, { type: 'buffer', cellFormula: true, cellText: false, sheetRows: MAX_LEDGER_ROWS + 1, WTF: true });
    const sheet = workbook.Sheets.Sheet1;
    if (!sheet || workbook.SheetNames.length !== 1 || workbook.Workbook?.Sheets?.[0]?.Hidden) {
      return { valid: false, errors: [{ row: null, code: 'INVALID_WORKSHEET', message: 'Expected one visible worksheet named Sheet1.' }] };
    }
    return validateLedger(sheet, format);
  } catch {
    return { valid: false, errors: [{ row: null, code: 'INVALID_WORKBOOK', message: 'The workbook is corrupted, encrypted, unsupported or exceeds structural limits.' }] };
  }
}

