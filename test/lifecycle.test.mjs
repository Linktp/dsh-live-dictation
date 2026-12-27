import assert from 'node:assert/strict'
import test from 'node:test'
import { defer, harness, makeStream, settle, success, defaultCatalog } from './harness.mjs'

function released(h) {
  for (const stream of h.streams) {
    assert.equal(stream.track.stopped, 1)
    assert.equal(stream.track.onended ?? null, null)
  }
  for (const ctx of h.contexts) {
    assert.equal(ctx.closed, 1)
    for (const node of ctx.nodes) assert.equal(node.disconnected, 1, node.kind)
    if (ctx.sink) assert.equal(ctx.sink.stream.track.stopped, 1)
    if (ctx.processor) assert.equal(ctx.processor.onaudioprocess, null)
  }
  h.dispose()
  assert.equal(h.doc.count() + h.win.count(), 0)
  assert.equal(h.clock.count, 0)
  assert.equal(h.submits, 0)
}

test('microphone denial and service absence produce localized recovery guidance', async () => {
  const cases = [
    [{ media: () => { throw new DOMException('private message', 'NotAllowedError') } }, /权限/],
    [{ media: () => { throw new DOMException('device', 'NotFoundError') } }, /麦克风/],
    [{ noService: true }, /语音服务/],
    [{ limits: { providers: [] } }, /语音服务/],
    [{ lang: 'en', noService: true }, /speech provider/i],
    [{ lang: 'en', media: () => { throw new DOMException('private message', 'SecurityError') } }, /allow microphone/i],
    [{ limits: { providers: [{ id: 'sensevoice-local', preparation: { phase: 'downloading' } }] } }, /准备/],
  ]
  for (const [options, text] of cases) {
    const h = harness(options)
    h.down()
    await h.advance(180)
    assert.equal(h.session.status(), 'idle')
    assert.match(h.session.props().title, text)
    assert.equal(h.requests.length + h.streams.length, 0)
    released(h)
  }
})

test('opening and late permission are cancellable without leaking tracks', async () => {
  for (const cancel of ['keyup', 'blur', 'timeout', 'dispose']) {
    const media = defer()
    const h = harness({ media: () => media.promise })
    h.down()
    await h.advance(250)
    assert.equal(h.session.status(), 'starting')
    if (cancel === 'keyup') h.up()
    if (cancel === 'blur') h.win.emit('blur')
    if (cancel === 'timeout') await h.advance(20100)
    if (cancel === 'dispose') h.dispose()
    media.resolve(makeStream())
    await settle()
    assert.equal(h.contexts.length, 0)
    assert.equal(h.streams.length, 1)
    released(h)
  }
})

test('key release during catalog loading never asks for a microphone', async () => {
  const gate = defer()
  const h = harness({ catalog: () => gate.promise })
  h.down()
  await h.advance(140)
  h.up()
  gate.resolve({ ok: true, value: defaultCatalog })
  await settle()
  assert.equal(h.streams.length, 0)
  released(h)
})

test('suspended context, partial graph and disconnect failures all release owned resources', async () => {
  for (const failAt of ['constructor', 'source', 'processor', 'gain', 'sink']) {
    const h = harness({ failAt, throwDisconnect: true })
    h.down()
    await h.advance(160)
    assert.equal(h.session.status(), 'idle')
    assert.equal(h.streams.length, 1)
    released(h)
  }
  const gate = defer()
  const h = harness({ resume: () => gate.promise })
  h.down()
  await h.advance(140)
  h.up()
  gate.resolve()
  await settle()
  assert.equal(h.contexts[0].nodes.length, 0)
  released(h)
})

test('graph ends at a muted stream and a stuck AudioContext.close does not delay finalization', async () => {
  const gate = defer()
  const h = harness({ close: () => gate.promise, throwDisconnect: true })
  await h.start()
  const { processor, sink } = h.contexts[0]
  assert.equal(processor.to.gain.value, 0)
  assert.equal(processor.to.to, sink)
  h.audio(350)
  h.up()
  await settle()
  assert.equal(h.session.text, '草稿1')
  released(h)
  gate.resolve()
})

for (const cause of ['blur', 'focusin', 'pagehide', 'freeze', 'visibilitychange', 'device loss', 'no callbacks', 'muted', 'unmount', 'dispose']) {
  test('interruption: ' + cause + ' stops capture and ignores in-flight recognition', async () => {
    const gate = defer()
    const h = harness({ transcribe: () => gate.promise })
    await h.start()
    h.audio(750)
    await h.advance(250)
    assert.equal(h.requests.length, 1)
    const track = h.streams[0].track
    if (cause === 'blur' || cause === 'pagehide') h.win.emit(cause)
    if (cause === 'focusin') h.doc.emit('focusin', { target: {} })
    if (cause === 'visibilitychange') { h.doc.hidden = true; h.doc.emit(cause) }
    if (cause === 'freeze') h.doc.emit(cause)
    if (cause === 'device loss') track.emit('ended')
    if (cause === 'no callbacks') await h.advance(3000)
    if (cause === 'muted') { track.muted = true; h.audio(1600, 0); await h.advance(3000) }
    if (cause === 'unmount') h.session.unmount()
    if (cause === 'dispose') h.dispose()
    assert.ok(h.requests[0].signal.aborted)
    gate.resolve(success('stale'))
    await settle()
    assert.equal(h.writes.length, 0)
    released(h)
  })
}

test('repeated enable and dispose cycles do not accumulate handlers or timers', async () => {
  const h = harness()
  const listeners = h.win.count() + h.doc.count()
  for (let i = 0; i < 6; i++) {
    if (i) { h.enable(); h.mount({ id: 'next' + i }) }
    assert.equal(h.win.count() + h.doc.count(), listeners)
    await h.start()
    h.audio(200)
    h.dispose()
    h.up()
    assert.equal(h.clock.count, 0)
    assert.equal(h.requests.length, 0)
    h.down()
    await h.advance(150)
    assert.equal(h.streams.length, i + 1)
  }
  released(h)
})
