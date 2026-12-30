import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { Controller } from '../src/controller'
import { csvModel } from '../src/model'
import type { Agent } from '../src/execution'

const original = 'module.exports = table => table.rows.map(row => row.id).join("\\n")\n'
const accepted = 'module.exports = table => ["id", ...table.visibleRows.map(row => row.id)].join("\\n")\n'
const source = 'export.cjs'
const check = 'node test.cjs'
const replies = {
  research: 'В export.cjs выгружается вся таблица. Нужно согласовать выборку.',
  requirements: {
    reqs: [
      {
        id: 'R1',
        title: 'Не включать скрытые строки',
        source: 'Задача',
        criterion: 'Нет скрытых строк для любого ввода',
        kind: 'rule',
        choice: '',
        options: [],
        proof: 'universal',
      },
      {
        id: 'R2',
        title: 'Какие строки выбрать?',
        source: source,
        criterion: 'Выгрузить выбранные строки в CSV',
        kind: 'question',
        choice: '',
        options: ['Текущая страница', 'Все строки'],
        proof: 'scenario',
      },
    ],
  },
  plan: {
    steps: [
      {
        id: 'S1',
        title: 'Выбрать текущую страницу',
        requires: ['R1', 'R2'],
        depends: [],
        files: [source],
        checks: [check],
        before: 'Страница доступна',
        after: 'Скрытых строк нет',
        release: 'Подтверждены проверки и рассмотрены ограничения',
      },
    ],
    model: csvModel(),
  },
  implement: {
    text: 'РЕШЕНИЕ: Использован заголовок id.',
    files: [{ path: source, content: accepted }],
  },
}

