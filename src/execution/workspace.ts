import { randomUUID } from 'node:crypto'
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import {
  branchState,
  checkName,
  checkSourceName,
  digest,
  forBlobs,
  git,
  indexEntries,
  inside,
  loadFile,
  maxFileBytes,
  maxProjectBytes,
  privateName,
  repoRoot,
  sourceNames,
  tree,
  utf8,
  type FileData,
} from './git.js'
import { conflict, equalFile, writeBatch, type Edit } from './files.js'
import { redact } from './process.js'
import type { Change, Workspace } from './types.js'
export { readSource, inspectRepo } from './git.js'
export { deliver } from './delivery.js'

type FileStamp = { hash: string; mode: number }
type Manifest = {
  id: string
  repo: string
  path: string
  head: string
  branch: string
  base: Workspace['base']
  index: Record<string, string>
  stamps: Record<string, FileStamp>
  excluded: string[]
}
const stamp = (file: FileData): FileStamp => ({ hash: digest(file.raw), mode: file.mode })
const isMatch = (a?: FileStamp, b?: FileStamp) => a?.hash === b?.hash && a?.mode === b?.mode
export const baseline = (ws: Workspace) => join(dirname(ws.path), 'base')

export async function manifest(ws: Workspace): Promise<Manifest> {
  const root = dirname(ws.path)
  if (
    !isAbsolute(root) ||
    basename(ws.path) !== 'work' ||
    !/^prm-[a-zA-Z0-9]{6}$/.test(basename(root)) ||
    relative(root, await realpath(root)) ||
    inside(ws.repo, root) ||
    inside(root, ws.repo)
  )
    throw new Error('Не удалось подтвердить расположение изолированной копии.')
  for (const folder of [ws.path, baseline(ws)]) {
    const info = await lstat(folder)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Рабочая папка подменена.')
  }
  const marker = join(root, 'manifest.json')
  const ms = await lstat(marker)
  if (!ms.isFile() || ms.nlink !== 1) throw new Error('Файл снимка подменён.')
  const raw = await readFile(marker, 'utf8')
  if (digest(raw) !== ws.snapshotId) throw new Error('Снимок был изменён.')
  const meta: Manifest = JSON.parse(raw)
  for (const prop of ['id', 'repo', 'path', 'head', 'branch', 'base'] as const)
    if (ws[prop] !== meta[prop]) throw new Error('Изолированная копия не относится к этому проекту.')
  Object.setPrototypeOf(meta.stamps, null)
  Object.setPrototypeOf(meta.index, null)
  return meta
}

export async function prepare(path: string, base: 'head' | 'working', workRoot: string): Promise<Workspace> {
  const repo = await repoRoot(path)
  if ((base !== 'head' && base !== 'working') || !isAbsolute(workRoot) || inside(repo, resolve(workRoot)))
    throw new Error('Выберите папку снимков за пределами репозитория.')
  await mkdir(workRoot, { recursive: true, mode: 0o700 })
  const parent = await realpath(workRoot)
  if (inside(repo, parent)) throw new Error('Папка снимков должна находиться вне репозитория.')
  const state = await branchState(repo)
  const index = await indexEntries(repo)
  const root = await mkdtemp(join(parent, 'prm-'))
  try {
    const work = join(root, 'work')
    const origin = join(root, 'base')
    await mkdir(work)
    await mkdir(origin)
    const stamps: Record<string, FileStamp> = Object.create(null)
    const excluded = new Set<string>()
    let bytes = 0
    const store = async (name: string, data: FileData) => {
      if ((bytes += data.raw.length) > maxProjectBytes) throw new Error('Размер снимка превышает 384 МиБ.')
      const src = join(origin, name)
      const dst = join(work, name)
      await mkdir(dirname(src), { recursive: true })
      await mkdir(dirname(dst), { recursive: true })
      await writeFile(src, data.raw, { flag: 'wx', mode: 0o600 })
      await chmod(src, data.mode)
      await copyFile(src, dst)
      await chmod(dst, data.mode)
      stamps[name] = stamp({ raw: data.raw, mode: (await lstat(dst)).mode & 0o777 })
    }
    if (base === 'head') {
      const blobs = (await tree(repo, state.head)).filter((entry) => {
        const allowed = /^100(644|755)$/.test(entry.mode) && !privateName(entry.name)
        if (!allowed) excluded.add(entry.name)
        return allowed
      })
      await forBlobs(repo, blobs, async (entry, raw) => {
        await store(entry.name, { raw, mode: entry.mode === '100755' ? 0o755 : 0o644 })
      })
    } else {
      const names = await sourceNames(repo)
      for (const name of names.excluded) excluded.add(name)
      for (const name of names.files) {
        if (/^(120000|160000) /.test(index[name])) {
          excluded.add(name)
          continue
        }
        const current = await loadFile(repo, name)
        if (current) await store(name, current)
      }
    }
    const nextState = await branchState(repo)
    if (
      state.head !== nextState.head ||
      state.branch !== nextState.branch ||
      JSON.stringify(index) !== JSON.stringify(await indexEntries(repo))
    )
      throw new Error('Исходная версия Git изменилась при подготовке копии.')
    const meta: Manifest = {
      ...state,
      id: randomUUID(),
      path: work,
      repo,
      base,
      index,
      stamps,
      excluded: [...excluded],
    }
    const raw = JSON.stringify(meta)
    await writeFile(join(root, 'manifest.json'), raw, { flag: 'wx', mode: 0o600 })
    return {
      id: meta.id,
      path: work,
      repo,
      ...state,
      base,
      snapshotId: digest(raw),
      files: Object.keys(stamps).sort(),
      excluded: meta.excluded,
    }
  } catch (error) {
    if (
      dirname(root) === parent &&
      /^prm-[a-zA-Z0-9]{6}$/.test(basename(root)) &&
      (await realpath(root)) === root
    )
      await rm(root, { recursive: true, force: true })
    throw error
  }
}

