// Local-only pack. Refuse unexpected contents or a version/source mismatch.
import { artifacts, pack, pkg, root, sandbox } from './windows.mjs'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { basename, join } from 'node:path'
import assert from 'node:assert/strict'

const out = join(artifacts, pkg.name + '-' + pkg.version)
mkdirSync(out, { recursive: true })
const path = pack(sandbox(), out)
const list = execFileSync('tar.exe', ['-tzf', path], { encoding: 'utf8' }).trim().split(/\r?\n/).sort()
const expected = [
  'CHANGELOG.md', 'LICENSE', 'README.md', 'client.js', 'cordis.patch.yml',
  'docs/DETAIL.md', 'docs/DETAIL.en.md', 'icon.svg', 'index.js', 'locale/en.json', 'locale/zh.json', 'package.json',
].map(x => 'package/' + x).sort()
assert.deepEqual(list, expected)
for (const file of list) {
  const bytes = execFileSync('tar.exe', ['-xOzf', path, file])
  assert.ok(bytes.equals(readFileSync(join(root, file.slice(8)))), 'pack mismatch: ' + file)
}
assert.equal(pkg.license, 'MIT')
for (const lang of ['zh','en']) {
  const meta = JSON.parse(readFileSync(join(root, 'locale', lang + '.json'))).meta
  assert.ok(list.includes('package/' + meta.detail))
}
const bytes = readFileSync(path)
const sha256 = createHash('sha256').update(bytes).digest('hex')
writeFileSync(path + '.sha256', sha256 + '  ' + basename(path) + '\n')
const manifest = { name:pkg.name, version:pkg.version, sha256, size:bytes.length, files:list }
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log(manifest)
