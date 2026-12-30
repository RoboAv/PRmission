import assert from 'node:assert/strict'
import test from 'node:test'
import { analyse, paymentModel, csvModel } from '../src/model'
import {
  demo,
  acceptStep,
  acceptanceErrors,
  reqErrors,
  planErrors,
  invalidate,
  exampleChange,
  demoFiles,
  phase,
} from '../src/domain'
import { validatePlan, validateReqs, parseProposal } from '../src/proposals'
import { Controller } from '../src/controller'
import { createDemoDiagram } from '../src/diagram/graphs'
import { editBoard } from '../src/diagram/model'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('Смена гарантии оплаты меняет допустимые варианты и даёт воспроизводимый контрпример', () => {
  const stable = analyse(paymentModel(24))
  assert.equal(stable.status, 'passed')
  assert.equal(stable.solutions.length, 3)
  const m = paymentModel(1),
    failure = analyse(m)
  assert.equal(failure.status, 'failed')
  assert.match(failure.path.join(' '), /Уже списано.*24 ч.*n = 2/)
  assert.deepEqual(failure.solutions, [
    { срок: '1', действие: 'key' },
    { срок: '24', действие: 'status' },
  ])
  m.selection = failure.solutions[1]
  const a = analyse(m)
  assert.equal(a.status, 'passed')
  assert.equal(a.seen, 6)
  m.selection = { срок: '1', действие: 'status' }
  assert.equal(analyse(m).status, 'failed')
})
test('Полнота модели, ошибочные ссылки, циклы, цель и ограничение поиска', () => {
  const m = csvModel()
  m.transitions.push({ from: 'CSV', to: 'Таблица', action: 'Заново', when: {} })
  assert.equal(analyse(m).status, 'passed')
  assert.equal(analyse(m, 1).status, 'unknown')
  assert.equal(analyse(m, 1).complete, false)
  m.selection = {}
  assert.equal(analyse(m).status, 'unknown')
  m.selection = { выборка: 'Страница' }
  m.goals = ['Нет цели']
  assert.equal(analyse(m).status, 'failed')
  m.goals = ['Лишние строки']
  assert.equal(analyse(m).solutions.length, 0)
})
test('Неответивший вопрос, цикл зависимостей и чужой файл блокируют одобрение', () => {
  const p = demo()
  assert.deepEqual(planErrors(p), [])
  p.reqs[2].choice = ''
  assert.match(reqErrors(p).join(' '), /вопрос/)
  p.steps[0].depends = ['S2']
  p.steps[1].files = ['../private.txt']
  const errors = planErrors(p).join(' ')
  assert.match(errors, /циклы/)
  assert.match(errors, /пути файлов/)
})
test('Успешные примеры, отрицательный результат и решение о риске не взаимозаменяемы', () => {
  const p = demo()
  p.risks.push(p.checks[0].name)
  assert.throws(() => acceptStep(p), /нарушение/)
  p.risks = []
  exampleChange(p, 'untested()')
  assert.throws(() => acceptStep(p), /решение человека/)
  p.risks.push(p.checks[0].name)
  assert.deepEqual(acceptanceErrors(p), [])
  acceptStep(p)
  assert.equal(phase(p), 'Принято')
  assert.equal(p.checks[0].status, 'unknown')
  invalidate(p, 'Пересмотр', true)
  assert.equal(p.approved || p.reqOK, false)
  assert.deepEqual(p.risks, [])
  assert.equal(p.history[1].title, 'Принято с риском')
  assert.equal(p.changes.length, 1)
})
test('Сломанное предложение агента отклоняется до сохранения', () => {
  const p = demo()
  assert.throws(() => validateReqs([{ ...p.reqs[0], options: 42 as any }]))
  assert.throws(() => validatePlan(p.steps, { ...p.model, transitions: [null as any] }))
  assert.throws(() => parseProposal('<html>'))
  assert.deepEqual(parseProposal('```json\n{"steps":[]}\n```'), { steps: [] })
})
test('Смена архитектуры отзывает допуск. Черновик и остановка переживают повторный запуск', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'prmission-store-'))
  let c = new Controller(dir)
  try {
    const before = c.store.open('demo')
    const diagram = createDemoDiagram()
    diagram.core = editBoard(diagram.core, (g) => {
      g.nodes[0].name = 'Новые требования'
    })
    const draft = await c.act('demo', 'diagram', diagram)
    assert.equal(draft.approved, true)
    let after = await c.act('demo', 'approveDiagram', { summary: 'Новый вход фильтра' })
    assert.equal(after.approved, false)
    assert.equal(after.version, before.version + 1)
    assert.equal(after.reqOK, true)
    assert.equal(after.architectureNo, before.architectureNo + 1)
    await assert.rejects(
      c.act('demo', 'stage', { ready: true, path: 'src/export.ts', code: demoFiles['src/export.ts'] }),
      /план/,
    )
    after.busy = 'checks'
    c.store.save(after)
    c.store.close()
    c = new Controller(dir)
    after = c.store.open('demo')
    assert.equal(after.busy, '')
    assert.equal(after.history[0].title, 'Прервано при закрытии')
    assert.equal(after.diagram?.core.versions[1].graph.nodes[0].name, 'Новые требования')
  } finally {
    c.store.close()
    await rm(dir, { recursive: true, force: true })
  }
})
