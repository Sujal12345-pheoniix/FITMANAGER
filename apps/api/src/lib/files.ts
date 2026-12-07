/**
 * Uploaded file checks. The type is read from the file's own bytes, never from the name or the
 * Content-Type the browser sent, and photo metadata (EXIF, which can hold GPS location) is removed
 * before anything is stored.
 */
import type { AttachmentType } from '@fitmanager/shared';

/** File signatures (leading bytes), written as hex. */
const SIGNATURES: [AttachmentType, Buffer][] = [
  ['image/jpeg', Buffer.from('ffd8ff', 'hex')],
  ['image/png', Buffer.from('89504e470d0a1a0a', 'hex')],
  ['application/pdf', Buffer.from('255044462d', 'hex')],
];

export function detectType(buf: Buffer): AttachmentType | null {
  for (const [type, sig] of SIGNATURES) {
    if (buf.length >= sig.length && buf.subarray(0, sig.length).equals(sig)) return type;
  }
  return null;
}

export const EXTENSION: Record<AttachmentType, 'jpg' | 'png' | 'pdf'> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/pdf': 'pdf',
};

export class InvalidFileError extends Error {}

/** JPEG segments dropped: APP1 (EXIF, XMP), APP13 (IPTC) and comments. */
const JPEG_DROP = new Set([0xe1, 0xed, 0xfe]);
const JPEG_SOS = 0xda;
const JPEG_EOI = 0xd9;

/** Markers that stand alone, without a length: SOI, TEM and RST0–7. */
function standaloneMarker(m: number): boolean {
  return m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7);
}

/** Removes metadata segments from a JPEG; pixels and the colour profile are kept. */
export function stripJpegMetadata(buf: Buffer): Buffer {
  const damaged = () => new InvalidFileError('The JPEG file is damaged');
  const out: Buffer[] = [buf.subarray(0, 2)];
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw damaged();
    const marker = buf[i + 1];
    if (marker === undefined) throw damaged();
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    if (marker === JPEG_SOS) {
      // Image data follows; nothing after this point is metadata we care about.
      out.push(buf.subarray(i));
      return Buffer.concat(out);
    }
    if (standaloneMarker(marker)) {
      out.push(buf.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (marker === JPEG_EOI) {
      out.push(buf.subarray(i, i + 2));
      return Buffer.concat(out);
    }
    if (i + 4 > buf.length) throw damaged();
    const end = i + 2 + buf.readUInt16BE(i + 2);
    if (end < i + 4 || end > buf.length) throw damaged();
    if (!JPEG_DROP.has(marker)) out.push(buf.subarray(i, end));
    i = end;
  }
  throw damaged();
}

/** PNG chunks that carry metadata rather than pixels. */
const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

export function stripPngMetadata(buf: Buffer): Buffer {
  const damaged = () => new InvalidFileError('The PNG file is damaged');
  const out: Buffer[] = [buf.subarray(0, 8)];
  let i = 8;
  while (i < buf.length) {
    if (i + 12 > buf.length) throw damaged();
    const len = buf.readUInt32BE(i);
    const type = buf.subarray(i + 4, i + 8).toString('latin1');
    const end = i + 12 + len;
    if (end > buf.length) throw damaged();
    if (!PNG_DROP.has(type)) out.push(buf.subarray(i, end));
    i = end;
    if (type === 'IEND') return Buffer.concat(out);
  }
  throw damaged();
}

/** Checks and cleans an upload. Returns the bytes to store and their type. */
export function prepareUpload(buf: Buffer): { body: Buffer; contentType: AttachmentType } {
  const contentType = detectType(buf);
  if (!contentType) throw new InvalidFileError('Upload a JPEG, PNG or PDF file');
  if (contentType === 'image/jpeg') return { body: stripJpegMetadata(buf), contentType };
  if (contentType === 'image/png') return { body: stripPngMetadata(buf), contentType };
  return { body: buf, contentType };
}

/** A file name safe to show and to put in Content-Disposition. */
export function cleanFileName(name: string, contentType: AttachmentType): string {
  const base = name
    .normalize('NFKC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"\\/<>:|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  const ext = EXTENSION[contentType];
  if (!base) return `attachment.${ext}`;
  const lower = base.toLowerCase();
  if (lower.endsWith(`.${ext}`) || (ext === 'jpg' && lower.endsWith('.jpeg'))) return base;
  return `${base}.${ext}`;
}
