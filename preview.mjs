import { createServer } from 'node:http';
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
const images = new Map();
const BUCKET = {
  put(key, body, { httpMetadata }) { images.set(key, { body, httpMetadata }); },
  get(key) { return images.get(key) ?? null; },
  head(key) { return images.get(key) ?? null; }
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
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    outgoing.writeHead(500).end('Preview server error');
  }
}).listen(port, '127.0.0.1', () => console.log('Local preview ' + origin));
