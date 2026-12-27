// Windows-only integration checks. Only a new profile below artifacts/ is writable.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs'
import { join, resolve, dirname, parse } from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const artifacts = join(root, 'artifacts')
export const pkg = JSON.parse(readFileSync(join(root, 'package.json')))
const installation = resolve(process.env.DSH_TEST_INSTALL || join(process.env.ProgramFiles || '.', 'DeepSeek Harness'))
const runtime = join(installation, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai')
const cli = join(runtime, 'dsh-desktop-host', 'lib', 'cli.js')
export const exe = join(installation, 'DeepSeek Harness.exe')

export function sandbox() {
  mkdirSync(artifacts, { recursive: true })
  const dir = mkdtempSync(join(artifacts, 'check-'))
  const drive = parse(dir).root.slice(0, 2)
  const { SystemRoot, ComSpec, PATHEXT, PROCESSOR_ARCHITECTURE, ProgramFiles } = process.env
  const home = join(dir, 'home')
  const cwd = join(dir, 'work')
  const env = {
    SystemRoot, WINDIR: SystemRoot, ComSpec, PATHEXT, PROCESSOR_ARCHITECTURE, ProgramFiles,
    'ProgramFiles(x86)': process.env['ProgramFiles(x86)'], ProgramW6432: process.env.ProgramW6432,
    SystemDrive: process.env.SystemDrive, ProgramData: process.env.ProgramData,
    PATH: [dirname(process.execPath), join(SystemRoot, 'System32'), SystemRoot].join(';'),
    HOME: home, USERPROFILE: home, HOMEDRIVE: drive, HOMEPATH: home.slice(2),
    APPDATA: join(home, 'Roaming'), LOCALAPPDATA: join(home, 'Local'),
    TEMP: join(dir, 'tmp'), TMP: join(dir, 'tmp'), DSH_HOME: join(home, '.dsh'),
    DSH_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', CI: '1', NO_UPDATE_NOTIFIER: '1',
    npm_config_offline: 'true', npm_config_ignore_scripts: 'true',
    npm_config_cache: join(dir, 'cache'), npm_config_userconfig: join(dir, 'empty-user.npmrc'),
    npm_config_globalconfig: join(dir, 'empty-global.npmrc'), PNPM_HOME: join(dir, 'pnpm'),
    NO_PROXY: '127.0.0.1,localhost,::1', HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9',
    NODE_USE_ENV_PROXY: '1',
  }
  for (const p of [cwd, home, env.DSH_HOME, env.APPDATA, env.LOCALAPPDATA, env.TEMP, env.PNPM_HOME]) {
    mkdirSync(p, { recursive: true })
  }
  for (const p of [env.npm_config_userconfig, env.npm_config_globalconfig]) writeFileSync(p, '')
  const profile = join(env.DSH_HOME, 'profiles', 'web')
  return { dir, cwd, env, profile }
}

function call(bin, args, opts) {
  const p = spawnSync(bin, args, { ...opts, encoding: 'utf8', windowsHide: true, timeout: 90000, maxBuffer: 8 << 20 })
  if (p.error) throw p.error
  if (p.status !== 0) throw Error((p.stderr + p.stdout).slice(0, 1500))
  return p.stdout
}

export function pack(s, dest = s.dir) {
  const npm = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  const out = call(process.execPath, [npm, 'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', dest],
    { env: s.env, cwd: root })
  const [result] = JSON.parse(out)
  assert.equal(result.version, pkg.version)
  return join(dest, result.filename)
}

export function install(s, tgz = pack(s)) {
  assert.equal(process.platform, 'win32')
  assert.ok(existsSync(exe), 'Set DSH_TEST_INSTALL to your local DeepSeek Harness installation')
  const env = { ...s.env, ELECTRON_RUN_AS_NODE: '1' }
  const dsh = (...args) => call(exe, ['--expose-internals', cli, ...args], { cwd: s.cwd, env })
  const version = dsh('--version').trim()
  console.log('DSH', version, 'test area', s.dir)
  dsh('plugin', '--profile', 'web', 'add', '--offline', '--ignore-scripts', tgz)
  const manifest = join(s.profile, 'package.json')
  const config = JSON.parse(readFileSync(manifest))
  const bundles = config.dsh.profile.bundles
  assert.ok(bundles.includes(pkg.name), 'plugin layer should be enabled after installation')
  const installed = realpathSync(join(s.profile, 'node_modules', pkg.name))
  assert.equal(JSON.parse(readFileSync(join(installed, 'package.json'))).version, pkg.version)
  assert.ok(readFileSync(join(installed, 'client.js')).equals(readFileSync(join(root, 'client.js'))))
  const voice = '@deepseek-ai/dsh-experimental-voice-input-bundle'
  if (!bundles.includes(voice)) {
    bundles.splice(bundles.indexOf(pkg.name), 0, voice)
    writeFileSync(manifest, JSON.stringify(config, null, 2))
  }
  const dump = dsh('--profile', 'web', '--dump-config')
  for (const name of [pkg.name, 'dsh-experimental-api-speech-to-text', 'dsh-client-ui-conversation']) {
    assert.ok(dump.includes(name), 'composed profile missing ' + name)
  }
  console.log('DSH plugin add and profile composition passed:', pkg.name, pkg.version)
  return { version, installed, runtime, tgz, env }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) install(sandbox())
