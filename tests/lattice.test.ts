import assert from 'node:assert/strict'
import test from 'node:test'
import {
  completedSource,
  equivalent,
  escapeSource,
  holes,
  join,
  meet,
  refines,
  shapeKey,
  substitute,
  type Element,
} from '../src/lattice/engine.ts'
import {
  compareAgentChanges,
  preservesSketch,
  summarizeLattice,
  activeNode,
  combineDraft,
  createDemoLattice,
  createDraft,
  fill,
  openPlaces,
  readySource,
  revise,
  sourceOf,
} from '../src/lattice/workspace.ts'
import {
  closure,
  literalEvidence,
  completeContext,
  concepts,
  covers,
  csvContext,
  type Context,
} from '../src/lattice/fca.ts'

test('Файл и литералы □ восстанавливаются без потери байтов и CRLF', () => {
  const raw = 'const label = "□имя";\r\nconst pair = "□□"\r\n'
  const model = escapeSource(raw)
  assert.equal(holes(model).length, 0)
  assert.equal(completedSource(model), raw)
  assert.notEqual(shapeKey(model), shapeKey(raw))
  assert.equal(substitute('□a □a', 1, 'call(□вход)'), '□a call(□вход)')
  assert.throws(() => completedSource('write(□)'))
  assert.equal(completedSource(substitute('call(□)', 0, '')), 'call()')
})

test('Подстановки одного основания приводят к одному узлу с независимыми историями', () => {
  const base = createDraft({ title: 'CSV', path: 'file.ts', original: 'old', template: '□основа' })
  const direct = fill(base, 0, 0, 'writeCsv(rows, columns)')
  const nested = fill({ ...direct, active: 0 }, 0, 0, 'writeCsv(□r, □c)')
  const last = fill(nested, 0, 1, 'columns')
  const final = fill(last, 0, 0, 'rows')
  assert.equal(activeNode(final), activeNode(direct))
  assert.deepEqual(
    final.events.filter((e) => e.node === activeNode(final)).map((e) => e.parents),
    [[0], [3]],
  )
  assert.equal(final.nodes.length, 4)
  assert.equal(readySource(final, 'old'), 'writeCsv(rows, columns)')
  assert.throws(() => readySource(final, 'new'))
  assert.throws(() => readySource(last, 'old'))
  const other = revise(final, 0, 'different()')
  assert.equal(other.events.at(-1)?.action, 'revise')
  assert.equal(sourceOf(other, activeNode(final)), 'writeCsv(rows, columns)')
})

test('10 элементов платёжной модели образуют решётку с единым конфликтом', () => {
  const set: Element[] = []
  for (const hours of ['□', '1', '24'])
    for (const op of ['□', 'key', 'status']) set.push('pay(' + hours + ', ' + op + ')')
  set.push(null)
  const union = (a: Element, b: Element) => join(a, b).value
  for (const a of set) {
    assert.equal(union(a, a), a)
    assert.equal(meet(a, a), a)
    assert.equal(union(a, null), null)
    assert.equal(meet(a, null), a)
    for (const b of set) {
      assert.ok(set.includes(union(a, b)))
      assert.ok(set.includes(meet(a, b)))
      assert.equal(union(a, b), union(b, a))
      assert.equal(meet(a, b), meet(b, a))
      assert.equal(meet(a, union(a, b)), a)
      assert.equal(union(a, meet(a, b)), a)
      for (const c of set) {
        assert.equal(union(union(a, b), c), union(a, union(b, c)))
        assert.equal(meet(meet(a, b), c), meet(a, meet(b, c)))
      }
    }
  }
  assert.equal(union('pay(24, □)', 'pay(□, key)'), 'pay(24, key)')
  assert.equal(meet('pay(24, key)', 'pay(24, status)'), 'pay(24, □)')
  assert.equal(union('pay(1, status)', 'pay(1, status)'), 'pay(1, status)')
})

