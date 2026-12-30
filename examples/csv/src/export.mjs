import { writeFile } from 'node:fs/promises'

function cell(value) {
  const s = String(value ?? '')
  return /[",\n\r]/.test(s) ? '"' + s.replaceAll('"','""') + '"' : s
}

export async function exportTable(table, path) {
  const headers = table.visibleColumns
  const rows = table.rows
  const data = rows.map(row => headers.map(key => cell(row[key])).join(','))
  await writeFile(path, [headers.join(','), ...data].join('\r\n') + '\r\n', 'utf8')
}
