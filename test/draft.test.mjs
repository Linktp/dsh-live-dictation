import test from 'node:test'
import assert from 'node:assert/strict'
import { harness, defer, settle, success } from './harness.mjs'

async function partial(h) {
  await h.start()
  h.audio(750)
  await h.advance(400)
  assert.equal(h.requests.length, 1)
}

test('Alt refines the entire phrase in place, keeps selection content, never sends', async () => {
  const words = ['今 天', '今天 的 天气， ，', '今天 的 天气。 很 好！']
  const h = harness({
    draft: { text: '前文原选区📎', start: 2, end: 5 }, renderOnWrite: true,
    transcribe: (req, signal, i) => success(words[i]),
  })
  await partial(h)
  assert.equal(h.session.text, '前文今天原选区📎')
  h.audio(1400)
  await h.advance(300)
  assert.equal(h.session.text, '前文今天的天气，原选区📎')
  h.up()
  await settle()
  assert.equal(h.session.text, '前文今天的天气很好！原选区📎')
  assert.deepEqual(h.writes.map(w => [w.start, w.end, w.draftRev]), [[2, 2, 0], [2, 4, 1], [2, 8, 2]])
  assert.equal(h.session.status(), 'idle')
  assert.equal(h.submits, 0)
})

test('anchor belongs to keydown even if the caret moves before first recognition', async () => {
  const h = harness({ draft: { text: '左侧右侧', start: 2 } })
  h.down()
  h.session.start = h.session.end = 0
  await h.advance(200)
  h.audio(900)
  h.up()
  await settle()
  assert.equal(h.session.text, '左侧草稿1右侧')
})

for (const when of ['before preview', 'during preview', 'before final', 'on Escape']) {
  test('manual edits win ' + when, async () => {
    const late = defer()
    const h = harness({
      draft: { text: 'draft' },
      transcribe: (req, signal, i) => i === 0 && when !== 'before preview' ? success('第一版') : late.promise,
    })
    await partial(h)
    if (when === 'during preview') { h.audio(1500); await h.advance(350) }
    if (when === 'before final') { h.up(); await settle() }
    const text = '✍用户编辑' + h.session.text
    h.session.edit(text)
    if (when === 'on Escape') h.down('Escape')
    late.resolve(success('迟到的结果'))
    await settle()
    h.up()
    await settle()
    assert.equal(h.session.text, text)
    assert.equal(h.session.status(), 'idle')
    assert.equal(h.streams[0].track.stopped, 1)
    assert.equal(h.submits, 0)
  })
}

test('a refused span never falls back to the current cursor', async () => {
  const h = harness()
  await partial(h)
  const insert = h.session.api.insertText
  let attempts = 0
  h.session.api.insertText = (...args) => ++attempts !== 1 && insert(...args)
  h.up()
  await settle()
  assert.equal(h.session.text, '草稿1')
  assert.equal(attempts, 1)
  assert.match(h.session.props().title, /输入框|草稿/)
})

test('Esc withdraws only the verified partial, including when final is pending', async () => {
  const late = defer()
  const h = harness({ draft: { text: 'before🙂after', start: 6 }, transcribe: (_, __, i) => i ? late.promise : success('😀试\uFFFC试') })
  await partial(h)
  assert.equal(h.session.text, 'before😀试试🙂after')
  h.up()
  await settle()
  assert.ok(h.down('Escape').defaultPrevented)
  assert.equal(h.session.text, 'before🙂after')
  assert.match(h.session.props().title, /取消/)
  assert.ok(h.requests[1].signal.aborted)
  late.resolve(success('late'))
  await settle()
  assert.equal(h.session.text, 'before🙂after')
  assert.equal(h.submits, 0)
})

test('a new keydown cannot steal a pending final and Enter cannot submit it', async () => {
  const late = defer()
  const h = harness({ transcribe: () => late.promise })
  await h.start()
  h.audio(300)
  h.up()
  await settle()
  assert.equal(h.streams[0].track.stopped, 1)
  h.down()
  await h.advance(300)
  assert.equal(h.streams.length, 1)
  assert.ok(h.down('Enter').defaultPrevented)
  late.resolve(success('complete'))
  await settle()
  assert.equal(h.session.text, 'complete')
  assert.equal(h.session.status(), 'idle')
  h.up()
  assert.equal(h.submits, 0)
})

test('final handoff bounds a stuck preview, ignores its late reply, then permits next hold', async () => {
  const late = defer()
  const h = harness({ transcribe: (req, signal, i) => i ? success('定稿' + i) : late.promise })
  await partial(h)
  h.audio(100)
  h.up()
  assert.equal(h.streams[0].track.stopped, 1)
  await h.advance(3000)
  assert.equal(h.session.text, '定稿1')
  assert.ok(h.requests[0].signal.aborted)
  await h.start()
  late.resolve(success('迟到'))
  await settle()
  assert.equal(h.session.status(), 'recording')
  assert.equal(h.session.text, '定稿1')
  h.audio(500)
  h.up()
  await settle()
  assert.equal(h.session.text, '定稿1定稿2')
})

for (const response of ['empty', 'error', 'timeout']) {
  test('final ' + response + ' preserves latest draft with feedback', async () => {
    const late = defer()
    const h = harness({ transcribe: (_, __, i) => !i ? success('已有') : response === 'timeout' ? late.promise :
      response === 'empty' ? success(' ') : { ok: false, error: { message: 'private diagnostic' } } })
    await partial(h)
    h.up()
    await settle()
    if (response === 'timeout') await h.advance(30010)
    assert.equal(h.session.status(), 'idle')
    assert.equal(h.session.text, '已有')
    assert.match(h.session.props().title, /保留/)
    assert.doesNotMatch(h.session.props().title, /private diagnostic/)
    if (response === 'timeout') assert.ok(h.requests[1].signal.aborted)
    late.resolve(success('too late'))
    await settle()
    assert.equal(h.session.text, '已有')
  })
}

test('switching session, freezing or losing editor during final stops all delayed writes', async t => {
  for (const action of ['unmount', 'locked', 'sending', 'hidden', 'gone']) {
    await t.test(action, async () => {
      const late = defer()
      const h = harness({ transcribe: () => late.promise })
      await h.start()
      h.audio(400)
      h.up()
      await settle()
      const s = h.session
      if (action === 'unmount') s.unmount()
      if (action === 'locked') { s.locked = true; s.render() }
      if (action === 'sending') { s.phase = 'sending'; s.render() }
      if (action === 'hidden') s.visible = false
      if (action === 'gone') s.gone = true
      const other = h.mount({ id: 'B', text: 'other' })
      late.resolve(success('late'))
      await settle()
      assert.equal(s.text, '')
      assert.equal(other.text, 'other')
      assert.equal(h.writes.length, 0)
    })
  }
})

test('two simultaneous composers route the shortcut by focused card', async () => {
  const h = harness()
  const b = h.mount({ id: 'B', text: 'B' })
  h.session.focus()
  await partial(h)
  h.up()
  await settle()
  assert.equal(h.session.text, '草稿2')
  assert.equal(b.text, 'B')
  assert.equal(h.submits, 0)
})
