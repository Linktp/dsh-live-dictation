import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { setImmediate } from 'node:timers/promises'
import assert from 'node:assert/strict'

export const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
export const settle = () => setImmediate()
export function defer() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

// Virtual wall clock. Flush promise continuations at timer boundaries.
function makeClock() {
  let now = 0, next = 0
  const timers = new Map()
  const schedule = repeat => (fn, delay = 0) => {
    timers.set(++next, { fn, at: now + delay, repeat: repeat ? delay : 0 })
    return next
  }
  const clear = id => timers.delete(id)
  return {
    api: {
      setTimeout: schedule(false), setInterval: schedule(true), clearTimeout: clear, clearInterval: clear,
      performance: { now: () => now }, Date: class extends Date { static now() { return now } },
    },
    get count() { return timers.size },
    get time() { return now },
    async advance(ms) {
      await settle()
      const end = now + ms
      while (timers.size) {
        const [id, t] = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
        if (t.at > end) break
        now = t.at
        if (t.repeat) t.at += t.repeat
        else clear(id)
        t.fn()
        await settle()
      }
      now = end
    },
  }
}

function events(extra = {}) {
  const listeners = new Map()
  return Object.assign(extra, {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn) },
    count() { return [...listeners.values()].reduce((s, set) => s + set.size, 0) },
    emit(type, props = {}) {
      const event = {
        type, target: this, currentTarget: this, preventDefault() { this.defaultPrevented = true },
        stopPropagation() { this.stopped = true }, getModifierState() { return false }, ...props,
      }
      for (const fn of [...(listeners.get(type) ?? [])]) fn(event)
      this['on' + type]?.(event)
      return event
    },
  })
}

export function makeStream() {
  const track = events({
    stopped: 0, readyState: 'live', muted: false,
    stop() { this.stopped++; this.readyState = 'ended' },
  })
  return { track, getTracks: () => [track], getAudioTracks: () => [track] }
}

function elements(tree) {
  if (!tree || typeof tree !== 'object') return []
  return [tree, ...(tree.children ?? []).flatMap(elements)]
}
const box = { width: 100, height: 30, left: 10, top: 10, right: 110, bottom: 40 }

// Minimal hooks runner. The browser QA separately uses real React and DSH's editor.
function hooks() {
  let current, index
  const depsChanged = (a, b) => !a || !b || a.length !== b.length || a.some((x, i) => x !== b[i])
  function memo(create, deps) {
    const i = index++
    if (depsChanged(current.slots[i]?.deps, deps)) current.slots[i] = { deps, value: create() }
    return current.slots[i].value
  }
  function effect(create, deps) {
    const i = index++, host = current
    if (!depsChanged(host.slots[i]?.deps, deps)) return
    host.effects.push(() => {
      host.slots[i]?.cleanup?.()
      host.slots[i] = { deps, cleanup: create() }
    })
  }
  const React = {
    useMemo: memo, useLayoutEffect: effect, useEffect: effect,
    useRef: initial => memo(() => ({ current: initial }), []),
    useState(initial) {
      const state = memo(() => ({ value: typeof initial === 'function' ? initial() : initial }), [])
      return [state.value, next => { state.value = typeof next === 'function' ? next(state.value) : next }]
    },
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
  }
  return {
    React,
    render(host, Component, props) {
      current = host
      index = 0
      const tree = Component(props)
      for (const node of elements(tree)) {
        const ref = node.props.ref
        if (ref) {
          const target = node.type === 'button' ? host.button : host.wrapper
          if (typeof ref === 'function') ref(target)
          else ref.current = target
        }
      }
      for (const run of host.effects.splice(0)) run()
      return tree
    },
  }
}

