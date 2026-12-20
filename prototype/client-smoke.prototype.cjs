// Load a packed lib/client.js the way Harness does: window.__ModuleLoader__.load({ id, factory }).
const vm = require('node:vm'), fs = require('node:fs')
const req = require('node:module').createRequire(process.argv[3] + '/package.json')
const React = req('react'), jsx = req('react/jsx-runtime')
const seen = []
const primitives = new Proxy({}, { get: (_, k) => k === '__esModule' ? false : (props) => React.createElement('x-' + String(k), null, props?.children) })
const fakeRequire = id => (seen.push(id), id === 'react' ? React : id === 'react/jsx-runtime' ? jsx : id === '@deepseek-ai/dsh-client-ui-primitives' ? primitives : (() => { throw new Error('unexpected require ' + id) })())
let loaded
const window = { __ModuleLoader__: { load: m => { loaded = { id: m.id, exports: m.factory(fakeRequire) } } } }
vm.runInNewContext(fs.readFileSync(process.argv[2], 'utf8'), { window, Symbol, Object })
const e = loaded.exports
console.log(JSON.stringify({ id: loaded.id, tag: Object.prototype.toString.call(e), keys: Object.keys(e).sort(), types: Object.keys(e).sort().map(k => typeof e[k]), requires: [...new Set(seen)].sort(), injectKeys: e.inject && Object.keys(e.inject).sort() }))
// Drive apply(ctx) with a recording ctx and render every registered component once.
const { renderToStaticMarkup } = req('react-dom/server')
const calls = []
const rec = (path) => new Proxy(function () {}, {
  get: (_, k) => k === Symbol.toPrimitive ? () => path : k === 'then' ? undefined : rec(path + '.' + String(k)),
  apply: (_, __, args) => { calls.push(path + '(' + args.map(a => typeof a === 'function' ? 'fn' : typeof a === 'object' && a ? '{' + Object.keys(a).join(',') + '}' : JSON.stringify(a)).join(', ') + ')'); for (const a of args) if (a && typeof a === 'object') for (const v of Object.values(a)) if (typeof v === 'function' && /^[A-Z]/.test(v.name)) { try { calls.push('  render ' + v.name + ': ' + renderToStaticMarkup(React.createElement(v, {})).length + ' chars') } catch (err) { calls.push('  render ' + v.name + ' threw ' + err.message.split('\n')[0]) } } return rec(path + '()') },
})
try { e.apply(rec('ctx')) } catch (err) { calls.push('apply threw ' + err.message) }
console.log(calls.join('\n'))
