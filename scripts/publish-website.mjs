import { readFile } from 'node:fs/promises';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { createSealosClient } from './release-sealos.mjs';

const releaseBase = new URL((await readFile(new URL('../src-tauri/sealos-release-url.txt', import.meta.url), 'utf8')).trim());
const bucket = releaseBase.pathname.split('/')[1];
const publicRoot = new URL('/' + bucket + '/', releaseBase);
const accessKeyId = process.env.SEALOS_ACCESS_KEY_ID;
const secretAccessKey = process.env.SEALOS_SECRET_ACCESS_KEY;
const checkOnly = process.argv.includes('--check');
if (!checkOnly && (!accessKeyId || !secretAccessKey)) throw new Error('Set SEALOS_ACCESS_KEY_ID and SEALOS_SECRET_ACCESS_KEY.');

const client = checkOnly ? null : createSealosClient({ accessKeyId, secretAccessKey });
const files = [
  ['icon.svg', 'image/svg+xml'],
  ['style.css', 'text/css; charset=utf-8'],
  ['site.js', 'text/javascript; charset=utf-8'],
  ['index.html', 'text/html; charset=utf-8'],
];

try {
  // Make the entry page visible only after its dependencies are publicly readable.
  for (const [name, contentType] of files) {
    const bytes = await readFile(new URL('../website/' + name, import.meta.url));
    if (client) await client.send(new PutObjectCommand({
      Bucket: bucket, Key: name, Body: bytes, ContentType: contentType,
      CacheControl: 'no-cache', ContentDisposition: 'inline',
    }));
    const response = await fetch(new URL(name, publicRoot), {cache: 'no-store', signal: AbortSignal.timeout(30000)});
    const validHeaders = response.headers.get('content-type')?.split(';')[0] === contentType.split(';')[0] &&
      response.headers.get('content-disposition')?.split(';')[0] === 'inline';
    if (!response.ok || !validHeaders || !bytes.equals(Buffer.from(await response.arrayBuffer()))) {
      throw new Error('Published website file differs from the source: ' + name);
    }
    console.log('Verified website file: ' + name);
  }
} finally {
  client?.destroy();
}
