import { chmod, link, mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { checkSourceName, loadFile, stat, type FileData } from './git.js'
import { redact } from './process.js'

export type Edit = {
  name: string
  expected?: FileData
  replacement?: FileData
}

export function equalFile(a?: FileData, b?: FileData) {
  return a && b ? a.mode === b.mode && a.raw.equals(b.raw) : a === b
}
export function conflict(name: string, versions?: { current?: FileData; proposed?: FileData }) {
  const message = 'Файл изменился. Сравните обе версии перед продолжением: ' + name
  if (!versions) return new Error(message)
  const preview = (file?: FileData) => {
    if (!file) return ['(файл отсутствует)']
    if (file.raw.includes(0)) return ['(двоичный файл)']
    return redact(file.raw.subarray(0, 64 * 1024).toString('utf8')).split(/\r?\n/)
  }
  const a = preview(versions.current),
    b = preview(versions.proposed)
  const first = a.findIndex((line, index) => line !== b[index])
  const i = first < 0 ? a.length : first
  if (first < 0 && a.length === b.length) return new Error(message)
  const line = (lines: string[]) => lines[i]?.slice(0, 180) ?? '(конец файла)'
  return new Error(message + '\nСтрока ' + (i + 1) + ' в проекте: ' + line(a) + '\nВ копии: ' + line(b))
}

/**
 * Preflight the entire batch. Keep originals beside their replacements until all paths succeed.
 * A hard-link installs a prepared file without ever overwriting a competing writer's new path.
 */
export async function writeBatch(root: string, edits: Edit[]) {
  const paths = new Set<string>()
  for (const edit of edits) {
    checkSourceName(edit.name)
    const key = edit.name.normalize('NFC').toLowerCase()
    if (paths.has(key) || [...paths].some((p) => key.startsWith(p + '/') || p.startsWith(key + '/')))
      throw new Error('Несовместимые пути изменений: ' + edit.name)
    paths.add(key)
    if (!equalFile(await loadFile(root, edit.name), edit.expected)) throw conflict(edit.name)
  }
  const operations: { edit: Edit; path: string; backup?: string; installed: boolean }[] = []
  try {
    for (const edit of edits) {
      const { name, expected, replacement } = edit
      const path = join(root, name)
      if (!equalFile(await loadFile(root, name), expected)) throw conflict(name)
      await mkdir(dirname(path), { recursive: true })
      const op: (typeof operations)[number] = { edit, path, installed: false }
      operations.push(op)
      if (expected) {
        const backup = name + '.prmission-' + randomUUID()
        await rename(path, join(root, backup))
        op.backup = backup
        if (!equalFile(await loadFile(root, backup), expected)) throw conflict(name)
      }
      if (replacement) {
        const temp = path + '.prmission-' + randomUUID()
        await writeFile(temp, replacement.raw, { flag: 'wx', mode: 0o600 })
        try {
          await chmod(temp, replacement.mode)
          if (await loadFile(root, name)) throw conflict(name)
          await link(temp, path)
          op.installed = true
        } finally {
          await unlink(temp)
        }
      }
    }
  } catch (error) {
    const recovery: string[] = []
    for (const { edit, path, backup, installed } of operations.reverse()) {
      try {
        if (installed && equalFile(await loadFile(root, edit.name), edit.replacement)) await unlink(path)
        if (backup) {
          if (await stat(path)) throw conflict(edit.name)
          await link(join(root, backup), path)
          await unlink(join(root, backup))
        }
      } catch {
        recovery.push(backup ?? edit.name)
      }
    }
    if (recovery.length) throw new Error('Проверьте файлы после одновременной записи: ' + recovery.join(', '))
    throw error
  }
  for (const { backup } of operations) if (backup) await unlink(join(root, backup))
}
