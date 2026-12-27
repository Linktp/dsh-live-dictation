import test from 'node:test'
import assert from 'node:assert/strict'
import { harness, defer, settle, success } from './harness.mjs'

test('near the recording cap the final takes priority over a slow preview', async () => {
  const gate = defer()
  const h = harness({ limits: { maxDurationSeconds: 5 }, transcribe: (_, __, i) => i ? success('final') : gate.promise })
  await h.start()
  h.audio(550)
  await h.advance(300)
  assert.equal(h.requests.length, 1)
  await h.advance(1800)
  gate.resolve(success('partial'))
  await settle()
  h.audio(2850)
  await h.advance(260)
  // 1.6 s left, shorter than the preceding call. Don't start another preview.
  assert.equal(h.requests.length, 1)
  assert.equal(h.session.text, 'partial')
  h.audio(1600)
  await settle()
  assert.equal(h.requests.length, 2)
  assert.equal(h.session.text, 'final')
  assert.equal(h.streams[0].track.stopped, 1)
})

test('a completed preview may rescue a failed final while the microphone is already closed', async () => {
  const gate = defer()
  const h = harness({ transcribe: (_, __, i) => i ? { ok: false } : gate.promise })
  await h.start()
  h.audio(500)
  await h.advance(300)
  h.up()
  assert.equal(h.streams[0].track.stopped, 1)
  assert.equal(h.requests.length, 1)
  gate.resolve(success('有用的预览'))
  await settle()
  assert.equal(h.session.text, '有用的预览')
  assert.match(h.session.props().title, /保留/)
})

test('Alt+Enter neither sends nor leaves a recording running', async () => {
  const h = harness({ draft: { text: 'keep' } })
  await h.start()
  h.audio(650)
  await h.advance(250)
  const event = h.down('Enter', { altKey: true })
  assert.ok(event.defaultPrevented && event.stopped)
  assert.equal(h.session.text, 'keep')
  assert.equal(h.session.status(), 'idle')
  assert.equal(h.streams[0].track.stopped, 1)
  assert.equal(h.submits, 0)
})

test('turning on native voice controls or a modal blocks further writes', async () => {
  for (const state of ['modal', 'hidden']) {
    const h = harness()
    await h.start()
    h.audio(600)
    if (state === 'modal') h.doc.modal = true
    else h.session.visible = false
    await h.advance(300)
    assert.equal(h.requests.length, 0)
    assert.equal(h.streams[0].track.stopped, 1)
    assert.equal(h.session.status(), 'idle')
  }
})
