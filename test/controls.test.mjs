import test from 'node:test'
import assert from 'node:assert/strict'
import { harness, settle } from './harness.mjs'

test('AltGr, OS, modified Alt, IME, unrelated inputs, repeat and modal do not start', async () => {
  const h = harness()
  for (const [key, props] of [
    ['AltGraph', {}], ['OS', {}], ['Alt', { getModifierState: () => true }],
    ['Alt', { shiftKey: true }], ['Alt', { ctrlKey: true }], ['Alt', { metaKey: true }],
    ['Alt', { repeat: true }], ['Alt', { isComposing: true }], ['Alt', { keyCode: 229 }],
    ['Alt', { target: {} }], ['Alt', { defaultPrevented: true }], [' ', {}], ['F8', {}],
  ]) {
    h.down(key, props)
    await h.advance(180)
    assert.equal(h.session.status(), 'idle')
  }
  h.doc.modal = true
  h.down()
  await h.advance(180)
  h.doc.modal = false
  h.doc.emit('compositionstart')
  h.down()
  await h.advance(180)
  h.doc.emit('compositionend')
  assert.equal(h.streams.length, 0)
  await h.start()
  h.up()
  assert.equal(h.requests.length, 0)
})

test('fast chord avoids mic access, repeat does not reopen, release must match the physical key', async () => {
  const h = harness()
  h.down()
  await h.advance(60)
  h.down('Tab')
  await h.advance(100)
  assert.equal(h.streams.length, 0)
  await h.start()
  h.down('Alt', { repeat: true })
  h.up('Alt', { code: 'AltRight' })
  assert.equal(h.session.status(), 'recording')
  h.audio(700)
  await h.advance(220)
  assert.ok(h.session.text)
  h.down('x')
  assert.equal(h.session.text, '')
  assert.equal(h.streams.length, 1)
  assert.equal(h.session.status(), 'idle')
})

test('pointer capture routes release by id, rejects right click and never double-finalizes', async () => {
  const h = harness()
  h.session.press(1, 2)
  await settle()
  assert.equal(h.streams.length, 0)
  h.session.press(7)
  await settle()
  assert.equal(h.session.captured, 7)
  h.audio(500)
  h.dispatch('pointerup', { pointerId: 8 })
  assert.equal(h.session.status(), 'recording')
  h.dispatch('pointerup', { pointerId: 7, target: {} })
  h.dispatch('lostpointercapture', { pointerId: 7 })
  h.dispatch('pointerup', { pointerId: 7 })
  await settle()
  assert.equal(h.session.text, '草稿1')
  assert.equal(h.requests.length, 1)
  assert.equal(h.session.captured, undefined)
})

for (const event of ['pointercancel', 'lostpointercapture', 'Escape']) {
  test(event + ' withdraws the pointer draft', async () => {
    const h = harness({ draft: { text: 'original' } })
    h.session.press()
    await settle()
    h.audio(750)
    await h.advance(220)
    assert.equal(h.session.text, 'original草稿1')
    if (event === 'Escape') h.down(event)
    else h.dispatch(event, { pointerId: 1 })
    assert.equal(h.session.text, 'original')
    assert.equal(h.streams[0].track.stopped, 1)
    assert.equal(h.requests.length, 1)
  })
}

test('F8/F9, off, keyboard-accessible button and storage recovery', async () => {
  const storage = new Map()
  const h = harness({ storage })
  const choose = key => h.session.node('select').props.onChange({ target: { value: key } })
  for (const key of ['F8', 'F9']) {
    choose(key)
    h.down()
    await h.advance(180)
    assert.equal(h.session.status(), 'idle')
    h.down(key)
    await settle()
    h.audio(300)
    h.up(key)
    await settle()
  }
  choose('off')
  assert.equal(h.requests.length, 2)
  const next = harness({ storage })
  next.down()
  await next.advance(180)
  assert.equal(next.streams.length, 0)
  next.down(' ', { target: next.session.button })
  await settle()
  next.audio(300)
  next.up(' ')
  await settle()
  assert.equal(next.requests.length, 1)
  const broken = harness({ storage: { get() { throw Error() }, set() { throw Error() } } })
  broken.session.node('select').props.onChange({ target: { value: 'F8' } })
  assert.match(broken.session.props().title, /本次/)
  broken.down('F8')
  await settle()
  assert.equal(broken.session.status(), 'recording')
  broken.dispose()
})

test('beforeinput during a hold immediately stops the writer and preserves typed text', async () => {
  const h = harness()
  await h.start()
  h.audio(600)
  await h.advance(400)
  h.dispatch('beforeinput')
  h.session.edit('我的修改' + h.session.text)
  h.up()
  await settle()
  assert.equal(h.session.text, '我的修改草稿1')
  assert.equal(h.requests.length, 1)
  assert.equal(h.submits, 0)
})
