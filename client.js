/** DSH Web client module. No build step or external speech client. */
window.__ModuleLoader__.load({
  id: 'dsh-live-dictation',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const RATE = 16000
    const MAX_SAMPLES = 60 * RATE
    const TAIL = 2400 // 150 ms silence on release, within the Host's limits
    const MIN_SAMPLES = 2400
    const TICK = 200
    const HOTKEYS = ['Alt', 'F8', 'F9', 'off']
    const PREF = 'dsh-live-dictation.hotkey'
    const EDITOR = '[contenteditable="true"],[contenteditable="plaintext-only"]'
    const CARD = '[data-composer-card]'
    const BUSY = new Set(['adjudicating', 'submitting', 'sending'])

    const zh = {
      hint: '按住麦克风或快捷键说话，松开定稿，Esc 取消',
      shortcut: '听写快捷键（仅在会话输入框内生效）', off: '仅按钮', mouse: '按住',
      starting: '正在打开麦克风…', recording: '正在听', cloud: '云端', finishing: '正在定稿…',
      waiting: '识别较慢，仍在录音', preparing: '请先在语音输入设置中准备好模型',
      unavailable: '请检查麦克风或关闭占用它的应用', denied: '请在系统或浏览器中允许麦克风权限',
      lost: '麦克风已断开或停止响应', noService: '请在 DSH 设置中启用可用的语音服务',
      limit: '已到录音上限，正在定稿…', tooSmall: '语音服务的录音上限过小',
      busy: '请先激活可编辑的会话输入框', conflict: '草稿已变化，已停止改写',
      cancelled: '已取消', interrupted: '听写已中断', empty: '没有识别到语音',
      failed: '定稿失败，请检查语音服务', timeout: '语音服务响应超时',
      kept: '已保留上次识别的草稿', short: '请按住说话', temporary: '设置仅本次生效',
    }
    const en = {
      hint: 'Hold the microphone or shortcut to speak. Release to finish. Esc cancels.',
      shortcut: 'Dictation shortcut in the composer', off: 'Button only', mouse: 'Hold',
      starting: 'Opening mic…', recording: 'Listening', cloud: 'Cloud', finishing: 'Finishing…',
      waiting: 'Slow recognition. Still recording.', preparing: 'Prepare the model in Voice Input settings first.',
      unavailable: 'Check your microphone or close apps using it.', denied: 'Allow microphone access in the browser or OS.',
      lost: 'Microphone disconnected or stalled.', noService: 'Enable a speech provider in DSH settings.',
      limit: 'Time limit reached. Finishing…', tooSmall: 'Speech service recording limit is too small.',
      busy: 'Focus an editable composer first.', conflict: 'Draft changed. Dictation stopped.',
      cancelled: 'Cancelled', interrupted: 'Dictation interrupted', empty: 'No speech detected.',
      failed: 'Final pass failed. Check Voice Input.', timeout: 'Speech service timed out.',
      kept: 'Last draft kept.', short: 'Hold to speak', temporary: 'Setting applies to this session only.',
    }
    function labels() {
      return /^zh/i.test(document.documentElement.lang || navigator.language || '') ? zh : en
    }

    function base64(bytes) {
      if (typeof bytes.toBase64 === 'function') return bytes.toBase64()
      const parts = []
      for (let i = 0; i < bytes.length; i += 8192) {
        parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)))
      }
      return btoa(parts.join(''))
    }

    /**
     * Quantize each sample once. A pass rewrites just the RIFF lengths before
     * synchronously encoding a view. The unused capacity doubles as zero padding.
     */
    class Wave {
      constructor(inputRate, catalog) {
        const { maxDurationSeconds = 120, maxAudioBytes = Infinity } = catalog
        this.limit = Math.min(MAX_SAMPLES, Math.floor(maxDurationSeconds * RATE), Math.floor((maxAudioBytes - 44) / 2))
        if (!(this.limit >= MIN_SAMPLES)) throw new Error('tooSmall')
        if (!Number.isFinite(inputRate) || inputRate <= 0) throw new Error('unavailable')
        this.tail = Math.min(MAX_SAMPLES + TAIL, Math.floor(maxDurationSeconds * RATE), Math.floor((maxAudioBytes - 44) / 2))
        this.inputRate = this.remaining = inputRate
        this.sum = this.count = this.peak = 0
        this.grow(Math.min(4 * RATE, this.tail))
        const header = this.view
        for (const [pos, tag] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) {
          for (let i = 0; i < tag.length; i++) header.setUint8(pos + i, tag.charCodeAt(i))
        }
        header.setUint32(16, 16, true)
        header.setUint16(20, 1, true)
        header.setUint16(22, 1, true)
        header.setUint32(24, RATE, true)
        header.setUint32(28, RATE * 2, true)
        header.setUint16(32, 2, true)
        header.setUint16(34, 16, true)
      }

      grow(samples) {
        const bytes = new Uint8Array(44 + samples * 2)
        if (this.bytes) bytes.set(this.bytes)
        this.bytes = bytes
        this.view = new DataView(bytes.buffer)
        this.capacity = samples
      }

      // Integer overlap weights carry fractional sample boundaries across callbacks.
      push(data) {
        let peak = 0
        for (let i = 0; i < data.length && this.count < this.limit; i++) {
          const value = data[i]
          peak = Math.max(peak, Math.abs(value))
          let left = RATE
          while (left > 0 && this.count < this.limit) {
            const weight = Math.min(left, this.remaining)
            this.sum += value * weight
            left -= weight
            this.remaining -= weight
            if (this.remaining > 0) break
            if (this.count === this.capacity) this.grow(Math.min(this.tail, this.capacity * 2))
            const v = Math.max(-1, Math.min(1, this.sum / this.inputRate))
            this.view.setInt16(44 + this.count * 2, Math.round(v * (v < 0 ? 32768 : 32767)), true)
            this.count++
            this.sum = 0
            this.remaining = this.inputRate
          }
        }
        this.peak = Math.max(this.peak, peak)
      }

      encode(final) {
        const n = Math.min(this.tail, this.count + (final ? TAIL : 0))
        if (n > this.capacity) this.grow(n)
        this.view.setUint32(4, 36 + n * 2, true)
        this.view.setUint32(40, n * 2, true)
        return base64(this.bytes.subarray(0, 44 + n * 2))
      }
    }

    /**
     * Characters that cannot start a Chinese sentence. The recognizer punctuates every
     * pause as a sentence break, so a full stop in front of one of these is an artifact
     * of a mid-sentence breath, not a real boundary.
     */
    const CONTINUATION = '的地得着过吗呢吧呀嘛哈了是和与跟及或也就都还又而却被把给对向从于太很更最会能'
    /** One-syllable hesitation the recognizer keeps between two breaks. */
    const FILLERS = '嗯啊呃唔哦诶唉'
    const CJK_RANGE = '\\u3000-\\u303f\\u4e00-\\u9fff\\uff00-\\uffef'

    /** Normalize model output for inline insertion: spacing and punctuation repair. */
    function tidy(text) {
      let out = String(text || '').replace(/[\uE100-\uE11D\uFFFC]/gu, '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
      if (!out) return ''
      // Chinese text carries no spaces inside a run of characters and none around its
      // punctuation; spaces only belong between Latin words or next to Latin words.
      out = out.replace(new RegExp(`([${CJK_RANGE}]) +(?=[${CJK_RANGE}])`, 'g'), '$1')
      out = out.replace(/([，。！？；：、）】」』]) +/g, '$1')
      out = out.replace(/ +([，。！？；：、])/g, '$1')
      // A breath pause must not split a sentence in two.
      out = out.replace(new RegExp(`([。！？])\\s*(?=[${CONTINUATION}])`, 'g'), '')
      // Drop a hesitation syllable the model heard between two breaks.
      out = out.replace(new RegExp(`([。！？])\\s*[，、]?\\s*[${FILLERS}][，、]\\s*`, 'g'), '$1')
      // One mark where the model doubled it, and prefer the stronger of the two.
      out = out.replace(/([，。！？；：])\s*\1+/g, '$1')
      out = out.replace(/[，、]\s*([。！？])/g, '$1')
      out = out.replace(/([。！？])\s*[，、]\s*/g, '$1')
      out = out.replace(/^[\s，。！？；：、]+/, '')
      return out.replace(/\s+$/, '')
    }

    function safely(fn) {
      try { return fn() } catch { return undefined }
    }

    function stopTracks(stream) {
      for (const track of stream?.getTracks() ?? []) safely(() => track.stop())
    }

    /** Do not await close(): the microphone must be off even if Web Audio hangs. */
    function closeCapture(r) {
      clearInterval(r.tick)
      clearTimeout(r.startTimer)
      clearTimeout(r.holdTimer)
      clearTimeout(r.deadline)
      if (r.processor) r.processor.onaudioprocess = null
      for (const track of r.stream?.getTracks() ?? []) track.onended = null
      for (const node of [r.source, r.processor, r.gain, r.sink]) safely(() => node?.disconnect())
      stopTracks(r.stream)
      stopTracks(r.sink?.stream)
      if (r.context) safely(() => Promise.resolve(r.context.close()).catch(() => {}))
      r.stream = r.sink = r.source = r.processor = r.gain = r.context = null
    }

    function service(ctx) {
      return safely(() => ctx.get('remote.speech')) || safely(() => ctx.remote.speech)
        || safely(() => ctx.get('remote').speech)
    }

    function checkCatalog(result) {
      if (!result?.ok || !result.value) throw new Error('noService')
      const catalog = result.value
      if (Array.isArray(catalog.providers)) {
        const selected = catalog.providers.find(p => p.id === catalog.selection?.providerId)
        if (!selected) throw new Error('noService')
        const phase = selected.preparation?.phase
        if (phase && !['ready', 'standby', 'waking'].includes(phase)) {
          throw new Error(phase === 'unavailable' ? 'noService' : 'preparing')
        }
        return { ...catalog, cloud: selected.location === 'cloud' }
      }
      return catalog
    }

    function dialogOpen() {
      for (const node of document.querySelectorAll('[role="dialog"],[aria-modal="true"],dialog[open]')) {
        const style = window.getComputedStyle(node)
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue
        const rect = node.getBoundingClientRect()
        if (rect.width && rect.height) return true
      }
      return false
    }

    function visible(owner) {
      const button = owner.button.current
      return button?.isConnected && button.getClientRects().length && !document.hidden
    }

    function writable(owner) {
      if (owner.locked || !visible(owner)) return false
      const card = owner.button.current.closest(CARD)
      return !card || Boolean(card.querySelector(EDITOR))
    }

    /** The Host updates its content revision synchronously after a successful edit.
     * Never borrow a fresh revision for an old range or retry at a new caret. */
    function hasRevision(r) {
      return safely(() => r.owner.api.captureInsertion().draftRev === r.span.draftRev)
    }

    function replace(r, text) {
      if (!writable(r.owner) || !hasRevision(r)) return false
      if (text === r.partial) return true
      r.writing = true
      try {
        const api = r.owner.api
        if (!api.insertText(text, { ...r.span })) return false
        const { draftRev } = api.captureInsertion()
        if (draftRev !== r.span.draftRev + 1) return false
        r.span = { start: r.span.start, end: r.span.start + text.length, draftRev }
        r.partial = text
        return true
      } catch {
        return false
      } finally {
        r.writing = false
      }
    }

    // One lifetime per plugin application. Runs keep ownership through finalization.
    function controller(ctx) {
      const owners = new Set()
      let run = null, injected, composing = false
      let hotkey = safely(() => window.localStorage.getItem(PREF))
      if (!HOTKEYS.includes(hotkey)) hotkey = 'Alt'

      function show(owner, state) {
        clearTimeout(owner.noticeTimer)
        if (!owners.has(owner)) return
        const view = { phase: 'idle', ...state }
        owner.update(view)
        if (view.phase === 'idle' && view.code) {
          owner.noticeTimer = setTimeout(() => owner.update({ phase: 'idle' }), 4800)
        }
      }

      function end(r, code, withdraw = false) {
        if (run !== r) return
        run = null
        clearTimeout(r.handoff)
        r.job?.abort()
        closeCapture(r)
        r.wave = null
        if (withdraw && r.partial && !replace(r, '')) code = 'conflict'
        const button = r.owner.button.current
        if (r.pointer != null && button?.hasPointerCapture?.(r.pointer)) {
          safely(() => button.releasePointerCapture(r.pointer))
        }
        show(r.owner, { code, kept: Boolean(r.partial && code && code !== 'conflict') })
      }

      function valid(r) {
        if (run !== r) return false
        if (!writable(r.owner) || dialogOpen()) end(r, 'interrupted')
        else if (!hasRevision(r)) end(r, 'conflict')
        return run === r
      }

      async function recognize(r, final) {
        const job = new AbortController()
        r.job = job
        const deadline = setTimeout(() => job.abort(), final ? 30000 : 12000)
        try {
          const selection = r.catalog.selection || {}
          const request = {
            audioBase64: r.wave.encode(final),
            providerId: selection.providerId,
            language: selection.language,
          }
          // Bound even a transport that ignores AbortSignal. Never show raw server errors.
          const aborted = new Promise((_, reject) => {
            job.signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true })
          })
          const result = await Promise.race([r.remote.transcribe(request, job.signal), aborted])
          if (!result?.ok) throw new Error('failed')
          return tidy(result.value?.text)
        } finally {
          clearTimeout(deadline)
          if (r.job === job) r.job = null
        }
      }

      async function preview(r) {
        const started = performance.now()
        try {
          const text = await recognize(r, false)
          if (!valid(r)) return
          r.slow = false
          if (text && !replace(r, text)) end(r, 'conflict')
        } catch {
          r.slow = true
        } finally {
          r.latency = performance.now() - started
          r.pending = null
        }
      }

      function tick(r) {
        if (r.phase !== 'recording' || !valid(r)) return
        if (performance.now() - r.lastAudio > 2500) return end(r, 'lost')
        const wave = r.wave
        const seconds = wave.count / RATE
        show(r.owner, {
          phase: 'recording', code: r.slow ? 'waiting' : 'recording',
          seconds: Math.floor(seconds), peak: wave.peak, cloud: r.catalog.cloud,
        })
        wave.peak = 0
        if (r.pending || seconds < 0.35) return
        // Avoid making the final wait for a preview unlikely to finish before the cap.
        // For short recordings still offer an early first result.
        const remainingMs = (wave.limit - wave.count) * 1000 / RATE
        if (r.lastPass && remainingMs <= Math.min(3500, Math.max(1200, r.latency + TICK))) return
        // Start with short feedback cycles. Keep at most one full-prefix pass in flight.
        const interval = Math.max(1200, Math.min(4000, seconds * 250), Math.min(6000, r.latency * 1.5))
        if (r.lastPass && (wave.count - r.lastPass) * 1000 < RATE * interval) return
        r.lastPass = wave.count
        r.pending = preview(r)
      }

      async function finish(r, limit = false) {
        if (run !== r || r.phase === 'finishing') return
        if (r.phase !== 'recording' || r.wave.count < MIN_SAMPLES) return end(r, 'short')
        r.phase = 'finishing'
        closeCapture(r)
        if (!valid(r)) return
        show(r.owner, { phase: 'finishing', code: limit ? 'limit' : 'finishing', cloud: r.catalog.cloud })
        if (r.pending) {
          // Cancelling active local inference can restart the Host's recognizer.
          // Drain a useful result briefly, then prioritize the padded final pass.
          r.handoff = setTimeout(() => r.job?.abort(), 1500)
          await r.pending
          clearTimeout(r.handoff)
          if (!valid(r)) return
        }
        try {
          const text = await recognize(r, true)
          if (!valid(r)) return
          if (!text) return end(r, 'empty')
          end(r, replace(r, text) ? undefined : 'conflict')
        } catch (error) {
          end(r, error?.message === 'timeout' ? 'timeout' : 'failed')
        }
      }

      async function boot(r) {
        if (!valid(r)) return
        let failure = 'noService'
        try {
          r.catalog = checkCatalog(await r.remote.catalog())
          if (!valid(r)) return
          failure = 'unavailable'
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
            video: false,
          })
          if (run !== r) return stopTracks(stream)
          r.stream = stream
          const tracks = stream.getAudioTracks()
          if (!tracks.length || tracks.some(t => t.readyState === 'ended')) return end(r, 'lost')
          for (const track of tracks) track.onended = () => end(r, 'lost')
          const context = r.context = new AudioContext()
          if (context.state === 'suspended') await context.resume()
          if (!valid(r)) return
          if (context.state !== 'running') return end(r, 'unavailable')
          r.wave = new Wave(context.sampleRate, r.catalog)
          r.source = context.createMediaStreamSource(stream)
          r.processor = context.createScriptProcessor(2048, 1, 1)
          r.gain = context.createGain()
          r.gain.gain.value = 0
          // Silent stream sink, never the speakers. Keep browser echo cancellation enabled.
          r.sink = context.createMediaStreamDestination()
          r.processor.onaudioprocess = event => {
            if (run !== r || r.phase !== 'recording') return
            try {
              if (!tracks.some(t => t.muted)) r.lastAudio = performance.now()
              r.wave.push(event.inputBuffer.getChannelData(0))
              if (r.wave.count >= r.wave.limit) void finish(r, true)
            } catch { end(r, 'lost') }
          }
          r.source.connect(r.processor)
          r.processor.connect(r.gain)
          r.gain.connect(r.sink)
          clearTimeout(r.startTimer)
          r.phase = 'recording'
          r.lastAudio = performance.now()
          r.deadline = setTimeout(() => { void finish(r, true) }, 1000 * r.wave.limit / RATE)
          r.tick = setInterval(() => tick(r), TICK)
          show(r.owner, { phase: 'recording', code: 'recording', cloud: r.catalog.cloud })
        } catch (error) {
          if (['NotAllowedError', 'SecurityError'].includes(error?.name)) failure = 'denied'
          if (['preparing', 'tooSmall'].includes(error?.message)) failure = error.message
          end(r, failure)
        }
      }

      function begin(owner, trigger) {
        if (run || !owners.has(owner) || composing || dialogOpen()) return
        if (!writable(owner)) return show(owner, { code: 'busy' })
        const remote = injected || service(ctx)
        if (!remote) return show(owner, { code: 'noService' })
        const span = safely(() => owner.api.captureInsertion())
        if (!Number.isSafeInteger(span?.start) || !Number.isSafeInteger(span.draftRev)) {
          return show(owner, { code: 'busy' })
        }
        const r = run = {
          owner, remote, ...trigger, span: { start: span.start, end: span.start, draftRev: span.draftRev },
          partial: '', phase: 'starting', lastPass: 0, latency: 0,
        }
        show(owner, { phase: 'starting', code: 'starting' })
        r.startTimer = setTimeout(() => end(r, 'timeout'), 20000)
        // A brief chord window avoids opening the mic for Alt+Tab and menu shortcuts.
        if (r.key === 'Alt') r.holdTimer = setTimeout(() => { void boot(r) }, 110)
        else void boot(r)
      }

      function interrupt() {
        composing = false
        if (run) end(run, 'interrupted')
      }

      function targetedOwner(event) {
        const target = event.target
        const editor = target?.closest?.(EDITOR)
        for (const owner of owners) {
          if (!visible(owner)) continue
          const button = owner.button.current
          if (button === target) return owner
          if (!editor) continue
          const card = button.closest(CARD)
          if (card ? card.contains(editor) : owners.size === 1) return owner
        }
      }

      function consume(event) {
        event.preventDefault()
        event.stopPropagation()
      }

      function keydown(event) {
        const key = event.key
        if (run && key === 'Escape') {
          consume(event)
          return end(run, 'cancelled', true)
        }
        if (composing || event.isComposing || event.keyCode === 229 || key === 'Process') return
        if (run) {
          if (key === 'Enter') {
            consume(event)
            if (run.phase !== 'finishing' && run.key) end(run, 'cancelled', true)
            return
          }
          if (key === run.key) { if (event.repeat) consume(event); return }
          if (run.phase !== 'finishing' && run.key) end(run, 'cancelled', true)
          return
        }
        if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.shiftKey ||
            (event.altKey && key !== 'Alt') || event.getModifierState?.('AltGraph')) return
        if (key !== ' ' && (hotkey === 'off' || key !== hotkey)) return
        const owner = targetedOwner(event)
        if (!owner || (key === ' ' && event.target !== owner.button.current) || dialogOpen()) return
        consume(event)
        begin(owner, { key, code: event.code })
      }

      function keyup(event) {
        if (!run?.key || run.phase === 'finishing') return
        if (event.code && run.code ? event.code !== run.code : event.key !== run.key) return
        consume(event)
        void finish(run)
      }

      function pointerDown(owner, event) {
        if (run || event.button !== 0 || event.isPrimary === false) return
        event.preventDefault()
        begin(owner, { pointer: event.pointerId })
        if (run?.owner === owner) safely(() => owner.button.current.setPointerCapture(event.pointerId))
      }

      function pointerEnd(event) {
        if (run?.pointer == null || event.pointerId !== run.pointer || run.phase === 'finishing') return
        if (event.type === 'pointerup') void finish(run)
        else end(run, 'cancelled', true)
      }

      function listen() {
        const bindings = [
          [window, 'keydown', keydown], [window, 'keyup', keyup],
          [window, 'pointerup', pointerEnd], [window, 'pointercancel', pointerEnd],
          [window, 'lostpointercapture', pointerEnd],
          [window, 'blur', interrupt], [window, 'pagehide', interrupt],
          [document, 'freeze', interrupt], [document, 'visibilitychange', () => { if (document.hidden) interrupt() }],
          [document, 'focusin', event => { if (run && targetedOwner(event) !== run.owner) interrupt() }],
          [document, 'compositionstart', () => { interrupt(); composing = true }],
          [document, 'compositionend', () => { composing = false }],
          [document, 'beforeinput', () => { if (run && !run.writing) end(run, 'conflict') }],
        ]
        for (const [node, type, fn] of bindings) node.addEventListener(type, fn, true)
        return () => {
          for (const [node, type, fn] of bindings) node.removeEventListener(type, fn, true)
          owners.forEach(owner => clearTimeout(owner.noticeTimer))
          owners.clear()
          interrupt()
        }
      }

      function attach(owner) {
        owners.add(owner)
        // React may reuse the indicator instance for a different session.
        owner.update({ phase: 'idle' })
        owner.setHotkey(hotkey)
        return () => {
          owners.delete(owner)
          clearTimeout(owner.noticeTimer)
          if (run?.owner === owner) interrupt()
        }
      }

      function changed(owner, locked) {
        owner.locked = locked
        if (run?.owner === owner && !run.writing) valid(run)
      }

      function choose(owner, key) {
        if (run || !HOTKEYS.includes(key)) return
        hotkey = key
        for (const item of owners) item.setHotkey(key)
        try { window.localStorage.setItem(PREF, key) } catch { show(owner, { code: 'temporary' }) }
      }

      function connect() {
        // Some Host versions gate the speech namespace behind explicit injection.
        const scope = safely(() => ctx.inject(['remote.speech'], inner => {
          const ref = service(inner)
          injected = ref
          inner.effect?.(() => () => {
            if (injected === ref) injected = null
            if (run && run.remote === ref) end(run, 'noService')
          })
        }))
        return () => { injected = null; safely(() => scope?.dispose()) }
      }

      return { attach, changed, choose, pointerDown, connect, listen }
    }

    const MIC = 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v3'
    function indicator(flow) {
      return function Indicator(props) {
        const [state, update] = React.useState({ phase: 'idle' })
        const [key, setHotkey] = React.useState('Alt')
        const button = React.useRef(null)
        const owner = React.useMemo(() => ({
          api: props.inputActions, button, update, setHotkey,
        }), [props.inputActions, props.sessionId])
        const inputPhase = props.useInput?.(s => s?.phase)
        React.useLayoutEffect(() => flow.attach(owner), [owner])
        React.useLayoutEffect(() => flow.changed(owner, props.locked || BUSY.has(inputPhase)))

        const t = labels()
        const recording = state.phase === 'recording'
        const active = state.phase !== 'idle'
        const error = !active && state.code && !['cancelled', 'short'].includes(state.code)
        const color = error ? 'var(--dsw-alias-state-error-primary, #ce4545)'
          : active ? 'var(--dsw-alias-brand-primary, #4d6bfe)'
            : 'var(--dsw-alias-label-secondary, #808080)'
        const border = 'var(--dsw-alias-border-l1, #aaa8)'
        const title = [state.code ? t[state.code] : t.hint, state.kept && t.kept].filter(Boolean).join(' · ')
        const label = state.code ? [state.cloud && t.cloud, title, recording && ((state.seconds || 0) + 's')].filter(Boolean).join(' · ')
          : key === 'off' ? t.mouse : key
        const common = {
          display: 'inline-flex', alignItems: 'center', font: 'inherit', fontSize: 12,
          background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer',
        }
        return h('span', {
          style: {
            ...common, color, border: '1px solid ' + (active || error ? color : border),
            borderRadius: 99, pointerEvents: 'auto', maxWidth: 'min(260px, 42vw)',
            background: active ? 'color-mix(in srgb, currentColor 9%, transparent)' : 'transparent',
          },
        },
        h('button', {
          ref: button, type: 'button', 'data-push-to-talk': state.phase,
          'aria-label': title, 'aria-pressed': recording, title,
          onPointerDown: event => flow.pointerDown(owner, event),
          style: {
            ...common, gap: 5, minHeight: 26, padding: '2px 7px', minWidth: 0, lineHeight: 1.4,
            touchAction: 'none', userSelect: 'none', whiteSpace: 'nowrap', pointerEvents: 'auto',
          },
        },
        h('svg', { 'aria-hidden': true, width: 15, height: 15, viewBox: '0 0 24 24',
          stroke: 'currentColor', strokeWidth: 2, fill: 'none', strokeLinecap: 'round', style: { flexShrink: 0 } },
        h('path', { d: MIC })),
        h('span', { role: 'status', style: { overflow: 'hidden', textOverflow: 'ellipsis', fontVariantNumeric: 'tabular-nums' } }, label),
        recording && h('span', { 'aria-hidden': true, style: {
          width: 4, height: 4 + Math.min(12, Math.round((state.peak || 0) * 55)), borderRadius: 4,
          background: 'currentColor', flexShrink: 0, transition: 'height 100ms',
        } })),
        !active && h('span', { style: { position: 'relative', flex: '0 0 21px', borderLeft: '1px solid ' + border } },
          h('span', { 'aria-hidden': true, style: { display: 'block', textAlign: 'center', lineHeight: '20px' } }, '▾'),
          h('select', {
            'aria-label': t.shortcut, title: t.shortcut, value: key,
            onFocus: e => { e.target.parentElement.style.outline = '2px solid currentColor' },
            onBlur: e => { e.target.parentElement.style.outline = '' },
            style: { position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' },
            onChange: e => flow.choose(owner, e.target.value),
          }, ...HOTKEYS.map(k => h('option', { key: k, value: k }, k === 'off' ? t.off : k)))))
      }
    }

    return {
      inject: ['slots', 'remote'],
      apply(ctx) {
        const flow = controller(ctx)
        ctx.effect(flow.connect, 'push-to-talk: speech remote')
        ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
          name: 'conversation.input.right', id: 'push-to-talk', order: 41,
        }, indicator(flow)))
        ctx.effect(flow.listen, 'push-to-talk: input and lifecycle')
      },
    }
  },
})