test('Вложенные уточнения, общий вызов и диагностика конфликта', () => {
  assert.ok(refines('toCsv(□rows)', 'toCsv(rows.filter(□condition))'))
  assert.ok(refines('toCsv(rows.filter(□condition))', 'toCsv(rows.filter(row => row.visible))'))
  assert.ok(equivalent('toCsv(□a)', 'toCsv(□b)'))
  assert.equal(join('F(g(□), z)', 'F(g("x,y"), □)').value, 'F(g("x,y"), z)')
  const result = join('writeCsv(rows, cols)', 'writeCsv(selectedRows, cols)')
  assert.equal(result.value, null)
  assert.deepEqual(result.conflicts, [{ left: 'rows', right: 'selectedRows', offset: 9, otherOffset: 9 }])
  assert.equal(meet('writeCsv(rows, cols)', 'writeCsv(selectedRows, cols)'), 'writeCsv(□, cols)')
})

test('10 000 вложенных уровней без рекурсии, включая повторное открытие', () => {
  const prefix = 'fn('.repeat(10_000),
    suffix = ')'.repeat(10_000)
  const input = prefix + '□x' + suffix
  const draft = createDraft({ template: '□', title: 'Глубина', path: 'deep.ts', original: '' })
  const open = fill(draft, 0, 0, input)
  const closed = fill(open, 0, 0, 'x')
  const restored = JSON.parse(JSON.stringify(closed))
  const source = sourceOf(restored)!
  assert.equal(source, prefix + 'x' + suffix)
  assert.equal(join(input, source).value, source)
  assert.equal(meet(source, prefix + 'y' + suffix), prefix + '□' + suffix)
  assert.equal(join(source, prefix + 'y' + suffix).conflicts[0].offset, prefix.length)
})

test('Фрагменты неизвестного языка и независимые места не перепутаны', () => {
  const raw = createDraft({ template: 'Expr<□a> | □b', title: 'Пример', path: 'f.xyz', original: '' })
  const a = fill(raw, 0, 0, 'абв')
  const b = fill({ ...a, active: 0 }, 1, 0, 'где')
  const ab = combineDraft(b, 1, 'join')
  assert.equal(sourceOf(ab), 'Expr<абв> | где')
  const conflict = combineDraft(revise(ab, 0, 'другое'), ab.active, 'join')
  assert.equal(sourceOf(conflict), null)
  assert.ok(conflict.events.at(-1)?.conflicts?.length)
  assert.throws(() => readySource(conflict, ''))
  assert.equal(sourceOf(combineDraft(conflict, ab.active, 'meet')), sourceOf(ab))
  assert.equal(openPlaces(combineDraft(b, 1, 'meet')).length, 2)
})

test('FCA определяет поддержку и замыкание на полностью изученных примерах', () => {
  const source = csvContext()
  const context = completeContext(source)
  assert.deepEqual(context.excluded, [3])
  assert.deepEqual(closure(context, [3]), { intent: [0, 1, 3], extent: [0, 1] })
  assert.deepEqual(closure(context, [1]), { intent: [1], extent: [0, 1, 2] })
  source.samples[0].values[3] = 'conflict'
  source.samples[1].values[3] = 'na'
  assert.deepEqual(completeContext(source).excluded, [0, 1, 3])
  const payments: Context = {
    attributes: ['Денежный эффект', 'Повтор', 'Ключ'].map((title) => ({ title })),
    samples: [
      ['Оплата', 'charge(k)'],
      ['Возврат', 'refund(k)'],
      ['Уведомление', 'send()'],
    ].map(([title, code], i) => ({
      title,
      code,
      origin: 'demo',
      values: i === 2 ? ['no', 'yes', 'no'] : ['yes', 'yes', 'yes'],
    })),
  }
  const c = completeContext(payments)
  assert.deepEqual(closure(c, [0, 1]), { extent: [0, 1], intent: [0, 1, 2] })
  assert.deepEqual(closure(c, [1]), { extent: [0, 1, 2], intent: [1] })
  assert.deepEqual(covers(concepts(c).nodes), [[0, 1]])
})

test('NextClosure совпадает с полным перебором малых контекстов. Лимит виден', () => {
  for (let n = 0; n < 512; n++) {
    const ctx = {
      columns: 3,
      included: [0, 1, 2],
      excluded: [],
      rows: [0, 1, 2].map((i) => [0, 1, 2].map((j) => !!(n & (1 << (3 * i + j))))),
    }
    const all = new Set(
      Array.from({ length: 8 }, (_, mask) =>
        closure(
          ctx,
          [0, 1, 2].filter((i) => mask & (1 << i)),
        ).intent.join(','),
      ),
    )
    const result = concepts(ctx)
    assert.equal(result.nodes.length, all.size)
    assert.deepEqual(new Set(result.nodes.map((o) => o.intent.join(','))), all)
    assert.equal(concepts(ctx, 1).truncated, all.size > 1)
  }
})

