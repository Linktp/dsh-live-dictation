// Invoked only inside the disposable DSH profile with ELECTRON_RUN_AS_NODE.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const { TEST_AREA, TEST_RUNTIME } = process.env
assert.equal(process.env.DSH_HOME, join(TEST_AREA, 'home/.dsh'))
assert.equal(process.cwd(), join(TEST_AREA, 'work'))
const report = { stage: 'boot' }
function save(stage) {
  report.stage = stage
  writeFileSync(join(TEST_AREA, 'report.json'), JSON.stringify(report, null, 2))
}
const fromDSH = file => import(pathToFileURL(join(TEST_RUNTIME, file)).href)
let app
let code = 1
try {
  const { runProfile } = await fromDSH('dsh/lib/profile-boot.js')
  const { loadLayeredEnv } = await fromDSH('dsh-app-boot/lib/index.js')
  app = await runProfile({
    profile: 'web', environment: loadLayeredEnv('dsh'), patchFiles: [],
    args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
  })
  await app.ctx.get('loader')?.await()
  const server = app.ctx.get('webServer')
  assert.ok(server, 'Web server missing')
  const origin = server.getOrigin()
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  const { spawn } = await import('node:child_process')
  const { readFileSync, existsSync } = await import('node:fs')
  const speech = app.ctx.get('speechToText')
  const { selection } = speech.snapshot()
  assert.equal(selection.providerId, 'sensevoice-local')
  report.provider = selection.providerId
  const calls = []
  const transcribe = speech.transcribe.bind(speech)
  // Time the actual in-process Host calls. Never retain audio or transcripts.
  speech.transcribe = async (spec, signal) => {
    const started = performance.now()
    const call = { bytes: spec.audio.length }
    calls.push(call)
    try { return await transcribe(spec, signal) }
    finally { call.ms = Math.round(performance.now() - started); call.cancelled = signal.aborted }
  }
  save('isolated WebView2')
  const entries = []
  app.ctx.emit(server, 'webserver/entry-url', origin, entries)
  const child = spawn(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-STA','-File',join(process.env.TEST_BIN,'webview.ps1')], {
      windowsHide: true, stdio: ['pipe','ignore','pipe'],
    })
  let errors = ''
  child.stderr.on('data', chunk => { errors += chunk })
  const finished = new Promise((resolve,reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  child.stdin.end(entries.find(item => item.open).url + '\n')
  const timeout = setTimeout(() => child.kill(), 135000)
  const status = await finished
  clearTimeout(timeout)
  const read = name => existsSync(join(TEST_AREA,name)) ? readFileSync(join(TEST_AREA,name),'utf8') : ''
  report.web = read('stage.txt')
  report.issue = read('problem.txt')
  report.entry = JSON.parse(read('entry.json') || '{}')
  report.controls = JSON.parse(read('controls.json') || '{}')
  report.voice = JSON.parse(read('voice.json') || '{}')
  report.calls = { count: calls.length, bytes: calls.reduce((s, c) => s + c.bytes, 0),
    cancelled: calls.filter(c => c.cancelled).length, last: calls.at(-1) }
  writeFileSync(join(TEST_AREA, 'calls.json'), JSON.stringify(calls, null, 2))
  if (read('long.json')) {
    const { samples, ...rest } = JSON.parse(read('long.json'))
    const { usage, released } = JSON.parse(read('heap.json'))
    const memory = usage.map(row => row.usedSize + (row.backingStorageSize || 0))
    report.long = { ...rest, released, changes: samples.length,
      firstTextMs: samples.find(row => row.chars > 5)?.ms, finalWaitMs: samples.at(-1).ms - rest.stoppedAt,
      heapInitial: memory[0], heapPeak: Math.max(...memory), heapSamples: memory.length }
  }
  if (status !== 0) report.failure = errors.split('\n').filter(x => !/https?:|token|secret|cookie|login/i.test(x)).slice(0,10).join('\n')
  assert.equal(status,0)
  assert.equal(report.web,'ready')
  assert.ok(calls.length > 1)
  assert.equal(report.entry.editor,'true')
  assert.ok(report.entry.audioProbe.every(row => row.fake))
  if (report.long) {
    assert.ok(report.long.allOff && report.long.allFake && report.long.keptOriginal && report.long.recognized)
    assert.equal(report.long.released, process.env.TEST_LONG !== 'auto')
    assert.ok(report.long.stoppedAt >= 58000 && report.long.stoppedAt < 62000)
  } else {
    const v = report.voice
    const texts = v.samples.filter(row => row.phase === 'recording' && row.text.length > 5).map(row => row.text)
    assert.ok(new Set(texts).size >= 2)
    assert.match(v.final, /^QA .*test/i)
    assert.equal(v.feedback, report.entry.indicator)
    assert.ok(v.tracks.length === 1 && v.tracks[0].fake && v.tracks[0].state === 'ended')
    assert.ok(report.controls.cancelRestored && report.controls.allEnded && report.controls.retained)
  }
  save('passed')
  code = 0
} catch (err) {
  report.error = String(err.message).split('\n')[0].replace(/https?:\/\/\S+/g, '[URL]').slice(0,240)
  save(report.stage)
} finally {
  await app?.shutdown.shutdown(code)
  process.exitCode = code
}
