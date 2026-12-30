import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { runAppServer } from './codex.js'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { checkSourceName, loadFile, utf8, type FileData } from './git.js'
import { execute, redact } from './process.js'
import { applyProposals, manifest, verifyBase } from './workspace.js'
import type { Agent, AgentInfo, AgentRequest, Emit, Workspace } from './types.js'

const modes = ['research', 'requirements', 'plan', 'implement'] as const
const protocol = 'prmission/1'
const proposals = {
  type: 'object',
  additionalProperties: false,
  required: ['text', 'files'],
  properties: {
    text: { type: 'string' },
    files: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['path', 'content'],
        properties: { path: { type: 'string' }, content: { type: ['string', 'null'] } },
      },
    },
  },
}
type Context = { path: string; content: string | null; editable: boolean }
type Job = {
  protocol: string
  type: 'task'
  mode: AgentRequest['mode']
  prompt: string
  files: Context[]
  schema?: Record<string, unknown>
}
export type Invocation = {
  agent: Agent
  job: Job
  signal: AbortSignal
  timeoutMs: number
  emit: Emit
  cwd: string
}
type Adapter = {
  probe(agent: Agent, cwd: string, signal?: AbortSignal): Promise<AgentInfo>
  invoke(invocation: Invocation): Promise<string>
}

function jsonObject(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed as Record<string, unknown>
  } catch {
    /* fail closed */
  }
  throw new Error('Исполнитель вернул некорректный JSON.')
}

/** Validate the object/array/enum subset used by PRmission, even for external agents. */
function validate(value: unknown, schema: Record<string, unknown>, at = '$'): void {
  const fail = () => {
    throw new Error('Неверная структура ответа агента в ' + at)
  }
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
  const types = Array.isArray(schema.type) ? schema.type : [schema.type]
  if (schema.type && !types.includes(kind) && !(types.includes('integer') && Number.isInteger(value))) fail()
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) fail()
  if (schema.const !== undefined && schema.const !== value) fail()
  if (Array.isArray(value) && schema.items) {
    value.forEach((v, i) => validate(v, schema.items as Record<string, unknown>, at + '[' + i + ']'))
  } else if (kind === 'object') {
    const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>
    if (Array.isArray(schema.required) && schema.required.some((k) => !Object.hasOwn(value as object, k)))
      fail()
    for (const [key, item] of Object.entries(value as object)) {
      if (Object.hasOwn(properties, key)) validate(item, properties[key], at + '.' + key)
      else if (schema.additionalProperties === false) fail()
    }
  }
}

async function temporary<T>(fn: (cwd: string) => Promise<T>) {
  const parent = await realpath(tmpdir())
  const cwd = await mkdtemp(join(parent, 'prmission-agent-'))
  try {
    return await fn(cwd)
  } finally {
    if (
      dirname(cwd) === parent &&
      /^prmission-agent-[a-zA-Z0-9]{6}$/.test(basename(cwd)) &&
      (await realpath(cwd)) === cwd
    )
      await rm(cwd, { recursive: true, maxRetries: 3 })
  }
}

function refuse(emit: Emit, reason: string): never {
  const message = 'Запрос на расширение прав отклонён: ' + reason
  emit({ type: 'permission.denied', message })
  throw new Error(message)
}
function failure(stderr: string, code: number) {
  const detail = redact(stderr.trim()).slice(-1500)
  if (/(?:unauthori[sz]ed|sign in|authenticate|login|401\b)/i.test(detail))
    return new Error('Проверьте авторизацию агента. ' + detail)
  return new Error('Процесс агента завершился с кодом ' + code + '. ' + detail)
}

const external: Adapter = {
  async probe(agent, cwd, signal) {
    const probe = await execute(agent.command, [...agent.args, '--prmission-info'], {
      cwd,
      signal,
      timeoutMs: 8000,
      maxBytes: 64 * 1024,
    })
    if (probe.code !== 0) throw failure(probe.stderr, probe.code)
    const info = jsonObject(probe.stdout.toString('utf8'))
    if (
      info.protocol !== protocol ||
      info.access !== 'proposals' ||
      typeof info.version !== 'string' ||
      !Array.isArray(info.modes) ||
      !info.modes.length ||
      info.modes.some((m) => !modes.includes(m))
    )
      throw new Error('Нужен протокол prmission/1 с поддержкой предложений без прямой записи.')
    return {
      available: true,
      version: info.version.slice(0, 128),
      adapterVersion: protocol,
      modes: info.modes,
      message: 'Подключён ' + agent.name + ' · ' + info.version.slice(0, 128) + ' · ' + info.modes.join(', '),
    }
  },
  async invoke({ agent, job, cwd, emit, signal, timeoutMs }) {
    let result: string | undefined
    const run = await execute(agent.command, [...agent.args, '--prmission-run'], {
      cwd,
      signal,
      timeoutMs,
      input: JSON.stringify(job) + '\n',
      onLine: (line, channel) => {
        if (channel === 'stderr') return
        const event = jsonObject(line)
        if (result !== undefined) throw new Error('После результата пришли дополнительные данные.')
        if (event.type === 'progress' && typeof event.message === 'string')
          emit({ type: 'progress', message: redact(event.message).slice(0, 1000) })
        else if (event.type === 'permission')
          refuse(emit, String(event.action ?? 'внешнее действие').slice(0, 80))
        else if (event.type === 'error')
          throw new Error(redact(String(event.message ?? 'Ошибка агента')).slice(0, 1500))
        else if (event.type === 'result' && event.value !== undefined) {
          if (
            typeof event.value !== 'string' &&
            !job.schema &&
            job.mode !== 'implement' &&
            event.value !== null &&
            typeof event.value === 'object' &&
            Object.hasOwn(event.value, 'files')
          )
            refuse(emit, 'Изменение файлов до допуска реализации.')
          result = typeof event.value === 'string' ? event.value : JSON.stringify(event.value)
        } else throw new Error('Неизвестное событие исполнителя.')
      },
    })
    if (run.code !== 0) throw failure(run.stderr, run.code)
    if (result === undefined) throw new Error('Исполнитель не прислал итоговый ответ.')
    return result
  },
}