export const success = text => ({ ok: true, value: { text } })
export const defaultCatalog = {
  selection: { providerId: 'sensevoice-local', language: 'auto' },
  providers: [{ id: 'sensevoice-local', location: 'host-local', preparation: { phase: 'ready' } }],
  maxAudioBytes: 4194304, maxDurationSeconds: 120,
}
export function harness(options = {}) {
  const clock = makeClock()
  const ui = hooks()
  const requests = [], streams = [], contexts = [], writes = [], samples = []
  const storage = options.storage ?? new Map()
  const win = events({
    getComputedStyle: () => ({ display: 'flex', visibility: 'visible', opacity: '1', pointerEvents: 'auto' }),
    localStorage: {
      getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, v) },
    },
  })
  const dialog = { nodeType: 1, getBoundingClientRect: () => box }
  const doc = events({
    documentElement: { lang: options.lang || 'zh-CN' }, hidden: false,
    querySelectorAll: () => doc.modal ? [dialog] : [], hasFocus: () => true,
    querySelector: () => current?.button,
  })
  const mediaDevices = {
    async getUserMedia(constraints) {
      const stream = await (options.media ? options.media(constraints) : makeStream())
      streams.push(stream)
      return stream
    },
  }
  class AudioContext {
    constructor() {
      if (options.failAt === 'constructor') throw Error('context')
      this.state = options.resume ? 'suspended' : 'running'
      this.sampleRate = options.rate || 48000
      this.nodes = []
      this.closed = 0
      contexts.push(this)
    }
    async resume() { await options.resume(); this.state = 'running' }
    node(kind, extra = {}) {
      if (options.failAt === kind) throw Error(kind)
      const node = {
        kind, disconnected: 0, connect(to) { this.to = to; return to },
        disconnect() { this.disconnected++; if (options.throwDisconnect) throw Error('gone') },
        ...extra,
      }
      this.nodes.push(node)
      return node
    }
    createMediaStreamSource() { return this.node('source') }
    createScriptProcessor(size) { return this.processor = this.node('processor', { size }) }
    createGain() { return this.node('gain', { gain: { value: 1 } }) }
    createMediaStreamDestination() { return this.sink = this.node('sink', { stream: makeStream() }) }
    async close() { this.closed++; this.state = 'closed'; return options.close?.() }
  }
  const speech = options.noService ? null : {
    async catalog() {
      return options.catalog ? options.catalog() : { ok: true, value: { ...defaultCatalog, ...options.limits } }
    },
    async transcribe(req, signal) {
      const index = requests.length
      const entry = { ...req, signal, at: clock.time, bytes: Buffer.byteLength(req.audioBase64, 'base64') }
      requests.push(entry)
      if (options.dropAudio) delete entry.audioBase64
      if (options.transcribe) return options.transcribe(req, signal, index)
      return success('草稿' + (index + 1))
    },
  }
  let plugin, Component, current, submits = 0
  const disposers = []
  win.__ModuleLoader__ = { load(def) {
    assert.equal(def.id, 'dsh-live-dictation')
    plugin = def.factory(id => {
      assert.equal(id, 'react')
      return ui.React
    })
  } }
  const ctx = {
    remote: { speech }, get: name => name === 'remote.speech' ? speech : undefined,
    effect(fn) { disposers.push(fn()) },
    inject(_, fn) { if (speech) fn(ctx); return { dispose() {} } },
    slots: {
      inject(name, fn) { assert.equal(name, 'conversation.input.right'); fn() },
      register(meta, C) { assert.equal(meta.name, 'conversation.input.right'); Component = C },
    },
  }
  runInNewContext(options.source ?? client, {
    window: win, document: doc, navigator: { mediaDevices }, localStorage: win.localStorage,
    AudioContext, AbortController, DOMException, btoa, Uint8Array, DataView, ArrayBuffer, Float32Array,
    Int16Array, Math, Number, String, RegExp, ...clock.api, ...options.globals,
  }, { filename: 'client.js' })
  function enable() { plugin.apply(ctx) }
  function dispose() {
    for (const fn of disposers.splice(0).reverse()) fn?.()
  }

  function mount({ text = '', start = text.length, end = start, id = 'A', locked = false } = {}) {
    const s = { text, start, end, rev: 0, id, locked, phase: 'plain', slots: [], effects: [], visible: true }
    const card = {
      querySelector: selector => s.locked && selector.includes('true') ? null : editor,
      contains: node => [s.button, s.wrapper, editor].includes(node),
    }
    const dom = {
      isConnected: true, getClientRects: () => s.visible ? [box] : [],
      getBoundingClientRect: () => s.visible ? box : { width: 0, height: 0 },
      closest: selector => selector.includes('data-composer-card') ? card : null,
      contains(node) { return node === this },
    }
    const editor = {
      ...dom, isContentEditable: true,
      closest: selector => selector.includes('contenteditable') ? editor : dom.closest(selector),
      matches: selector => selector.includes('contenteditable'), focus() { doc.activeElement = editor },
    }
    s.editor = editor
    s.wrapper = { ...dom }
    s.button = {
      ...dom, closest: selector => selector.includes('data-push-to-talk') ? s.button : dom.closest(selector),
      setPointerCapture(pointerId) { s.captured = pointerId },
      hasPointerCapture(pointerId) { return s.captured === pointerId },
      releasePointerCapture() { s.captured = undefined },
    }
    const api = {
      captureInsertion() {
        if (s.gone) throw Error('gone')
        return { start: s.start, end: s.end, draftRev: s.rev }
      },
      insertText(value, span) {
        if (s.locked || s.gone || s.refuse || span.draftRev !== s.rev || span.end > s.text.length) return false
        const next = s.text.slice(0, span.start) + value + s.text.slice(span.end)
        if (next !== s.text) s.rev++
        s.text = next
        s.start = s.end = span.start + value.length
        writes.push({ id, value, ...span })
        if (options.renderOnWrite) s.render()
        return true
      },
      submit() { submits++ },
      setDraft() { assert.fail('must never replace the whole draft') },
    }
    s.api = api
    s.edit = (next, pos = next.length) => { s.rev++; s.text = next; s.start = s.end = pos }
    s.render = () => ui.render(s, Component, {
      inputActions: api, sessionId: id, locked: s.locked,
      useInput: selector => selector({ phase: s.phase, draftRev: s.rev }),
    })
    s.node = type => elements(s.render()).find(el => el.type === type)
    s.props = () => s.node('button').props
    s.status = () => s.props()['data-push-to-talk']
    s.press = (pointerId = 1, button = 0) => s.props().onPointerDown({
      preventDefault() {}, stopPropagation() {}, currentTarget: s.button, target: s.button,
      pointerId, button, isPrimary: true,
    })
    s.unmount = () => {
      for (const slot of s.slots) slot?.cleanup?.()
      s.button.isConnected = false
      s.gone = true
    }
    s.focus = () => { current = s; editor.focus() }
    s.focus()
    s.render()
    return s
  }
  enable()
  const session = mount(options.draft)
  function dispatch(type, props = {}) {
    const e = win.emit(type, { target: doc.activeElement, ...props })
    return e.stopped ? e : doc.emit(type, e)
  }
  function keyEvent(type, key, props) {
    return dispatch(type, { key, code: key === 'Alt' ? 'AltLeft' : key, ...props })
  }
  function down(key = 'Alt', props = {}) { return keyEvent('keydown', key, props) }
  function up(key = 'Alt', props = {}) { return keyEvent('keyup', key, props) }
  function feed(data) {
    const processor = contexts.at(-1)?.processor
    assert.ok(processor?.onaudioprocess, 'expected a live microphone processor')
    samples.push(data.length)
    processor.onaudioprocess({ inputBuffer: { getChannelData: () => data } })
  }
  function audio(ms, level = 0.12) { feed(new Float32Array(Math.round(ms * contexts.at(-1).sampleRate / 1000)).fill(level)) }
  async function start() { down(); await clock.advance(160); assert.equal(current.status(), 'recording') }
  return {
    doc, win, clock, session, mount, streams, contexts, samples, writes, requests, storage, ctx,
    start, down, up, dispatch, feed, audio, dispose, enable, advance: clock.advance,
    get submits() { return submits },
  }
}
