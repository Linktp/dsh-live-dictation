// Windows QA uses a new profile, the installed DSH CLI and locally generated speech.
import { existsSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { sandbox, install, exe, root } from './windows.mjs'
import assert from 'node:assert/strict'

const s = sandbox()
const models = resolve(process.env.DSH_TEST_MODELS || join(homedir(), '.dsh/speech-to-text/sensevoice/models'))
const modelDirectory = join(models, 'sensevoice-onnx')
const vadModelPath = join(models, 'silero/silero_vad.onnx')
for (const file of [join(modelDirectory, 'model.int8.onnx'), join(modelDirectory, 'tokens.txt'), vadModelPath]) {
  assert.ok(existsSync(file), 'Requires a locally installed SenseVoice model: ' + file)
}
assert.ok(process.env.DSH_TEST_WEBVIEW_SDK, 'Set DSH_TEST_WEBVIEW_SDK to the local Microsoft WebView2 .NET SDK directory')
const sdk = resolve(process.env.DSH_TEST_WEBVIEW_SDK)
assert.ok(existsSync(join(sdk,'Microsoft.Web.WebView2.Core.dll')))
const audio = join(s.dir, 'synthetic.wav')
const speech = spawnSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', join(root, 'qa/speech.ps1'), audio],
  { windowsHide: true, encoding: 'utf8', timeout: 30000 })
assert.equal(speech.status, 0, speech.stderr)
assert.ok(readFileSync(audio).length > 48000)
const { env, runtime, tgz } = install(s, process.argv[2] ? resolve(process.argv[2]) : undefined)
const patch = [
  { id: 'workspace-controller', config: { documentsDirectory: join(s.dir, 'Documents') } },
  { id: 'web-runtime', config: { printUrl: false, openBrowser: false, surfaceContext: true } },
  { id: 'speech-to-text-deepseek', disabled: true },
  { id: 'speech-to-text', config: { defaultProvider: 'sensevoice-local', autoOrder: ['sensevoice-local'], language: 'en' } },
  { id: 'speech-to-text-sensevoice', config: { dataRoot: join(s.dir, 'local-speech'), modelDirectory, vadModelPath } },
]
writeFileSync(join(s.profile, 'cordis.patch.yml'), JSON.stringify(patch, null, 2))
const args = ['--expose-internals', join(root, 'qa/session.mjs')]
const result = spawnSync(exe, args, {
  cwd: s.cwd, windowsHide: true, timeout: 170000,
  env: { ...env, TEST_LONG: process.env.DSH_TEST_LONG || "", TEST_WEBVIEW_SDK: sdk, TEST_BIN: join(root, "qa"), TEST_RUNTIME: runtime, TEST_AUDIO: audio, TEST_AREA: s.dir },
  encoding: 'utf8', maxBuffer: 8 << 20,
})
if (result.error) throw result.error
// Never print raw Host logs, headers or navigation URLs.
const report = join(s.dir, 'report.json')
if (existsSync(report)) console.log(readFileSync(report, 'utf8'))
else {
  const clean = (result.stdout + result.stderr).split('\n').filter(line =>
    /Error|[Ff]ailed|not found/i.test(line) && !/https?:|token|credential|password|secret|login|cookie/i.test(line))
  console.log(clean.slice(0, 8).map(x => x.slice(0, 180)))
}
assert.equal(result.status, 0, 'isolated DSH browser run failed')
console.log('Test package', tgz)
