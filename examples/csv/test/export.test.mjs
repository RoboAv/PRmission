import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { tablePage } from '../src/table.mjs'
import { exportTable } from '../src/export.mjs'

// Read the file independently of the exporter, including quoted newlines.
function readCsv(text) {
  const result = []
  let row = [], field = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i+1] === '"') { field += '"'; i++ }
      else quoted = !quoted
    } else if (!quoted && c === ',') {
      row.push(field); field = ''
    } else if (!quoted && (c === '\n' || c === '\r')) {
      if (c === '\r' && text[i+1] === '\n') i++
      result.push([...row,field]); row = []; field = ''
    } else field += c
  }
  assert.equal(quoted, false, 'Кавычки не закрыты')
  if (field || row.length) result.push([...row,field])
  return result
}

function item(rank) {
  return {
    id: 'ID-' + rank, rank,
    title: rank === 1 ? 'Север, "А"\nновый' : 'Позиция ' + rank,
    group: 'G' + (rank % 3), note: 'INTERNAL',
  }
}
const hidden = {...item(0), id:'HIDDEN',hidden:true}
const rows = [hidden, ...Array.from({length:125}, (_,i) => item(125-i))]
for(const [title, data, page, first, count] of [
  ['Пустая таблица', [], 1, 1, 0],
  ['Все строки скрыты', [hidden], 1, 1, 0],
  ['Первая страница', rows, 1, 1, 20],
  ['Последняя страница', rows, 7, 121, 5],
]) {
  test(title, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'prmission-csv-'))
    t.after(() => rm(dir, {recursive:true,force:true}))
    const path = join(dir, 'export.csv')
    await exportTable(tablePage(data,page),path)
    const text = await readFile(path,'utf8')
    const [header,...records] = readCsv(text)
    assert.deepEqual(header,['id','title','group'])
    assert.ok(!text.includes('INTERNAL'), 'Экспортирована скрытая колонка')
    assert.ok(!text.includes('HIDDEN'), 'Экспортирована скрытая строка')
    assert.equal(records.length,count)
    const expected = Array.from({length:count}, (_,i) => item(first+i))
    assert.deepEqual(records.map(r=>r[0]),expected.map(r=>r.id))
    assert.deepEqual(records,expected.map(r=>[r.id,r.title,r.group]))
  })
}
