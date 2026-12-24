import { crc32, inflateSync } from 'node:zlib';
import { z } from 'zod';

const prefix = 'data:image/png;base64,';
const signature = Buffer.from('89504e470d0a1a0a', 'hex');

// Accept only the editor's fixed-size, 8-bit, non-interlaced canvas output.
// Strip ancillary chunks (metadata), bound inflation and verify chunk checksums.
function canvasPng(value: string) {
  const bytes = Buffer.from(value.slice(prefix.length), 'base64');
  if (!bytes.subarray(0, 8).equals(signature)) return null;
  const chunks = [signature];
  const image: Buffer[] = [];
  let stride = 0;
  for (let i = 8, count = 0; i + 12 <= bytes.length && count++ < 1024;) {
    const length = bytes.readUInt32BE(i);
    const end = i + 8 + length;
    if (end + 4 > bytes.length || crc32(bytes.subarray(i + 4, end)) !== bytes.readUInt32BE(end)) return null;
    const type = bytes.toString('latin1', i + 4, i + 8);
    const data = bytes.subarray(i + 8, end);
    const chunk = bytes.subarray(i, end + 4);
    if (i === 8) {
      if (type !== 'IHDR' || length !== 13 || data.readUInt32BE() !== 1120 || data.readUInt32BE(4) !== 480 ||
          data[8] !== 8 || ![2, 6].includes(data[9]) || data[10] || data[11] || data[12]) return null;
      stride = 1 + 1120 * (data[9] === 6 ? 4 : 3);
      chunks.push(chunk);
    } else if (type === 'IDAT') {
      chunks.push(chunk);
      image.push(data);
    } else if (type === 'IEND') {
      if (length || end + 4 !== bytes.length || !image.length) return null;
      const raw = inflateSync(Buffer.concat(image), { maxOutputLength: stride * 480 });
      if (raw.length !== stride * 480) return null;
      for (let row = 0; row < 480; row++) if (raw[row * stride] > 4) return null;
      return Buffer.concat([...chunks, chunk]);
    } else if (!(bytes[i + 4] & 32)) return null;
    i = end + 4;
  }
  return null;
}

export const ticketDesignSchema = z.object({
  design: z.record(z.unknown()).refine(d =>
    Boolean((typeof d.templateId === 'string' && d.templateId) || (typeof d.customLayout === 'string' && d.customLayout)) &&
    Buffer.byteLength(JSON.stringify(d)) <= 65536, 'Choose a design up to 64 KB'),
  artwork: z.string().max(3000000).startsWith(prefix).transform((value, ctx) => {
    let png;
    try { png = canvasPng(value); } catch { png = null; }
    if (png) return png;
    ctx.addIssue({ code: 'custom', message: 'Invalid ticket artwork' });
    return z.NEVER;
  }),
}).strict();
