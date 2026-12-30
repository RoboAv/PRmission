import { spawn } from 'node:child_process'
import { accessSync, constants, existsSync, statSync } from 'node:fs'
import { delimiter, extname, isAbsolute, join, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

const windows = process.platform === 'win32'

/** Never let CreateProcess find an executable planted in the project directory. */
export function executable(name: string): string {
  if (!name || /[\r\n\0]/.test(name) || (!isAbsolute(name) && /[\\/]/.test(name)))
    throw new Error('Укажите имя программы в PATH или абсолютный путь.')
  const candidates = isAbsolute(name)
    ? [name]
    : (process.env.PATH ?? '')
        .split(delimiter)
        .map((p) => p.replace(/^"|"$/g, ''))
        .filter(isAbsolute)
        .map((p) => resolve(p, name))
  for (const candidate of candidates) {
    const filename = windows && !extname(candidate) ? candidate + '.exe' : candidate
    if (windows && !/\.exe$/i.test(filename)) continue
    try {
      accessSync(filename, constants.X_OK)
      if (statSync(filename).isFile()) return filename
    } catch {
      /* continue along PATH */
    }
  }
  throw new Error('Не найдена исполняемая программа: ' + name)
}

/** Do not inherit the parent process's IPC, git overrides, injected loaders or credentials. */
export function environment(): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {}
  for (const key of [
    'PATH',
    'HOME',
    'USERPROFILE',
    'USER',
    'USERNAME',
    'SYSTEMROOT',
    'WINDIR',
    'COMSPEC',
    'LOCALAPPDATA',
    'APPDATA',
    'PROGRAMDATA',
    'PROGRAMFILES',
    'PROGRAMFILES(X86)',
    'TMPDIR',
    'TMP',
    'TEMP',
    'HOMEDRIVE',
    'HOMEPATH',
    'PATHEXT',
    'LANG',
    'LC_ALL',
    'XDG_CONFIG_HOME',
    'XDG_CACHE_HOME',
    'XDG_DATA_HOME',
    'CODEX_HOME',
    'TZ',
  ])
    if (process.env[key] !== undefined) result[key] = process.env[key]
  return { ...result, NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0' }
}

export function redact(text: string): string {
  return text
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi, '[ключ скрыт]')
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1***@')
    .replace(
      /\b(?:sk-[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{18,}|AKIA[A-Z0-9]{16})\b/gi,
      '***',
    )
    .replace(
      /((?:password|passwd|access[_-]?key|api[_-]?key|secret|token|authorization)["']?\s*[:=]\s*["']?(?:Bearer\s+)?)[^\s"',}]+/gi,
      '$1***',
    )
}

export type ProcessOptions = {
  cwd: string
  input?: string | Buffer
  timeoutMs?: number
  signal?: AbortSignal
  env?: NodeJS.ProcessEnv
  maxBytes?: number
  onLine?: (line: string, channel: 'stdout' | 'stderr') => void
}

export const killTree = (pid: number) => {
  if (windows) {
    const taskkill = join(process.env.SYSTEMROOT || 'C:\\Windows', 'System32', 'taskkill.exe')
    if (!existsSync(taskkill)) return
    const killer = spawn(taskkill, ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    killer.on('error', () => {
      /* child.kill is the fallback */
    })
    killer.unref()
  } else {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      /* may already be gone */
    }
  }
}

export async function execute(program: string, args: string[], options: ProcessOptions) {
  const file = executable(program)
  const { cwd, signal, input, onLine, timeoutMs = 60_000, maxBytes = 16 * 1024 * 1024 } = options
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647)
    throw new Error('Некорректный лимит времени.')
  if (signal?.aborted) throw new Error('Операция отменена.')
  return new Promise<{ code: number; stdout: Buffer; stderr: string }>((done, reject) => {
    const child = spawn(file, args, {
      shell: false,
      env: options.env ?? environment(),
      cwd,
      detached: !windows,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    let total = 0
    let failure: Error | undefined
    let fallback: NodeJS.Timeout | undefined
    const fail = (error: Error) => {
      if (failure) return
      failure = error
      if (child.pid) {
        killTree(child.pid)
        fallback = setTimeout(() => {
          child.kill('SIGKILL')
          child.stdout.destroy()
          child.stderr.destroy()
          child.stdin.destroy()
        }, 1500)
        fallback.unref()
      }
    }
    const abort = () => fail(new Error('Операция отменена.'))
    signal?.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(() => fail(new Error('Истекло время ожидания процесса.')), timeoutMs)
    const listen = (channel: 'stdout' | 'stderr', chunks: Buffer[]) => {
      const decoder = new StringDecoder('utf8')
      let pending = ''
      const lines = (value: string, flush = false) => {
        if (!onLine || failure) return
        const complete = (pending + value).split(/\r?\n/)
        pending = flush ? '' : complete.pop()!
        try {
          for (const line of complete) if (line) onLine(line, channel)
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)))
        }
      }
      child[channel].on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total > maxBytes) return fail(new Error('Превышен лимит размера вывода процесса.'))
        if (!failure) {
          chunks.push(chunk)
          if (onLine) lines(decoder.write(chunk))
        }
      })
      child[channel].on('end', () => lines(decoder.end(), true))
      child[channel].on('error', fail)
    }
    listen('stdout', stdout)
    listen('stderr', stderr)
    child.on('error', fail)
    child.stdin.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE' && error.code !== 'EOF') fail(error)
    })
    child.on('close', (code, reason) => {
      clearTimeout(timer)
      clearTimeout(fallback)
      signal?.removeEventListener('abort', abort)
      if (failure) reject(failure)
      else if (code === null) reject(new Error('Процесс прерван (' + (reason ?? 'unknown') + ').'))
      else done({ code, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr).toString('utf8') })
    })
    child.stdin.end(input)
  })
}
