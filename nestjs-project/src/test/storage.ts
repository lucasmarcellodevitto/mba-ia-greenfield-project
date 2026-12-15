import { request } from 'http';

export interface PresignedResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

/**
 * Sends a request to a presigned storage URL from inside the test container.
 *
 * Browser-facing URLs are signed for `S3_PUBLIC_ENDPOINT` (`localhost:9000`),
 * which inside a container points at the container itself. The request is
 * therefore opened against `S3_ENDPOINT` (the Compose service) while keeping
 * the signed `Host` header, so the signature stays valid.
 */
export function requestPresignedUrl(
  url: string,
  options: {
    method?: string;
    body?: Buffer | string;
    headers?: Record<string, string>;
  } = {},
): Promise<PresignedResponse> {
  const target = new URL(url);
  const internal = new URL(process.env.S3_ENDPOINT ?? 'http://minio:9000');

  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: internal.hostname,
        port: internal.port || 80,
        path: `${target.pathname}${target.search}`,
        method: options.method ?? 'GET',
        headers: {
          ...options.headers,
          host: target.host,
          // Browsers send a fixed length; S3 rejects chunked PUTs (411).
          ...(options.body !== undefined && {
            'content-length': String(Buffer.byteLength(options.body)),
          }),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}
