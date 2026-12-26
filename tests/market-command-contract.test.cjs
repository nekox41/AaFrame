const test = require('node:test')
const assert = require('node:assert/strict')
const publicMarket = require('../worker/wm-public.cjs')
const cases = require('./fixtures/market-command-contract.json')

// Run both implementations against the same Tauri input and JSON wire output.
// No real HTTP, WebSocket or logged-in account is available in this harness.
for (const c of cases) test('worker public contract: ' + c.name, async () => {
  const { http } = c
  let requests = 0
  class NoSocket { constructor() { throw Error('unexpected socket') } }
  const market = publicMarket(NoSocket, async (url, options) => {
    requests++
    assert.equal(url, 'https://api.warframe.market' + http.path)
    assert.equal(options.headers.Authorization, undefined)
    return {
      ok: http.status === 200, status: http.status,
      headers: { get: name => name === 'retry-after' ? http.retry : null },
      json: async () => http.body
    }
  }, 'test', () => 'synthetic')
  const reply = await market(c.input, {})
  // The original worker serializes its output to a pipe, omitting undefined.
  assert.deepEqual(JSON.parse(JSON.stringify(reply)), c.output)
  assert.equal(requests, http ? 1 : 0)
})
