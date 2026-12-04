import { mkdir, readFile, writeFile } from 'node:fs/promises';

const [html, css, js, arm, worker] = await Promise.all([
  readFile('docs/index.html', 'utf8'), readFile('docs/style.css', 'utf8'), readFile('docs/app.js', 'utf8'),
  readFile('docs/arm.jpg', 'base64'), readFile('worker.mjs', 'utf8')
]);
const assets = { '/': html, '/style.css': css, '/app.js': js, '/arm.jpg': arm };
await mkdir('dist/server', { recursive: true });
await writeFile('dist/server/index.js', 'const assets = ' + JSON.stringify(assets) + ';\n' + worker);
