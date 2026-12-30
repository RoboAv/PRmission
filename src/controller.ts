import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { Store } from './store'
import * as io from './execution'
import { redact } from './execution/process'
import { analyse } from './model'
import { compareAgentChanges, summarizeLattice } from './lattice/workspace'
import { inspect, mergeAnalysis } from './diagram/graphs'
import { approveBoard, details, editBoard, latest } from './diagram/model'
import { checkSourceName } from './execution/git'
import { parseProposal, request, strings, validatePlan, validateReqs } from './proposals'
import {
  ensure,
  newProject,
  demo,
  demoFiles,
  exampleChange,
  acceptStep,
  agentOf,
  doneAll,
  clearAssessment,
  stepOf,
  checkReady,
  invalidate,
  now,
  planErrors,
  recordEvent,
  reqErrors,
  type Project,
  type Settings,
} from './domain'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
function settings(p: Project, c: Settings) {
  ensure(
    c &&
      Array.isArray(c.agents) &&
      c.agents.length > 0 &&
      c.agents.every(
        (a) =>
          a &&
          typeof a.id === 'string' &&
          typeof a.name === 'string' &&
          a.name.trim() &&
          typeof a.command === 'string' &&
          a.command.trim() &&
          ['codex', 'external'].includes(a.kind) &&
          strings(a.args),
      ) &&
      c.agents.some((a) => a.id === c.current) &&
      new Set(c.agents.map((a) => a.id)).size === c.agents.length,
    'Проверьте список подключений.',
  )
  ensure(
    ['branch', 'auto', 'manual'].includes(c.mode) &&
      typeof c.branch === 'string' &&
      c.base === p.settings.base &&
      strings(c.context) &&
      c.context.every((f) => p.files.includes(f)),
    'Проверьте параметры передачи и список файлов.',
  )
  ensure(
    Number.isSafeInteger(c.timeout) &&
      c.timeout >= 1 &&
      c.timeout <= 3600 &&
      Number.isSafeInteger(c.maxCalls) &&
      c.maxCalls >= 1 &&
      [c.cost, c.budget].every((x) => Number.isFinite(x) && x >= 0) &&
      (!c.budget || c.cost > 0),
    'Проверьте лимиты. Для бюджета задайте стоимость запроса.',
  )
  if (!same(p.settings.context, c.context) && p.reqOK) invalidate(p, 'Изменился доступный контекст', true)
  else if (
    !same(
      agentOf(p),
      c.agents.find((a) => a.id === c.current),
    ) &&
    p.approved &&
    !p.delivered
  )
    invalidate(p, 'Изменилось подключение агента')
  p.settings = c
  recordEvent(p, 'Настройки сохранены', agentOf(p).name + ' · ' + c.mode, {
    context: c.context,
    agent: c.current,
    mode: c.mode,
  })
}
function delta(old: io.Change[], current: io.Change[]) {
  const names = new Set([...old, ...current].map((x) => x.path))
  return [...names].filter(
    (f) =>
      !same(
        old.find((x) => x.path === f),
        current.find((x) => x.path === f),
      ),
  )
}
async function assess(p: Project) {
  clearAssessment(p)
  const s = checkReady(p)
  const changed = delta(p.done.length ? p.accepted : (p.retained ?? []), p.changes)
  const unexpected = changed.filter((f) => !s.files.includes(f))
  ensure(
    !unexpected.length,
    'Изменение за границами шага. Нужен пересмотр плана или новый снимок. Файлы — ' + unexpected.join(', '),
  )
  ensure(changed.length || p.changes.some((c) => s.files.includes(c.path)), 'Нет изменений по этому шагу.')
  const alerts = new Set<string>()
  if (p.ws) {
    const root = p.ws.path
    const notes = await compareAgentChanges(
      p.lattice,
      p.changes.filter((c) => s.files.includes(c.path)),
      (path) => io.readSource(root, path),
    )
    for (const note of notes) alerts.add(note)
  }
  for (const line of p.report.split(/\r?\n/)) if (/^РЕШЕНИЕ:/i.test(line)) alerts.add(line)
  for (const change of p.changes.filter((c) => s.files.includes(c.path))) {
    for (const line of change.diff.split(/\r?\n/)) {
      if (
        /^\+(?!\+)/.test(line) &&
        /hidden|allrows|\.rows\b|delete\b|drop\b|fetch\(|https?:|exec\(|process\.env|disabled|skip\(/i.test(
          line,
        )
      )
        alerts.add(change.path + ' · ' + line.slice(1, 180).trim())
    }
  }
  alerts.add('Проверены все изменения шага и соответствие согласованному поведению.')
  p.issues = [...alerts]
  p.started = true
}
export class Controller {
  store: Store
  root: string
  active?: AbortController
  emit: io.Emit
  constructor(root: string, emit: io.Emit = () => {}) {
    this.store = new Store(join(root, 'projects.sqlite'))
    this.root = join(root, 'workspaces')
    this.emit = emit
  }
  async create(repo: string, name: string, task: string, base: 'head' | 'working') {
    ensure(name.trim() && task.trim(), 'Введите название и задачу.')
    const p = newProject(randomUUID(), name.trim(), repo, task.trim())
    await this.snapshot(p, base)
    this.store.save(p)
    return p
  }
  async snapshot(p: Project, base: 'head' | 'working') {
    const info = await io.inspectRepo(p.repo)
    const ws = await io.prepare(p.repo, base, this.root)
    if (p.ws) {
      recordEvent(p, 'Архив снимка', p.ws.head, { ws: p.ws, changes: p.changes, lattice: p.lattice })
      p.lattice = null
      if (p.diagram?.format === 'components-1') {
        const found = await inspect(ws.files, (path) => io.readSource(ws.path, path))
        const board = editBoard({ ...p.diagram.project, viewing: undefined }, (g) => mergeAnalysis(g, found))
        p.diagram.project = { ...board, lastReport: found.analysis }
      }
      invalidate(p, 'Новый снимок', true)
    }
    p.ws = ws
    p.files = ws.files
    p.head = ws.head
    p.branch = ws.branch
    p.dirty = info.dirty
    p.settings.base = base
    p.settings.context = p.settings.context.filter((f) => ws.files.includes(f))
    p.changes = []
    p.accepted = []
    p.research = ''
    recordEvent(
      p,
      'Снимок подготовлен',
      ws.branch + ' · ' + ws.head.slice(0, 9) + ' · ' + ws.files.length + ' файлов',
      { base, id: ws.id, excluded: ws.excluded },
    )
  }
  async read(id: string, path: string) {
    const p = this.store.open(id)
    ensure(p.files.includes(path) || p.steps.some((s) => s.files.includes(path)), 'Файл вне проекта.')
    const change = p.changes.find((c) => c.path === path)
    if (!p.ws) return change?.after ?? demoFiles[path] ?? ''
    if (change?.kind === 'deleted' || (!change && !p.files.includes(path))) return ''
    return io.readSource(p.ws.path, path)
  }
  async sync(p: Project, base = true) {
    if (!p.ws) return
    const actual = await io.changes(p.ws)
    if (!same(actual, p.changes)) {
      p.changes = actual
      invalidate(p, 'Код копии изменился вне задания')
      p.accepted = []
      throw new Error('Содержимое копии изменилось. Пересмотрите план и изменения.')
    }
    if (base)
      try {
        await io.verifyBase(p.ws)
      } catch (e) {
        if (p.approved || p.reqOK) invalidate(p, 'Исходная версия изменилась', true)
        throw e
      }
  }
  async transfer(p: Project) {
    ensure(
      p.ws && p.approved && doneAll(p) && !p.delivered && p.releaseNote.trim() && same(p.accepted, p.changes),
      'Приёмка и условия выпуска ещё не подтверждены.',
    )
    await this.sync(p, false)
    const result = await io.deliver(
      p.ws,
      p.settings.mode === 'branch' ? 'branch' : 'apply',
      p.settings.branch,
      p.accepted,
      [...new Set(p.steps.flatMap((s) => s.checks))],
      this.active?.signal,
    )
    p.delivered = result.message
    recordEvent(p, 'Результат передан', p.delivered, { changes: p.accepted, mode: p.settings.mode })
  }
  async run(p: Project, mode: io.AgentRequest['mode'], comment: string, signal: AbortSignal) {
    ensure(p.ws && !p.delivered, 'Для работы с агентом откройте проект и создайте активный снимок.')
    if (mode === 'plan') ensure(p.reqOK, 'Сначала одобрите требования.')
    if (mode === 'implement') checkReady(p)
    await this.sync(p)
    const agent = agentOf(p),
      c = p.settings
    ensure(
      p.calls < c.maxCalls && (!c.budget || p.spent + c.cost <= c.budget + 1e-9),
      'Достигнут лимит вызовов или расчётный бюджет. Проверьте настройки.',
    )
    const info = await io.agentInfo(agent)
    ensure(info.available, info.message)
    ensure(!info.modes || info.modes.includes(mode), 'Адаптер не поддерживает эту операцию.')
    const req = request(p, mode, comment)
    signal.throwIfAborted()
    ensure(
      redact(req.prompt) === req.prompt,
      'Обнаружены возможные секреты в задании или черновиках. Уберите их перед отправкой.',
    )
    p.calls++
    p.spent += c.cost
    recordEvent(p, 'Вызов · ' + agent.name, mode + ' · ' + comment, {
      agent: agent.id,
      version: info.version,
      adapter: info.adapterVersion,
      allowed: req.allowedFiles,
      context: c.context,
      snapshot: p.ws.id,
    })
    if (mode === 'implement') {
      p.started = false
      clearAssessment(p)
    }
    this.store.save(p)
    const response = await io.runAgent(agent, p.ws, req, signal, this.emit)
    signal.throwIfAborted()
    const reply = redact(response.text)
    recordEvent(p, 'Ответ · ' + agent.name, reply.slice(0, 260), { reply })
    if (mode === 'implement') {
      p.changes = await io.changes(p.ws)
      p.report = reply
      await assess(p)
      recordEvent(p, 'Изменения в копии', stepOf(p)!.id, p.changes)
    } else if (mode === 'research') p.research = reply
    else {
      const data = parseProposal(reply)
      if (mode === 'requirements') {
        validateReqs(data.reqs)
        invalidate(p, 'Предложение агента', true)
        p.reqs = data.reqs
      } else {
        validatePlan(data.steps, data.model)
        invalidate(p, 'Предложен план')
        p.steps = data.steps
        p.model = data.model
      }
    }
  }
  stop() {
    this.active?.abort()
  }
  async act(id: string, action: string, d: any = {}): Promise<Project> {
    ensure(!this.active, 'Дождитесь завершения операции.')
    const p = this.store.open(id)
    const job = new AbortController()
    this.active = job
    const signal = job.signal
    try {
      if (
        [
          'research',
          'requirements',
          'plan',
          'implement',
          'checks',
          'deliver',
          'stage',
          'snapshot',
          'accept',
        ].includes(action)
      ) {
        p.busy = action
        this.store.save(p)
      }
      switch (action) {
        case 'resetDemo': {
          ensure(id === 'demo', 'Доступно только в примере.')
          const fresh = demo()
          this.store.save(fresh)
          return fresh
        }
        case 'snapshot':
          await this.snapshot(p, d.base)
          break
        case 'settings':
          settings(p, d)
          break
        case 'diagram':
        case 'lattice': {
          ensure(d && typeof d === 'object', 'Повреждён черновик.')
          const s = stepOf(p)
          if (action === 'lattice' && p.ws && s && p.started && p.checks.length) {
            const sketches = (value: Project['lattice']) =>
              summarizeLattice(value, s.files).map((x) => [x.file, x.sketch])
            if (!same(sketches(p.lattice), sketches(d))) {
              recordEvent(p, 'Изменилась выбранная подстановка', s.id + ' · Повторите проверки.', {
                checks: p.checks,
                risks: p.risks,
              })
              clearAssessment(p)
            }
          }
          p[action] = d
          break
        }
        case 'approveDiagram': {
          ensure(typeof d.summary === 'string' && d.summary.trim(), 'Нет описания изменений.')
          const diagram = p.diagram
          ensure(diagram?.format === 'components-1', 'Диаграмма недоступна.')
          const board = diagram[diagram.mode]
          const next = approveBoard(board, d.trace, d.summary)
          const changes = details(latest(board).graph, latest(next).graph)
            .map((c) => [c.main, ...c.notes].join(' · '))
            .join('\n')
          diagram[diagram.mode] = next
          invalidate(p, 'Изменилась архитектура')
          p.architectureNo++
          p.architectureChange = d.summary
          recordEvent(p, 'Архитектура одобрена', d.summary, { changes })
          break
        }
        case 'editReqs':
          validateReqs(d.reqs)
          ensure(typeof d.task === 'string', 'Укажите задачу.')
          if (!same(d.reqs, p.reqs) || d.task !== p.task) {
            invalidate(p, 'Изменены требования', true)
            p.task = d.task
            p.reqs = d.reqs
            p.accepted = []
            recordEvent(p, 'Черновик требований', d.task, p.reqs)
          }
          break
        case 'approveReqs': {
          await this.sync(p)
          const errors = reqErrors(p)
          ensure(!errors.length, errors.join(' '))
          p.reqOK = true
          recordEvent(p, 'Требования одобрены', p.task, p.reqs)
          break
        }
        case 'editPlan':
          validatePlan(d.steps, d.model)
          if (!same(p.steps, d.steps) || !same(p.model, d.model)) {
            invalidate(p, 'Изменён план')
            p.steps = d.steps
            p.model = d.model
            p.accepted = []
            recordEvent(p, 'Черновик плана', p.steps.length + ' шагов', d)
          }
          break
        case 'approvePlan': {
          await this.sync(p)
          const errors = planErrors(p)
          ensure(!errors.length, errors.join(' '))
          for (const s of p.steps) for (const path of s.files) checkSourceName(path)
          if (!p.approved) p.retained = structuredClone(p.changes)
          p.approved = true
          recordEvent(p, 'План одобрен', p.steps.length + ' шагов', {
            steps: p.steps,
            model: p.model,
            result: analyse(p.model),
            snapshot: p.ws?.id,
            retained: p.retained,
          })
          break
        }
        case 'select':
          ensure(
            !p.started &&
              p.steps.some(
                (s) => s.id === d.id && !p.done.includes(s.id) && s.depends.every((x) => p.done.includes(x)),
              ),
            'Этот шаг сейчас недоступен.',
          )
          p.selected = d.id
          break
        case 'research':
        case 'requirements':
        case 'plan':
        case 'implement':
          if (action === 'implement') ensure(d.ready === true, 'Нужно подтвердить условия старта.')
          await this.run(p, action, String(d.comment || ''), signal)
          break
        case 'stage':
        case 'repair':
        case 'resume': {
          const s = checkReady(p)
          ensure(d.ready === true, 'Подтвердите условия старта.')
          await this.sync(p)
          if (!p.ws) {
            ensure(
              action !== 'stage' || d.path === 'src/export.ts',
              'В примере можно проверить только src/export.ts.',
            )
            exampleChange(
              p,
              action === 'stage'
                ? d.code
                : demoFiles['src/export.ts'].replace('table.rows', 'table.visibleRows'),
            )
          } else {
            if (action === 'stage') {
              ensure(s.files.includes(d.path), 'Файл вне одобренной области шага.')
              ensure(typeof d.original === 'string' && typeof d.code === 'string', 'Нужен текст файла.')
              await io.stageFile(p.ws, d.path, d.code, d.original)
              p.changes = await io.changes(p.ws)
              p.report = 'Подстановка из решётки · ' + d.path
            } else ensure(action === 'resume', 'Команда недоступна.')
            await assess(p)
            recordEvent(p, 'Изменения переданы на проверку', s.id + ' · ' + p.report, {
              changes: p.changes,
              code: summarizeLattice(p.lattice, s.files),
            })
          }
          break
        }
        case 'checks': {
          const s = checkReady(p)
          ensure(p.started, 'Сначала выполните шаг.')
          await this.sync(p)
          if (!p.ws) {
            exampleChange(p, p.changes[0].after!)
            p.risks = []
            break
          }
          await assess(p)
          const commands = [
            ...new Set([...p.steps.filter((x) => p.done.includes(x.id)), s].flatMap((x) => x.checks)),
          ]
          const results: Project['checks'] = []
          for (const name of commands) {
            const result = await io.runCheck(p.ws, name, signal, this.emit, p.settings.timeout * 1000)
            signal.throwIfAborted()
            results.push({
              name: 'Команда · ' + name,
              at: now(),
              status: result.status,
              output: result.output,
            })
          }
          for (const r of p.reqs.filter((r) => s.requires.includes(r.id))) {
            if (!s.checks.length || r.proof === 'universal')
              results.push({
                name: r.id + ' · ' + r.criterion,
                status: 'unknown',
                at: now(),
                output: s.checks.length
                  ? 'Успех сценариев не доказывает всеобщее свойство реализации.'
                  : 'Нет выполняемой проверки этого свойства.',
              })
          }
          await this.sync(p)
          p.checks = results
          recordEvent(p, 'Выполнены проверки', s.id, { results, changes: p.changes, model: analyse(p.model) })
          break
        }
        case 'risk':
        case 'decision': {
          await this.sync(p)
          const risk = action === 'risk'
          ensure(p.started && typeof d.reason === 'string' && d.reason.trim(), 'Запишите обоснование.')
          ensure(
            risk
              ? p.checks.some((c) => c.status === 'unknown' && c.name === d.name)
              : p.issues.includes(d.name),
            'Решение уже не актуально.',
          )
          const list = risk ? p.risks : p.decisions
          if (!list.includes(d.name)) list.push(d.name)
          recordEvent(p, risk ? 'Человек принял риск' : 'Сверено человеком', d.name + ' · ' + d.reason, {
            step: stepOf(p)?.id,
            changes: p.changes,
          })
          break
        }
        case 'accept':
          await this.sync(p)
          ensure(d.reviewed === true, 'Сверьте код, условия и фактическое покрытие проверок.')
          if (p.done.length === p.steps.length - 1)
            ensure(typeof d.release === 'string' && d.release.trim(), 'Подтвердите условия выпуска.')
          acceptStep(p)
          if (doneAll(p)) {
            p.releaseNote = d.release
            recordEvent(p, 'Выпуск подтверждён', d.release)
            if (p.ws && p.settings.mode === 'auto') {
              p.busy = 'deliver'
              this.store.save(p)
              await this.transfer(p)
            }
          }
          break
        case 'deliver':
          await this.transfer(p)
          break
        default:
          throw new Error('Неизвестная операция.')
      }
    } catch (error) {
      const msg = signal.aborted
        ? 'Операция отменена.'
        : redact(error instanceof Error ? error.message : String(error))
      if (p.ws && ['implement', 'stage', 'checks'].includes(action)) {
        p.started = false
        clearAssessment(p)
        try {
          p.changes = await io.changes(p.ws)
        } catch {
          p.approved = false
        }
      }
      recordEvent(p, 'Остановка · ' + action, msg)
      throw new Error(msg)
    } finally {
      this.active = undefined
      if (action !== 'resetDemo' || id !== 'demo') {
        p.busy = ''
        this.store.save(p)
      }
    }
    return p
  }
}
