// Local-only browser fixture. Open the printed URL in a scratch tab; Ctrl-C stops it.
// Models uses production components/state with fake fetch, never desktop credentials.
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { build } from 'rolldown'

const root = fileURLToPath(new URL('../../', import.meta.url))
const result = await build({
  cwd: root,
  input: 'tests/fixtures/models-ui.tsx',
  write: false, platform: 'browser', output: { format: 'esm' }, transform: { jsx: 'react-jsx' },
  resolve: { alias: { '@deepseek-ai/dsh-client-ui-primitives': `${root}tests/fixtures/ui-primitives.tsx` } },
})
const html = await readFile(new URL('models-ui.html', import.meta.url), 'utf8')
const server = createServer((request, response) => {
  if (request.url === '/') { response.setHeader('content-type', 'text/html'); response.end(html) }
  else if (request.url === '/fixture.js') { response.setHeader('content-type', 'text/javascript'); response.end(result.output[0].code) }
  else if (request.url === '/favicon.ico') { response.writeHead(204); response.end() }
  else { response.writeHead(404); response.end() }
})
server.listen(0, '127.0.0.1', () => { console.log(`http://127.0.0.1:${server.address().port}/`) })
