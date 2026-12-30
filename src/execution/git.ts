import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { environment, execute, redact } from './process.js'

export const maxFileBytes = 16 * 1024 * 1024
export const maxProjectBytes = 384 * 1024 * 1024
export const digest = (buf: string | Buffer) => createHash('sha256').update(buf).digest('hex')
export const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT'
export function inside(root: string, path: string) {
  const rel = relative(root, path)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

/** Portable Git names only. In particular reject NTFS streams, devices, short names for .git and submodules. */
export function checkName(name: string) {
  if (
    !name ||
    typeof name !== 'string' ||
    /[\0-\x1f\\:<>"|?*\uFFFD]/.test(name) ||
    name
      .split('/')
      .some(
        (s) =>
          !s ||
          /[. ]$/.test(s) ||
          /^(?:\.git|git~\d+|\.git~\d+|(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?)$/i.test(s),
      )
  ) {
    throw new Error('Небезопасный путь файла: ' + name)
  }
}
export function privateName(name: string) {
  return name
    .split('/')
    .some((s) =>
      /^(?:\.ssh|\.aws|\.gnupg|\.codex|\.env(?:\..+)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|id_(?:rsa|ed25519|dsa|ecdsa)|credentials(?:\.json)?|secrets?(?:\.\w+)?|.*\.(?:pem|key|p12|pfx|jks))$/i.test(
        s,
      ),
    )
}
export function checkSourceName(name: string) {
  checkName(name)
  if (privateName(name)) throw new Error('Доступ к потенциально секретному файлу запрещён: ' + name)
}
export function utf8(buffer: Buffer) {
  if (buffer.includes(0)) throw new Error('Ожидался текстовый файл UTF-8.')
  const text = buffer.toString('utf8')
  if (!Buffer.from(text).equals(buffer)) throw new Error('Кодировка файла отличается от UTF-8.')
  return text
}

export async function stat(path: string) {
  return lstat(path).catch((e: unknown) => {
    if (!missing(e)) throw e
    return undefined
  })
}

/** Do not follow symlinks, junctions, stale file references or hard links. */
export async function checkPath(root: string, name: string) {
  checkSourceName(name)
  const parts = name.split('/')
  let path = root
  const rootStat = await lstat(root)
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || relative(root, await realpath(root)))
    throw new Error('Путь к папке был заменён.')
  for (let i = 0; i < parts.length; i++) {
    path = join(path, parts[i])
    const st = await stat(path)
    if (!st) return undefined
    if (st.isSymbolicLink() || (i === parts.length - 1 ? !st.isFile() || st.nlink !== 1 : !st.isDirectory()))
      throw new Error('Переход по ссылке или через специальный файл запрещён: ' + name)
    if (i === parts.length - 1) {
      const actual = await realpath(path)
      if (!inside(root, actual) || actual !== path)
        throw new Error('Путь или регистр имени отличается от ожидаемого: ' + name)
      if (st.size > maxFileBytes) throw new Error('Файл больше 16 МиБ: ' + name)
      return st
    }
  }
  return undefined
}

export type FileData = { raw: Buffer; mode: number }
export async function loadFile(root: string, name: string): Promise<FileData | undefined> {
  const st = await checkPath(root, name)
  if (!st) return undefined
  return { raw: await readFile(join(root, name)), mode: st.mode & 0o777 }
}
export async function readSource(root: string, name: string): Promise<string> {
  const result = await loadFile(await realpath(root), name)
  if (!result) throw new Error('Файл не найден: ' + name)
  return utf8(result.raw)
}

export type GitOptions = {
  input?: string | Buffer
  env?: NodeJS.ProcessEnv
  allowDifference?: boolean
  maxBytes?: number
}
export async function git(cwd: string, args: string[], options: GitOptions = {}) {
  const result = await execute(
    'git',
    [
      '--no-pager',
      '--literal-pathspecs',
      '-c',
      'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'),
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.quotePath=false',
      '-c',
      'commit.gpgSign=false',
      ...args,
    ],
    {
      cwd,
      input: options.input,
      maxBytes: options.maxBytes ?? 32 * 1024 * 1024,
      env: {
        ...environment(),
        GIT_OPTIONAL_LOCKS: '0',
        GIT_NO_LAZY_FETCH: '1',
        GIT_NO_REPLACE_OBJECTS: '1',
        ...options.env,
      },
    },
  )
  if (result.code !== 0 && !(options.allowDifference && result.code === 1))
    throw new Error(redact(result.stderr.trim().slice(0, 1800)) || 'Git завершился с ошибкой ' + result.code)
  return result.stdout
}
export async function branchState(repo: string) {
  const head = (await git(repo, ['rev-parse', '--verify', 'HEAD^{commit}'])).toString().trim()
  const branch = (await git(repo, ['symbolic-ref', '--short', '--quiet', 'HEAD'], { allowDifference: true }))
    .toString()
    .trim()
  return { head, branch: branch || '(detached HEAD)' }
}
export async function repoRoot(path: string) {
  if (!isAbsolute(path)) throw new Error('Требуется полный путь к локальному репозиторию.')
  const repo = await realpath(resolve(path))
  const root = (await git(repo, ['rev-parse', '--show-toplevel'])).toString().trimEnd()
  if (relative(repo, await realpath(root))) throw new Error('Выберите корневую папку Git-репозитория.')
  return repo
}

export type Entry = { name: string; mode: string; oid: string }
export async function tree(repo: string, head: string) {
  const out = await git(repo, ['ls-tree', '-r', '-z', '--full-tree', head])
  return out
    .toString()
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const i = line.indexOf('\t')
      const [mode, , oid] = line.slice(0, i).split(' ')
      const name = line.slice(i + 1)
      checkName(name)
      return { name, mode, oid }
    })
}