export async function dispose(ws: Workspace) {
  await manifest(ws)
  const root = dirname(ws.path)
  await rm(root, { recursive: true, maxRetries: 3, retryDelay: 150 })
}

export async function verifyBase(ws: Workspace) {
  const meta = await manifest(ws)
  if ((await repoRoot(ws.repo)) !== ws.repo) throw new Error('Путь проекта изменился.')
  const state = await branchState(ws.repo)
  if (state.head !== meta.head || state.branch !== meta.branch)
    throw new Error('Ветка или исходный коммит изменились. Сверьте новую версию.')
  if (ws.base === 'head') return
  const index = await indexEntries(ws.repo)
  for (const name of new Set([...Object.keys(meta.index), ...Object.keys(index)]))
    if (meta.index[name] !== index[name]) throw new Error('Индекс Git изменился: ' + name)
  const names = await sourceNames(ws.repo)
  for (const name of new Set([...names.files, ...Object.keys(meta.stamps)])) {
    if (/^(120000|160000) /.test(index[name])) continue
    const current = await loadFile(ws.repo, name)
    if (!isMatch(current && stamp(current), meta.stamps[name])) throw conflict(name)
  }
}

export async function snapshotFile(ws: Workspace, meta: Manifest, name: string) {
  const original = await loadFile(baseline(ws), name)
  if (!isMatch(original && stamp(original), meta.stamps[name]))
    throw new Error('Исходный снимок повреждён: ' + name)
  return original
}

export async function stageFile(ws: Workspace, name: string, code: string, original: string) {
  const meta = await manifest(ws)
  checkSourceName(name)
  if (meta.excluded.includes(name)) throw new Error('Файл исключён из снимка: ' + name)
  const current = await loadFile(ws.path, name)
  if ((current ? utf8(current.raw) : '') !== original) throw conflict(name)
  const raw = Buffer.from(code, 'utf8')
  if (raw.length > maxFileBytes || utf8(raw) !== code) throw new Error('Ожидался UTF-8 до 16 МиБ.')
  const replacement = { raw, mode: current?.mode ?? 0o644 }
  if (!equalFile(current, replacement)) await writeBatch(ws.path, [{ name, expected: current, replacement }])
}

/** The adapter may propose file values. It never names the repository or the destination directory. */
export async function applyProposals(
  ws: Workspace,
  permitted: Map<string, FileData | undefined>,
  proposals: { path: string; content: string | null }[],
) {
  const meta = await manifest(ws)
  const edits: Edit[] = []
  let size = 0
  for (const proposal of proposals) {
    if (
      !proposal ||
      typeof proposal.path !== 'string' ||
      !(typeof proposal.content === 'string' || proposal.content === null)
    )
      throw new Error('Неверная структура предложения агента.')
    const { path, content } = proposal
    checkSourceName(path)
    if (!permitted.has(path) || meta.excluded.includes(path))
      throw new Error('Агент запросил запись вне разрешённой области: ' + path)
    const expected = permitted.get(path)
    if (content === null && !expected) throw new Error('Запрошено удаление отсутствующего файла: ' + path)
    const replacement =
      content === null ? undefined : { raw: Buffer.from(content), mode: expected?.mode ?? 0o644 }
    if (replacement && (utf8(replacement.raw) !== content || (size += replacement.raw.length) > maxFileBytes))
      throw new Error('Недопустимое содержимое предложения агента.')
    edits.push({ name: path, expected, replacement })
  }
  await writeBatch(ws.path, edits)
}

export async function currentFiles(ws: Workspace): Promise<Record<string, FileStamp>> {
  const result: Record<string, FileStamp> = Object.create(null)
  let size = 0
  const stack = ['']
  while (stack.length) {
    const prefix = stack.pop()!
    for (const item of await readdir(join(ws.path, prefix), { withFileTypes: true })) {
      const name = prefix + item.name
      checkName(name)
      if (item.isDirectory() && !item.isSymbolicLink()) stack.push(name + '/')
      else {
        const actual = await loadFile(ws.path, name)
        if (!actual) throw conflict(name)
        if ((size += actual.raw.length) > maxProjectBytes) throw new Error('Размер снимка превышает 384 МиБ.')
        result[name] = stamp(actual)
      }
    }
  }
  return result
}

export async function changes(ws: Workspace): Promise<Change[]> {
  const meta = await manifest(ws)
  const current = await currentFiles(ws)
  const names = [...new Set([...Object.keys(meta.stamps), ...Object.keys(current)])].sort()
  const result: Change[] = []
  for (const name of names) {
    const before = meta.stamps[name]
    const after = current[name]
    if (isMatch(before, after)) continue
    await snapshotFile(ws, meta, name)
    const a = before ? 'base/' + name : '/dev/null'
    const b = after ? 'work/' + name : '/dev/null'
    const patch = await git(
      dirname(ws.path),
      ['diff', '--no-index', '--no-color', '--no-ext-diff', '--no-textconv', '--', a, b],
      { allowDifference: true, maxBytes: 64 * 1024 * 1024 },
    )
    const info = patch.length > 256 * 1024 ? '\n… Показаны первые 256 КиБ разницы.' : ''
    result.push({
      path: name,
      kind: !before ? 'added' : !after ? 'deleted' : 'modified',
      diff: redact(patch.subarray(0, 256 * 1024).toString('utf8')) + info,
      before: before?.hash ?? null,
      after: after?.hash ?? null,
      oldMode: before?.mode ?? null,
      newMode: after?.mode ?? null,
    })
  }
  return result
}
