import assert from 'node:assert/strict'
import test from 'node:test'
import { defer, harness, settle, success } from './harness.mjs'

function wav(req) {
  const buf = Buffer.from(req.audioBase64, 'base64')
  assert.equal(buf.toString('base64'), req.audioBase64)
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF')
  assert.equal(buf.toString('ascii', 8, 16), 'WAVEfmt ')
  assert.equal(buf.toString('ascii', 36, 40), 'data')
  assert.equal(buf.readUInt32LE(4), buf.length - 8)
  assert.equal(buf.readUInt32LE(16), 16)
  assert.equal(buf.readUInt16LE(20), 1)
  assert.equal(buf.readUInt16LE(22), 1)
  assert.equal(buf.readUInt32LE(24), 16000)
  assert.equal(buf.readUInt32LE(28), 32000)
  assert.equal(buf.readUInt16LE(32), 2)
  assert.equal(buf.readUInt16LE(34), 16)
  assert.equal(buf.readUInt32LE(40), buf.length - 44)
  return buf.subarray(44)
}

for (const rate of [8000, 16000, 44100, 48000, 96000]) {
  test('PCM16 WAV at ' + rate + ' Hz is independent of arbitrary block boundaries', async () => {
    const data = Float32Array.from({ length: rate }, (_, i) => 0.4 * Math.sin(i * Math.PI * 880 / rate))
    const outputs = []
    for (const size of [rate, 257]) {
      const h = harness({ rate })
      await h.start()
      for (let i = 0; i < data.length; i += size) h.feed(data.subarray(i, i + size))
      await h.advance(300)
      const draft = wav(h.requests[0])
      assert.equal(draft.length, 32000)
      assert.ok(draft.some(x => x !== 0))
      h.up()
      await settle()
      const final = wav(h.requests[1])
      assert.ok(final.subarray(0, draft.length).equals(draft))
      assert.ok(final.subarray(draft.length).equals(Buffer.alloc(4800)))
      outputs.push(final)
    }
    assert.ok(outputs[0].equals(outputs[1]))
  })
}

test('clipping, signed extrema, little endian and base64 fallback', async () => {
  class Bytes extends Uint8Array {}
  Object.defineProperty(Bytes.prototype, 'toBase64', { value: undefined })
  const h = harness({ rate: 16000, globals: { Uint8Array: Bytes } })
  await h.start()
  h.feed(new Float32Array([2, -2, 1, -1, 0.5, -0.5, 0]))
  h.audio(500)
  h.up()
  await settle()
  const data = wav(h.requests[0])
  assert.deepEqual(Array.from({ length: 7 }, (_, i) => data.readInt16LE(i * 2)),
    [32767, -32768, 32767, -32768, 16384, -16384, 0])
})

test('full prefixes grow, WAV stays immutable, and the selected provider and language stay pinned', async () => {
  const h = harness({ limits: {
    selection: { providerId: 'local', language: 'zh' },
    providers: [{ id: 'local', preparation: { phase: 'standby' } }],
  } })
  await h.start()
  h.audio(400, 0.25)
  await h.advance(260)
  const first = wav(h.requests[0])
  h.audio(1000, -0.5)
  await h.advance(300)
  assert.equal(h.requests.length, 1)
  h.audio(500, -0.5)
  await h.advance(400)
  const second = wav(h.requests[1])
  assert.ok(first.equals(second.subarray(0, first.length)))
  assert.equal(second.readInt16LE(first.length), -16384)
  assert.ok(first.equals(wav(h.requests[0])))
  h.up()
  await settle()
  for (const req of h.requests) {
    assert.equal(req.providerId, 'local')
    assert.equal(req.language, 'zh')
  }
})

test('byte and duration ceilings trim only the tail or stop immediately at the hard limit', async () => {
  for (const limits of [{ maxDurationSeconds: 1 }, { maxAudioBytes: 32045 }]) {
    for (const ms of [910, 1200]) {
      const h = harness({ limits })
      await h.start()
      h.audio(ms, 0.5)
      if (ms < 1000) h.up()
      await settle()
      assert.equal(h.requests.length, 1)
      const data = wav(h.requests[0])
      assert.equal(data.length, 32000)
      assert.equal(data.readInt16LE(31998), ms < 1000 ? 0 : 16384)
      assert.equal(h.session.status(), 'idle')
      assert.equal(h.streams[0].track.stopped, 1)
    }
  }
})

test('60 s frame ceiling cannot be bypassed by a stalled recognizer', async () => {
  const never = defer()
  const h = harness({ rate: 16000, transcribe: (_, __, i) => i ? success('收尾') : never.promise })
  await h.start()
  h.audio(600)
  await h.advance(400)
  for (let i = 0; i < 60; i++) h.audio(1000)
  assert.equal(h.streams[0].track.stopped, 1)
  assert.equal(h.session.status(), 'finishing')
  await h.advance(1600)
  assert.equal(h.requests.length, 2)
  assert.equal(wav(h.requests.at(-1)).length, 60 * 32000 + 4800)
  assert.equal(h.session.text, '收尾')
  assert.ok(h.requests[0].signal.aborted)
  never.resolve(success('late'))
  await settle()
  assert.equal(h.session.text, '收尾')
})

test('wall limit applies with delayed audio callbacks and a pending partial', async () => {
  const never = defer()
  const h = harness({ limits: { maxDurationSeconds: 1 }, transcribe: () => never.promise })
  await h.start()
  h.audio(550)
  await h.advance(1100)
  assert.equal(h.streams[0].track.stopped, 1)
  assert.equal(h.requests.length, 1)
  assert.equal(h.session.status(), 'finishing')
  h.down('Escape')
  await settle()
  assert.equal(h.session.status(), 'idle')
  assert.equal(h.clock.count, 1)
  h.dispose()
  assert.equal(h.clock.count, 0)
})

test('background preview failures are spaced and do not suppress a final retry', async () => {
  const h = harness({ transcribe: (_, __, i) => i ? success('final') : Promise.reject(Error('temporary')) })
  await h.start()
  h.audio(550)
  await h.advance(1400)
  assert.equal(h.requests.length, 1)
  h.up()
  await settle()
  assert.equal(h.session.text, 'final')
})