export async function indexEntries(repo: string) {
  const raw = await git(repo, ['ls-files', '--stage', '-z'])
  const index: Record<string, string> = Object.create(null)
  for (const line of raw.toString().split('\0').filter(Boolean)) {
    const i = line.indexOf('\t')
    const name = line.slice(i + 1)
    checkName(name)
    const entry = line.slice(0, i)
    if (!entry.endsWith(' 0')) throw new Error('Сначала разрешите конфликт индекса: ' + name)
    index[name] = entry
  }
  return index
}
export async function sourceNames(repo: string) {
  const raw = await git(repo, [
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
    '--deduplicate',
  ])
  const files: string[] = [],
    excluded: string[] = []
  for (const name of raw.toString().split('\0').filter(Boolean)) {
    if (name.endsWith('/')) {
      excluded.push(name)
      continue
    }
    checkName(name)
    if (privateName(name)) excluded.push(name)
    else files.push(name)
  }
  return { files: files.sort(), excluded }
}

export async function inspectRepo(path: string) {
  const repo = await repoRoot(path)
  const state = await branchState(repo)
  const { files } = await sourceNames(repo)
  const status = await git(repo, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=normal',
    '--ignore-submodules=all',
  ])
  return { ...state, dirty: status.length > 0, files }
}

/** Read committed blobs without activating checkout filters, local hooks, alternates or remote fetch. */
export async function forBlobs(
  repo: string,
  entries: Entry[],
  fn: (entry: Entry, data: Buffer) => Promise<void>,
) {
  // Split on sizes before requesting content to bound the memory footprint of each batch.
  const sizes = await git(repo, ['cat-file', '--batch-check=%(objectsize)'], {
    input: entries.map((e) => e.oid + '\n').join(''),
  })
  const numbers = sizes.toString().trimEnd().split('\n').map(Number)
  if (entries.some((entry, i) => !Number.isSafeInteger(numbers[i]) || numbers[i] > maxFileBytes))
    throw new Error('Не удалось получить исходный файл или его размер превышает 16 МиБ.')
  if (numbers.reduce((a, b) => a + b, 0) > maxProjectBytes)
    throw new Error('Размер снимка превышает 384 МиБ.')
  let next = 0
  while (next < entries.length) {
    const start = next
    let size = 0
    do {
      size += numbers[next++]
    } while (next < entries.length && next - start < 2048 && size + numbers[next] < 24 * 1024 * 1024)
    const batch = entries.slice(start, next)
    const data = await git(repo, ['cat-file', '--batch'], { input: batch.map((e) => e.oid + '\n').join('') })
    let pos = 0
    for (const entry of batch) {
      const eol = data.indexOf(10, pos)
      const [oid, type, length] = data.toString('ascii', pos, eol).split(' ')
      if (oid !== entry.oid || type !== 'blob' || !Number.isSafeInteger(Number(length)))
        throw new Error('Git не вернул исходный файл: ' + entry.name)
      const end = eol + 1 + Number(length)
      await fn(entry, data.subarray(eol + 1, end))
      pos = end + 1
    }
  }
}
