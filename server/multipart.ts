import type { Request } from 'express';

export interface ParsedMultipartFile {
  fieldname: string;
  filename: string;
  mimeType: string;
  buffer: Buffer;
}

export interface ParsedMultipartForm {
  fields: Record<string, string>;
  files: ParsedMultipartFile[];
}

/**
 * Lightweight, strict multipart/form-data parser with size limits and no external dependencies.
 */
export async function parseMultipartForm(
  req: Request,
  maxBytes = 20 * 1024 * 1024
): Promise<ParsedMultipartForm> {
  const contentType = req.headers['content-type'] || '';
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!match) {
    throw new Error('Invalid multipart/form-data request: missing boundary.');
  }
  const boundaryStr = (match[1] || match[2]).trim();
  const boundaryBuf = Buffer.from(`--${boundaryStr}`);

  const chunks: Buffer[] = [];
  let total = 0;

  await new Promise<void>((resolve, reject) => {
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error(`Uploaded file exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB.`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve());
    req.on('error', (err) => reject(err));
  });

  const body = Buffer.concat(chunks);
  const fields: Record<string, string> = {};
  const files: ParsedMultipartFile[] = [];

  let offset = body.indexOf(boundaryBuf);
  if (offset === -1) {
    return { fields, files };
  }

  while (offset !== -1) {
    offset += boundaryBuf.length;
    if (body.subarray(offset, offset + 2).toString() === '--') {
      break;
    }
    if (body.subarray(offset, offset + 2).toString() === '\r\n') {
      offset += 2;
    }

    const nextBoundary = body.indexOf(boundaryBuf, offset);
    if (nextBoundary === -1) {
      break;
    }

    let part = body.subarray(offset, nextBoundary);
    if (part.subarray(part.length - 2).toString() === '\r\n') {
      part = part.subarray(0, part.length - 2);
    }

    const headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
    if (headerEnd === -1) {
      offset = nextBoundary;
      continue;
    }

    const rawHeaders = part.subarray(0, headerEnd).toString('utf8');
    const partBody = part.subarray(headerEnd + 4);

    const disposition = rawHeaders.match(/content-disposition:\s*form-data;\s*([^\r\n]+)/i)?.[1] || '';
    const fieldname = disposition.match(/name="([^"]+)"/i)?.[1] || '';
    const filename = disposition.match(/filename="([^"]*)"/i)?.[1];
    const partMime = rawHeaders.match(/content-type:\s*([^\r\n]+)/i)?.[1]?.trim() || 'application/octet-stream';

    if (filename !== undefined && filename.length > 0) {
      files.push({
        fieldname,
        filename,
        mimeType: partMime,
        buffer: partBody,
      });
    } else if (fieldname) {
      fields[fieldname] = partBody.toString('utf8');
    }

    offset = nextBoundary;
  }

  return { fields, files };
}
