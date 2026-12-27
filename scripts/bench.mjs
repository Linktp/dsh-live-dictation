// Offline comparison of the actual client entry points. Same device signal, immediate mock ASR.
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { client, harness, settle, success } from '../test/harness.mjs'
import assert from 'node:assert/strict'

const baseline = execFileSync('git', ['show', 'v0.1.0:client.js'], { encoding: 'utf8' })
const data = Float32Array.from({ length: 4800 }, (_, i) => 0.33 * Math.sin(2 * Math.PI * i / 120))
async function run(source) {
  let allocated = 0
  const counted = Base => class extends Base {
    constructor(...args) {
      super(...args)
      if (!(args[0] instanceof ArrayBuffer)) allocated += this.byteLength
    }
  }
  const h = harness({
    source, rate: 48000, dropAudio: true,
    globals: { Uint8Array: counted(Uint8Array), Float32Array: counted(Float32Array) },
    transcribe: (_, __, i) => success('test ' + i),
  })
  const start = performance.now()
  await h.start()
  let release
  for (let i = 0; i < 600; i++) {
    if (i === 599) release = performance.now()
    h.feed(data)
    if (i < 599) await h.advance(100)
  }
  h.up()
  await settle()
  const end = performance.now()
  assert.equal(h.session.status(), 'idle')
  assert.equal(h.requests.at(-1).bytes, 1924844)
  assert.equal(h.submits, 0)
  h.dispose()
  return { passes: h.requests.length, wavBytes: h.requests.reduce((a, x) => a + x.bytes, 0),
    arrayBytes: allocated, elapsedMs: Math.round(end - start), lastStepMs: Math.round(end - release) }
}
const rows = []
for (let round = 0; round < 3; round++) {
  const order = [['0.1.0', baseline], ['candidate', client]]
  for (const [version, source] of round % 2 ? order.reverse() : order) {
    rows.push({ version, round: round + 1, ...await run(source) })
  }
}
console.log(JSON.stringify(rows, null, 2))
