import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { executable, execute, redact } from './process.js'
import { currentFiles, manifest } from './workspace.js'
import { checkPath, digest, loadFile } from './git.js'
import type { Workspace, CheckResult, Emit } from './types.js'

/** A check is one argv vector, not a shell program. Preserve Windows path separators. */
export function parseCommand(line: string): [string, ...string[]] {
  if (typeof line !== 'string' || /[\0\r\n]/.test(line)) throw new Error('Укажите одну команду проверки.')
  let arg = '',
    quote = '',
    started = false
  const args: string[] = []
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (quote) {
      if (char === quote) quote = ''
      else if (char === '\\' && line[i + 1] === quote) arg += line[++i]
      else arg += char
    } else if (char === '"' || char === "'") {
      quote = char
      started = true
    } else if (/\s/.test(char)) {
      if (started) args.push(arg)
      started = false
      arg = ''
    } else {
      if (/[|;&<>]/.test(char)) throw new Error('Перенаправления и цепочки команд не поддерживаются.')
      arg += char
      started = true
    }
  }
  if (quote) throw new Error('Закройте кавычки в команде проверки.')
  if (started) args.push(arg)
  if (!args[0]) throw new Error('Проверка не задана.')
  const [command, ...rest] = args
  // On Windows the npm shim is a batch script. Launch its JS entrypoint directly.
  if (process.platform === 'win32' && /^npm(?:\.cmd)?$/i.test(command)) {
    const node = executable('node')
    const cli = join(dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    if (!existsSync(cli)) throw new Error('Не найден npm-cli.js для Node.js.')
    return [node, cli, ...rest]
  }
  return [command, ...rest]
}

export async function runCheck(
  ws: Workspace,
  command: string,
  signal: AbortSignal,
  emit: Emit,
  timeoutMs = 120_000,
): Promise<CheckResult> {
  let temp = ''
  let output = ''
  try {
    await manifest(ws)
    if (signal.aborted) throw new Error('Проверка отменена.')
    const [program, ...args] = parseCommand(command)
    const confirmed = await currentFiles(ws)
    temp = await mkdtemp(join(dirname(ws.path), 'check-'))
    // A disposable copy keeps test artefacts and generated files out of the accepted change set.
    for (const name of Object.keys(confirmed)) {
      if (signal.aborted) throw new Error('Проверка отменена.')
      await checkPath(ws.path, name)
      await mkdir(dirname(join(temp, name)), { recursive: true })
      await copyFile(join(ws.path, name), join(temp, name))
    }
    if (JSON.stringify(await currentFiles({ ...ws, path: temp })) !== JSON.stringify(confirmed))
      throw new Error('Код изменился при подготовке проверки.')
    emit({ type: 'check.started', message: redact(command) })
    const result = await execute(program, args, {
      cwd: temp,
      timeoutMs,
      signal,
      maxBytes: 4 * 1024 * 1024,
      onLine: (line, channel) => {
        const safe = redact(line).slice(0, 4096)
        output = (output + safe + '\n').slice(-64 * 1024)
        emit({ type: 'check.' + channel, message: safe })
      },
    })
    if (JSON.stringify(await currentFiles(ws)) !== JSON.stringify(confirmed))
      throw new Error('Исходная версия изменилась во время проверки.')
    // A successful command that rewrote the tested code did not verify the accepted bytes.
    if (result.code === 0) {
      for (const [name, before] of Object.entries(confirmed)) {
        const after = await loadFile(temp, name)
        if (!after || digest(after.raw) !== before.hash || after.mode !== before.mode)
          throw new Error('Проверка изменила собственный входной файл: ' + name)
      }
    }
    const passed = result.code === 0
    emit({ type: 'check.finished', message: 'Код завершения: ' + result.code })
    return {
      passed,
      status: passed ? 'passed' : 'failed',
      output: output.trim() || 'Код завершения: ' + result.code,
    }
  } catch (error) {
    const reason = redact(error instanceof Error ? error.message : String(error))
    emit({ type: 'check.unknown', message: reason })
    return { passed: false, status: 'unknown', output: (output + reason).trim() }
  } finally {
    if (
      temp &&
      dirname(temp) === dirname(ws.path) &&
      /^check-[a-zA-Z0-9]{6}$/.test(basename(temp)) &&
      (await realpath(temp)) === temp
    )
      await rm(temp, { recursive: true, maxRetries: 3 })
  }
}
