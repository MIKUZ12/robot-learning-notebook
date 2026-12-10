import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import worker from './dist/server/index.js';

const db = new DatabaseSync(':memory:');
for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql')).sort()) {
  db.exec(readFileSync('drizzle/' + name, 'utf8'));
}
const staticFiles = {
  '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/weekly-format.js': ['weekly-format.js', 'text/javascript'],
  '/weekly-guideline.md': ['weekly-guideline.md', 'text/plain'], '/style.css': ['style.css', 'text/css']
};
const DB = {
  batch(statements) {
    db.exec('BEGIN');
    try {
      const results = statements.map((statement) => statement.run());
      db.exec('COMMIT');
      return results;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  },
  prepare(sql) {
    const statement = db.prepare(sql);
    function query(args) {
      return {
        all: () => ({ results: statement.all(...args) }),
        first: () => statement.get(...args) ?? null,
        run: () => ({ meta: { changes: statement.run(...args).changes } })
      };
    }
    return { ...query([]), bind: (...args) => query(args) };
  }
};
const team = {
  projects: [{ id: 'ppmt', name: 'PPMT 测试项目', description: '数采与验证' }],
  members: [{ id: 'member-a', name: '测试成员 A' }, { id: 'member-b', name: '测试成员 B' }]
};
const port = Number(process.env.PREVIEW_PORT || 4173);
const origin = 'http://127.0.0.1:' + port;
const objects = new Map();
const uploads = new Map();
const BUCKET = {
  put(key, body, { httpMetadata }) { objects.set(key, { body, size: body.byteLength, httpMetadata }); },
  get(key, { range } = {}) {
    const object = objects.get(key);
    if (!object) return null;
    return { ...object, body: range ? object.body.subarray(range.offset, range.offset + range.length) : object.body };
  },
  head(key) { return objects.get(key) ?? null; },
  createMultipartUpload(key, { httpMetadata }) {
    const uploadId = crypto.randomUUID();
    uploads.set(uploadId, { key, httpMetadata, parts: new Map() });
    return { uploadId };
  },
  resumeMultipartUpload(key, uploadId) {
    const activeUpload = () => {
      const upload = uploads.get(uploadId);
      if (!upload || upload.key !== key) throw new Error('Upload does not exist');
      return upload;
    };
    return {
      async uploadPart(partNumber, body) {
        const etag = crypto.randomUUID();
        activeUpload().parts.set(partNumber, { body, etag });
        return { partNumber, etag };
      },
      async complete(parts) {
        const upload = activeUpload();
        const buffers = parts.map(({ partNumber, etag }) => {
          const part = upload.parts.get(partNumber);
          if (!part || part.etag !== etag) throw new Error('Upload part does not exist');
          return part.body;
        });
        BUCKET.put(key, Buffer.concat(buffers), { httpMetadata: upload.httpMetadata });
        uploads.delete(uploadId);
        return BUCKET.head(key);
      },
      async abort() {
        activeUpload();
        uploads.delete(uploadId);
      }
    };
  }
};
const env = { DB, BUCKET, MATRIX_ACCESS_KEY: '1'.repeat(64), MATRIX_TEAM: JSON.stringify(team) };
createServer(async (incoming, outgoing) => {
  try {
    const path = new URL(incoming.url, origin).pathname;
    if (incoming.method === 'GET' && Object.hasOwn(staticFiles, path)) {
      const [file, type] = staticFiles[path];
      outgoing.writeHead(200, { 'Content-Type': type + '; charset=utf-8' }).end(readFileSync('docs/' + file));
      return;
    }
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const request = new Request(origin + incoming.url, {
      method: incoming.method, headers: incoming.headers,
      ...(chunks.length ? { body: Buffer.concat(chunks) } : {})
    });
    const response = await worker.fetch(request, env);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) {
      const stream = Readable.fromWeb(response.body);
      outgoing.on('close', () => stream.destroy());
      stream.pipe(outgoing);
    } else outgoing.end();
  } catch {
    outgoing.writeHead(500).end('Preview server error');
  }
}).listen(port, '127.0.0.1', () => console.log('Local preview ' + origin));