const codex: Adapter = {
  async probe(agent, cwd, signal) {
    if (agent.args.length) throw new Error('Встроенный адаптер не допускает подмены параметров Codex.')
    const opts = { cwd, timeoutMs: 8000, signal, maxBytes: 256 * 1024 }
    const version = await execute(agent.command, ['--version'], opts)
    if (version.code) throw failure(version.stderr, version.code)
    const label = version.stdout.toString().trim().slice(0, 128)
    const help = await execute(agent.command, ['app-server', '--help'], opts)
    if (help.code || !label.includes('codex') || !help.stdout.toString().includes('stdio'))
      throw new Error('Требуется версия Codex с поддержкой App Server через stdio.')
    return {
      available: true,
      message: label + ' · App Server. Авторизация проверяется при запуске.',
      adapterVersion: 'codex-app-server/2',
      version: label,
      modes: [...modes],
    }
  },
  invoke: runAppServer,
}

const registry: Record<Agent['kind'], Adapter> = { codex, external }
function adapterFor(agent: Agent) {
  if (
    !agent ||
    !agent.id ||
    !Object.hasOwn(registry, agent.kind) ||
    !Array.isArray(agent.args) ||
    agent.args.some((a) => typeof a !== 'string' || a.includes('\0'))
  )
    throw new Error('Неизвестный или некорректно настроенный адаптер.')
  return registry[agent.kind]
}
export async function agentInfo(agent: Agent, verifySession = false): Promise<AgentInfo> {
  try {
    return await temporary(async (cwd) => {
      const info = await adapterFor(agent).probe(agent, cwd)
      if (verifySession && info.available && agent.kind === 'codex') {
        await runAppServer({
          agent,
          cwd,
          timeoutMs: 20_000,
          signal: new AbortController().signal,
          emit: () => {},
        })
        info.message =
          info.version + ' · Сессия открыта, изоляция подтверждена. Запрос к модели не отправлялся.'
      }
      return info
    })
  } catch (error) {
    return { available: false, message: redact(error instanceof Error ? error.message : String(error)) }
  }
}

export async function runAgent(
  agent: Agent,
  ws: Workspace,
  request: AgentRequest,
  signal: AbortSignal,
  emit: Emit,
) {
  const { mode, allowedFiles, prompt, timeoutMs } = request
  if (!modes.includes(mode) || !prompt.trim() || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1)
    throw new Error('Проверьте задание, режим и ограничение времени.')
  if (mode === 'implement' && !allowedFiles.length) throw new Error('Нет разрешённых файлов для реализации.')
  if (signal.aborted) throw new Error('Операция отменена.')
  await verifyBase(ws)
  const meta = await manifest(ws)
  const editable = new Set(mode === 'implement' ? allowedFiles : [])
  const permitted = new Map<string, FileData | undefined>()
  const files: Context[] = []
  let size = 0
  for (const path of new Set([...allowedFiles, ...(request.contextFiles ?? [])])) {
    checkSourceName(path)
    if (meta.excluded.includes(path)) throw new Error('Путь исключён из снимка: ' + path)
    const file = await loadFile(ws.path, path)
    if (!file && !editable.has(path)) throw new Error('В контексте нет файла: ' + path)
    if ((size += file?.raw.length ?? 0) > 2 * 1024 * 1024)
      throw new Error('Контекст превышает 2 МиБ. Выберите меньше файлов.')
    const content = file ? utf8(file.raw) : null
    if (content && redact(content) !== content)
      throw new Error('В содержимом найдены признаки секретов: ' + path)
    if (editable.has(path)) permitted.set(path, file)
    files.push({ path, content, editable: editable.has(path) })
  }
  const schema = mode === 'implement' ? proposals : request.schema
  const job: Job = { protocol, type: 'task', mode, prompt, files, schema }
  const adapter = adapterFor(agent)
  const response = await temporary(async (cwd) => {
    const info = await adapter.probe(agent, cwd, signal)
    if (!info.available || !info.modes?.includes(mode))
      throw new Error('Адаптер не поддерживает режим ' + mode)
    emit({
      type: 'agent.started',
      message: [agent.name, info.adapterVersion, info.version, mode, ws.snapshotId.slice(0, 12)].join(' · '),
    })
    return adapter.invoke({ agent, job, signal, timeoutMs, emit, cwd })
  })
  if (signal.aborted) throw new Error('Операция отменена.')
  await verifyBase(ws)
  if (!response.trim()) throw new Error('Пустой ответ агента.')
  if (schema) {
    const value = jsonObject(response)
    validate(value, schema)
    if (mode === 'implement') {
      if (signal.aborted) throw new Error('Операция отменена.')
      const proposals = value.files as { path: string; content: string | null }[]
      await applyProposals(ws, permitted, proposals)
      emit({
        type: 'agent.applied',
        message: 'Обработано предложений в изолированной копии: ' + proposals.length,
      })
      return { text: redact(String(value.text)) }
    }
  }
  return { text: response }
}
