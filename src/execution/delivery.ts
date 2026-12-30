import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { unlink } from 'node:fs/promises'
import { branchState, digest, git, indexEntries, loadFile, repoRoot, type FileData } from './git.js'
import { conflict, equalFile, writeBatch, type Edit } from './files.js'
import { changes, dispose, manifest, prepare, snapshotFile } from './workspace.js'
import { runCheck } from './checks.js'
import type { Change, Workspace } from './types.js'

/** Accommodate normal Git CRLF checkout conversion, without masking edits to the lines. */
function asLF(raw: Buffer) {
  return raw.includes(0) ? raw : Buffer.from(raw.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')
}
function plain(mode: number) {
  return process.platform === 'win32' || !(mode & 0o111) ? '100644' : '100755'
}
function corresponds(head?: FileData, disk?: FileData) {
  if (!head || !disk) return head === disk
  return (
    plain(head.mode) === plain(disk.mode) && (head.raw.equals(disk.raw) || head.raw.equals(asLF(disk.raw)))
  )
}
function checkout(replacement?: FileData, before?: FileData, disk?: FileData): FileData | undefined {
  if (!replacement || !before || !disk) return replacement
  const raw =
    !before.raw.equals(disk.raw) && !replacement.raw.includes(0) && !replacement.raw.includes('\r\n')
      ? Buffer.from(replacement.raw.toString('latin1').replace(/\n/g, '\r\n'), 'latin1')
      : replacement.raw
  return { raw, mode: replacement.mode === before.mode ? disk.mode : replacement.mode }
}

async function assertState(ws: Workspace, expected: Change[]) {
  const meta = await manifest(ws)
  if ((await repoRoot(ws.repo)) !== ws.repo) throw new Error('Путь исходного проекта изменился.')
  const state = await branchState(ws.repo)
  if (state.head !== ws.head || state.branch !== ws.branch)
    throw new Error('Ветка или исходный коммит изменились. Сверьте новую версию.')
  const actual = await changes(ws)
  if (
    !actual.length ||
    actual.length !== expected.length ||
    actual.some((file, i) => {
      const other = expected[i]
      return (
        !other ||
        other.path !== file.path ||
        file.before !== other.before ||
        file.after !== other.after ||
        file.oldMode !== other.oldMode ||
        file.newMode !== other.newMode ||
        file.kind !== other.kind ||
        file.diff !== other.diff
      )
    })
  )
    throw new Error('Набор изменений пуст или отличается от принятой версии.')
  const currentIndex = await indexEntries(ws.repo)
  const edits: Edit[] = []
  for (const change of actual) {
    const name = change.path
    if (meta.excluded.includes(name) || meta.index[name] !== currentIndex[name])
      throw new Error('Содержимое индекса изменилось или файл исключён: ' + name)
    const before = await snapshotFile(ws, meta, name)
    const proposed = await loadFile(ws.path, name)
    if (
      (proposed ? digest(proposed.raw) : null) !== change.after ||
      (proposed?.mode ?? null) !== change.newMode
    )
      throw conflict(name)
    const current = await loadFile(ws.repo, name)
    if (ws.base === 'head') {
      if (!corresponds(before, current)) throw conflict(name, { current, proposed })
      // A locally staged change may coexist with a working file restored back to HEAD.
      const headEntry = (await git(ws.repo, ['ls-tree', '-z', ws.head, '--', name])).toString().split('\t')[0]
      const [mode, , oid] = headEntry.split(' ')
      if (currentIndex[name] !== (oid ? mode + ' ' + oid + ' 0' : undefined))
        throw new Error('В индексе уже есть пользовательская правка: ' + name)
    } else if (!equalFile(before, current)) throw conflict(name, { current, proposed })
    edits.push({
      name,
      expected: current,
      replacement: ws.base === 'head' ? checkout(proposed, before, current) : proposed,
    })
  }
  return edits
}

async function branchEdits(ws: Workspace, edits: Edit[], commands: string[], signal: AbortSignal) {
  if (ws.base === 'head') {
    // Branches use the approved Git-side bytes, not local checkout line endings.
    return Promise.all(edits.map(async (e) => ({ ...e, replacement: await loadFile(ws.path, e.name) })))
  }
  // Rebuild onto the clean commit. Never copy the user's other working changes into the branch.
  const clean = await prepare(ws.repo, 'head', dirname(dirname(ws.path)))
  try {
    if (clean.head !== ws.head) throw new Error('Исходный коммит изменился.')
    const original = await manifest(ws)
    const committed = await manifest(clean)
    const adjusted: Edit[] = []
    for (const e of edits) {
      const before = await snapshotFile(clean, committed, e.name)
      if (committed.excluded.includes(e.name) || !corresponds(before, e.expected))
        throw new Error('У файла есть собственные правки. Для отдельной ветки сверьте его с HEAD: ' + e.name)
      const saved = e.replacement
      const replacement =
        saved && before && e.expected && !before.raw.equals(e.expected.raw)
          ? { raw: asLF(saved.raw), mode: saved.mode }
          : saved
      adjusted.push({ name: e.name, expected: before, replacement })
    }
    const paths = new Set([...Object.keys(original.stamps), ...Object.keys(committed.stamps)])
    let dirty = false
    for (const name of paths) {
      const a = original.stamps[name],
        b = committed.stamps[name]
      if (!a || !b || plain(a.mode) !== plain(b.mode)) {
        dirty = true
        break
      }
      if (
        a.hash !== b.hash &&
        !corresponds(await snapshotFile(clean, committed, name), await snapshotFile(ws, original, name))
      ) {
        dirty = true
        break
      }
    }
    if (dirty) {
      if (!commands.length)
        throw new Error(
          'Для переноса снимка с местными правками в отдельную ветку нужна проверка результата на чистом HEAD.',
        )
      await writeBatch(clean.path, adjusted)
      for (const command of commands) {
        const result = await runCheck(clean, command, signal, () => {})
        if (!result.passed) throw new Error('Проверка на чистом HEAD не прошла: ' + result.output)
      }
    }
    return adjusted
  } finally {
    await dispose(clean)
  }
}

async function createBranch(
  ws: Workspace,
  branch: string,
  expected: Change[],
  edits: Edit[],
  signal: AbortSignal,
) {
  if (!branch || branch.startsWith('-') || branch === 'HEAD' || branch.includes('\0'))
    throw new Error('Укажите допустимое имя новой ветки.')
  const ref = 'refs/heads/' + branch
  await git(ws.repo, ['check-ref-format', ref])
  const zero = '0'.repeat(ws.head.length)
  const index = join(dirname(ws.path), 'index-' + randomUUID())
  const env = { GIT_INDEX_FILE: index }
  try {
    await git(ws.repo, ['read-tree', ws.head], { env })
    const records: string[] = []
    for (const { name, replacement } of edits) {
      if (signal.aborted) throw new Error('Перенос отменён.')
      if (!replacement) records.push('0 ' + zero + '\t' + name + '\0')
      else {
        const oid = (await git(ws.repo, ['hash-object', '-w', '--stdin'], { input: replacement.raw, env }))
          .toString()
          .trim()
        let mode = plain(replacement.mode)
        // Windows does not expose the Git executable bit in a normal file's stat result.
        if (process.platform === 'win32') {
          const old = (await git(ws.repo, ['ls-tree', '-z', ws.head, '--', name])).toString()
          if (old.startsWith('100755 ')) mode = '100755'
        }
        records.push(mode + ' ' + oid + '\t' + name + '\0')
      }
    }
    await git(ws.repo, ['update-index', '-z', '--index-info'], { input: records.join(''), env })
    const tree = (await git(ws.repo, ['write-tree'], { env })).toString().trim()
    const identity = {
      GIT_AUTHOR_NAME: 'PRmission',
      GIT_AUTHOR_EMAIL: 'prmission@localhost',
      GIT_COMMITTER_NAME: 'PRmission',
      GIT_COMMITTER_EMAIL: 'prmission@localhost',
    }
    const commit = (
      await git(ws.repo, ['commit-tree', tree, '-p', ws.head, '-m', 'PRmission: ' + ws.id], {
        env: { ...env, ...identity },
      })
    )
      .toString()
      .trim()
    await assertState(ws, expected)
    if (signal.aborted) throw new Error('Перенос отменён.')
    // Compare-and-create. Neither an existing branch nor the user's index is overwritten.
    await git(ws.repo, ['update-ref', '--no-deref', ref, commit, zero], { env: { ...env, ...identity } })
    return commit
  } finally {
    await unlink(index).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
  }
}

export async function deliver(
  ws: Workspace,
  mode: 'apply' | 'branch',
  branch: string,
  expected: Change[],
  commands: string[] = [],
  signal = new AbortController().signal,
) {
  if (signal.aborted) throw new Error('Перенос отменён.')
  const edits = await assertState(ws, expected)
  if (mode === 'branch') {
    const branchChanges = await branchEdits(ws, edits, commands, signal)
    const commit = await createBranch(ws, branch, expected, branchChanges, signal)
    return { message: 'Создана локальная ветка ' + branch + ' · ' + commit.slice(0, 12) }
  }
  if (mode !== 'apply') throw new Error('Неизвестный режим переноса.')
  if (signal.aborted) throw new Error('Перенос отменён.')
  await writeBatch(ws.repo, edits)
  return { message: 'Применено файлов: ' + edits.length + '. Индекс Git сохранён.' }
}