test('Controller + SQLite + Git: от исследования CSV до передачи после принятия риска и перезапуска', async (t) => {
  const parent = await realpath(tmpdir())
  const root = await mkdtemp(join(parent, 'prmission-workflow-'))
  let controller: Controller | undefined
  t.after(async () => {
    controller?.store.close()
    assert.equal(dirname(root), parent)
    assert.match(basename(root), /^prmission-workflow-[a-zA-Z0-9]{6}$/)
    assert.equal(await realpath(root), root)
    await rm(root, { recursive: true, maxRetries: 4 })
  })

  const repo = join(root, 'Локальный проект')
  const data = join(root, 'Данные')
  const helper = join(root, 'agent.cjs')
  await mkdir(repo)
  await mkdir(data)
  await writeFile(join(repo, source), original)
  await writeFile(
    join(repo, 'test.cjs'),
    [
      'const assert = require("node:assert/strict");',
      'const encode = require("./export.cjs");',
      'for (const len of [0, 20, 125]) {',
      '  const rows = Array.from({ length: len }, (_, i) => ({ id: i + 1 }));',
      '  for (const start of [0, Math.max(0, Math.floor((len - 1) / 20) * 20)]) {',
      '    const visibleRows = rows.slice(start, start + 20);',
      '    require("node:fs").writeFileSync("export.csv", encode({ rows, visibleRows }));',
      '    const csv = require("node:fs").readFileSync("export.csv", "utf8").split("\\n");',
      '    assert.deepEqual(csv, ["id", ...visibleRows.map(r => String(r.id))]);',
      '  }',
      '}',
      'console.log("Пустая таблица, первая и последняя страницы проверены");',
    ].join('\n'),
  )
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'),
        '-c',
        'core.autocrlf=false',
        '-c',
        'user.name=PRmission Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgSign=false',
        ...args,
      ],
      { cwd: repo, encoding: 'utf8', windowsHide: true },
    )
  git('init', '--quiet', '-b', 'main')
  git('add', '--all')
  git('commit', '--quiet', '-m', 'Export fixture')
  const originalIndex = await readFile(join(repo, '.git', 'index'))
  await writeFile(
    helper,
    [
      'const outputs = ' + JSON.stringify(replies) + ';',
      'const send = obj => console.log(JSON.stringify(obj));',
      'if (process.argv.includes("--prmission-info")) {',
      '  send({ protocol: "prmission/1", version: "fixture-1", access: "proposals", modes: Object.keys(outputs) });',
      '} else {',
      '  const job = JSON.parse(require("node:fs").readFileSync(0, "utf8"));',
      '  if (job.files.length !== 1 || job.files[0].editable !== (job.mode === "implement")) process.exit(1);',
      '  if (job.mode === "plan" && !job.prompt.includes("Текущая страница")) process.exit(2);',
      '  send({ type: "progress", message: job.mode });',
      '  send({ type: "result", value: outputs[job.mode] });',
      '}',
    ].join('\n'),
  )
  const agent: Agent = {
    id: 'local',
    name: 'Тестовый исполнитель',
    kind: 'external',
    command: process.execPath,
    args: [helper],
  }
  const seen: string[] = []
  controller = new Controller(data, (e) => {
    if (e.type === 'progress') seen.push(e.message)
  })
  let project = await controller.create(repo, 'CSV', 'Выгрузить только видимые строки в CSV.', 'head')
  const id = project.id
  const act = async (verb: string, values?: Record<string, unknown>) => {
    project = await controller!.act(id, verb, values)
  }
  await act('settings', {
    ...project.settings,
    current: agent.id,
    agents: [agent],
    mode: 'auto',
    context: [source],
  })
  await act('research')
  assert.match(project.research, /согласовать выборку/)
  await act('requirements')
  await assert.rejects(act('approveReqs'), /открытый вопрос/)
  await assert.rejects(act('plan'), /одобрите требования/i)
  project.reqs[1].choice = 'Текущая страница'
  await act('editReqs', { task: project.task, reqs: project.reqs })
  await act('approveReqs')
  await act('plan')
  await assert.rejects(act('implement', { ready: true }), /план/)
  await act('approvePlan')
  await assert.rejects(act('implement', { ready: false }), /старта/)
  await act('implement', { ready: true })
  assert.deepEqual(seen, ['research', 'requirements', 'plan', 'implement'])
  assert.equal(project.changes.length, 1)
  assert.equal(await controller.read(id, source), accepted)
  assert.equal(await readFile(join(repo, source), 'utf8'), original)
  await act('checks')
  assert.ok(project.checks.some((c) => c.status === 'passed' && c.output.includes('страницы проверены')))
  assert.ok(project.issues.some((i) => i.includes('заголовок')))
  const risk = project.checks.find((c) => c.status === 'unknown')!
  assert.match(risk.name, /R1/)
  const accept = { reviewed: true, release: 'Проверки CSV пройдены, риск зафиксирован.' }
  await assert.rejects(act('accept', accept), /несогласованные/)
  for (const name of project.issues)
    await act('decision', { name, reason: 'Проверено на первом и последнем наборах строк.' })
  await assert.rejects(act('accept', accept), /решение человека/)
  await act('risk', {
    name: risk.name,
    reason: 'Сценарии покрыты. Общая гарантия остаётся открытым вопросом.',
  })

  const snapshot = project.ws!.snapshotId
  controller.store.close()
  controller = undefined
  controller = new Controller(data)
  project = controller.store.open(id)
  assert.equal(project.ws!.snapshotId, snapshot)
  assert.equal(project.reqOK && project.approved, true)
  assert.equal(project.risks[0], risk.name)
  assert.equal(await readFile(join(repo, source), 'utf8'), original)
  await act('accept', accept)
  assert.deepEqual(project.done, ['S1'])
  assert.ok(project.history.some((e) => e.title === 'Принято с риском'))
  assert.ok(project.history.some((e) => e.title === 'Результат передан'))
  assert.ok(project.delivered)
  assert.equal(project.checks.find((c) => c.name === risk.name)?.status, 'unknown')
  assert.equal(await readFile(join(repo, source), 'utf8'), accepted)
  assert.deepEqual(await readFile(join(repo, '.git', 'index')), originalIndex)
  assert.equal(git('status', '--short').trim(), 'M export.cjs')
})
