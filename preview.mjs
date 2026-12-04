import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from './dist/server/index.js';

const db = new DatabaseSync(':memory:');
db.exec(readFileSync('drizzle/0000_weekly_progress.sql', 'utf8'));
const DB = {
  prepare(sql) {
    const statement = db.prepare(sql);
    function query(args) {
      return {
        all: () => ({ results: statement.all(...args) }),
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
const env = { DB, MATRIX_ACCESS_KEY: '1'.repeat(64), MATRIX_TEAM: JSON.stringify(team) };
createServer(async (incoming, outgoing) => {
  try {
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