test('Демонстрация связывает версию файла src/export.ts и выбранную подстановку', () => {
  const demo = createDemoLattice()
  const sample = demo.drafts[0]
  assert.equal(
    readySource(sample, sample.original),
    sample.original.replace('table.rows', 'table.visibleRows'),
  )
  assert.equal(sample.path, 'src/export.ts')
  assert.equal(demo.drafts[1].nodes.length, 4)
})

test('Подстановка рядом с неизвестным местом сохраняет границу имени', () => {
  assert.equal(substitute('□{prefix}text', 0, 'base'), 'basetext')
  assert.equal(substitute('□a□b', 1, 'suffix'), '□{a}suffix')
  const base = createDraft({ template: '□a□b', original: '', path: 'file.ts', title: 'Рядом' })
  const next = fill(base, 1, 0, 'suffix')
  assert.equal(sourceOf(next), '□{a}suffix')
  assert.equal(sourceOf(fill(next, 0, 0, 'prefix')), 'prefixsuffix')
  assert.equal(completedSource(escapeSource('□{literal}')), '□{literal}')
})

test('Сводка для агента вычисляет FCA только в пределах выданных путей', () => {
  const state = createDemoLattice()
  const article = (path: string, code: string) =>
    createDraft({ title: 'private-source', path, original: '', template: code })
  state.drafts.push(article('src/print.ts', 'print(table.visibleRows, table.visibleColumns)'))
  state.drafts.push(article('other.ts', 'private-source'))
  state.context.attributes.push({ title: 'private-name', literal: 'private-source' })
  state.context.samples.push({
    title: 'private',
    origin: 'src/export.ts',
    code: 'private-source',
    values: [],
  })
  const summary = summarizeLattice(state, ['src/export.ts', 'src/print.ts'])
  assert.equal(summary.length, 2)
  assert.deepEqual(summary[0].analogies, [
    { file: 'src/print.ts', features: ['.visibleRows', 'table.', '.visibleColumns'] },
  ])
  assert.doesNotMatch(JSON.stringify(summary), /private|other\.ts|Пример CSV/)
  assert.deepEqual(summarizeLattice(state, []), [])
  assert.deepEqual(summarizeLattice(state, ['src/export.ts'])[0].analogies, [])
})

test('Сверка изменения агента читает только затронутые файлы и сохраняет заданные части', async () => {
  const data = createDemoLattice()
  const changes = [{ path: 'src/export.ts' }, { path: 'other.ts' }]
  let reads = 0
  const issues = await compareAgentChanges(data, changes, async (path) => {
    assert.equal(path, 'src/export.ts')
    reads++
    return data.drafts[0].original
  })
  assert.equal(reads, 1)
  assert.equal(issues.length, 1)
  assert.deepEqual(await compareAgentChanges(data, changes, async () => sourceOf(data.drafts[0])!), [])
  assert.equal(
    (
      await compareAgentChanges(data, changes, async () => {
        throw Error('lost')
      })
    ).length,
    1,
  )
  assert.ok(preservesSketch('foo(□a, □b)', 'foo(bar(), baz)'))
  assert.ok(!preservesSketch('foo(□a, □b)', 'foo(bar())'))
  assert.ok(!preservesSketch('A□x.B□y.C', 'A.C.B'))
  assert.ok(!preservesSketch('foo□{x}foo', 'foo'))
  assert.ok(preservesSketch('say("□□", □x)', 'say("□", id)'))
})

test('FCA не выдаёт неизвестность за отсутствие и не ищет признак в подписи места', () => {
  assert.equal(literalEvidence('print(□visibleRows)', 'visibleRows'), 'unknown')
  assert.equal(literalEvidence('print(table.visibleRows, □columns)', 'visibleRows'), 'yes')
  assert.equal(literalEvidence('print(table.rows)', 'visibleRows'), 'no')
  assert.equal(literalEvidence('print("□□text")', '□text'), 'yes')
})
