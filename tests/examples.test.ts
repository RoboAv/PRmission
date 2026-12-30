import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'

const cases = [
  {
    dir: 'csv',
    module: 'export.mjs',
    bug: 'const rows = table.rows',
    fix: 'const rows = table.visibleRows',
    signal: /Экспортирована скрытая строка/,
    count: 4,
  },
  {
    dir: 'payment',
    module: 'reconcile.mjs',
    bug: 'await service.charge(payment.id, payment.key)',
    fix: 'await service.status(payment.id)',
    signal: /Число списаний изменилось/,
    count: 9,
  },
]

function run(directory: string) {
  const child = spawnSync(process.execPath, ['--test', '--test-reporter=tap'], {
    cwd: directory,
    encoding: 'utf8',
    timeout: 20_000,
    // Running as part of node --test must not force the nested runner to
    // inherit the outer runner's private binary output protocol.
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  })
  if (child.error) throw child.error
  assert.equal(child.signal, null)
  return { output: child.stdout + '\n' + child.stderr, status: child.status }
}

for (const item of cases) {
  test('Автономный пример ' + item.dir + ' выявляет ошибку и проверяет исправление', async (t) => {
    const base = resolve(tmpdir())
    const dir = await mkdtemp(join(base, 'prmission-example-'))
    t.after(async () => {
      assert.equal(dirname(resolve(dir)), base)
      await rm(dir, { recursive: true, force: true })
    })
    const fixture = join(import.meta.dirname, '..', 'examples', item.dir)
    for (const folder of ['src', 'test'])
      await cp(join(fixture, folder), join(dir, folder), { recursive: true })
    const file = join(dir, 'src', item.module)
    const before = await readFile(file, 'utf8')
    assert.ok(before.includes(item.bug))
    const failing = run(dir)
    assert.equal(failing.status, 1, failing.output)
    assert.match(failing.output, item.signal)
    await writeFile(file, before.replace(item.bug, item.fix), 'utf8')
    const passing = run(dir)
    assert.equal(passing.status, 0, passing.output)
    assert.match(passing.output, new RegExp('# pass ' + item.count + '\\b'))
    assert.equal(await readFile(join(fixture, 'src', item.module), 'utf8'), before)
  })
}
