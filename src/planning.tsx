import { useState } from 'react'
import { ArrowRight, Bot, Check, ChevronRight, FilePlus2, Plus, Save, Trash2 } from 'lucide-react'
import { agentOf, lines, planErrors, reqErrors, type Step, type Req } from './domain'
import { analyse, csvModel, emptyModel, paymentModel, type Model } from './model'
import { validatePlan } from './proposals'
import { Disclosure, errorText, Flag, Heading, Input, Json, Notices, Toggle, type Screen } from './ui'

function nextKey(prefix: string, items: { id: string }[]) {
  let i = 1
  while (items.some((item) => item.id === prefix + i)) i++
  return prefix + i
}
const reqKinds = { rule: 'Требование', fact: 'Факт', assumption: 'Предположение', question: 'Вопрос' }
function Compare({ old, value }: { old: unknown; value: unknown }) {
  return (
    <Disclosure title="Сравнить версии">
      <div className="grid two">
        <div>
          Предыдущая
          <Json value={old} />
        </div>
        <div>
          Текущая
          <Json value={value} />
        </div>
      </div>
    </Disclosure>
  )
}
export function Requirements({ p, act, go }: Screen) {
  const [task, setTask] = useState(p.task),
    [reqs, set] = useState(p.reqs),
    [comment, note] = useState('')
  const [focus, pick] = useState(reqs.find((x) => x.kind === 'question')?.id || reqs[0]?.id)
  const dirty = task !== p.task || JSON.stringify(reqs) !== JSON.stringify(p.reqs)
  const item = reqs.find((x) => x.id === focus)
  const update = (changes: Partial<Req>) => set(reqs.map((x) => (x === item ? { ...x, ...changes } : x)))
  const errors = reqErrors({ ...p, task, reqs })
  const earlier = p.history.map((h) => h.data as { reqs?: Req[] }).find((d) => d?.reqs)?.reqs
  const save = () => act('editReqs', { reqs, task })
  function add() {
    const id = nextKey('R', reqs)
    set([
      ...reqs,
      {
        id,
        kind: 'rule',
        title: '',
        source: task,
        criterion: '',
        choice: '',
        options: [],
        proof: 'scenario',
      },
    ])
    pick(id)
  }
  return (
    <>
      <Heading
        title={'Требования · v' + p.revision}
        subtitle="Зафиксируйте поведение, его источник и способ проверки."
      >
        {dirty ? (
          <button className="primary" onClick={save}>
            <Save />
            Сохранить версию
          </button>
        ) : p.reqOK ? (
          <button className="primary" onClick={() => go('plan')}>
            К плану
            <ArrowRight />
          </button>
        ) : (
          <button
            className="primary"
            disabled={!!errors.length}
            onClick={() => act('approveReqs', {}, 'plan')}
          >
            <Check />
            Одобрить требования
          </button>
        )}
      </Heading>
      <div className="panel stack">
        <Input label="Исходная задача" value={task} on={setTask} area />
        {p.ws && (
          <>
            <Input
              label={'Поручение · ' + agentOf(p).name}
              value={comment}
              on={note}
              placeholder="Например, изучить фильтры или самостоятельно выбрать формат даты"
            />
            <div className="row">
              <button onClick={() => go('settings')}>Контекст · {p.settings.context.length} файлов</button>
              <button disabled={dirty} onClick={() => act('research', { comment })}>
                Исследовать
              </button>
              <button className="tint" disabled={dirty} onClick={() => act('requirements', { comment })}>
                <Bot />
                Предложить требования
              </button>
            </div>
            {p.research && <pre className="source">{p.research}</pre>}
          </>
        )}
        {dirty && (
          <div className="notice">
            Сохраните изменения перед выходом. Новая версия потребует повторного одобрения требований и плана.
          </div>
        )}
      </div>
      <div className="split">
        <div className="panel compact stack">
          <div className="row spread">
            <h3>Реестр · {reqs.length}</h3>
            <button className="icon" onClick={add} title="Добавить требование">
              <Plus />
            </button>
          </div>
          {reqs.map((r) => (
            <button
              key={r.id}
              className={'item ' + (r === item ? 'selected' : '')}
              onClick={() => pick(r.id)}
            >
              <small>
                {r.id} · {reqKinds[r.kind]}
                {r.kind === 'question' && !r.choice ? ' · нет ответа' : ''}
              </small>
              {r.title || 'Новая запись'}
            </button>
          ))}
        </div>
        <div className="panel stack">
          {item ? (
            <>
              <div className="row spread">
                <h3>
                  {item.id} · {reqKinds[item.kind]}
                </h3>
                <button
                  className="icon"
                  title="Удалить"
                  onClick={() => {
                    const next = reqs.filter((x) => x !== item)
                    set(next)
                    pick(next[0]?.id)
                  }}
                >
                  <Trash2 />
                </button>
              </div>
              <div className="grid two">
                <label className="field">
                  Вид
                  <select value={item.kind} onChange={(e) => update({ kind: e.target.value as Req['kind'] })}>
                    {Object.entries(reqKinds).map(([k, title]) => (
                      <option key={k} value={k}>
                        {title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Охват проверки
                  <select
                    value={item.proof}
                    onChange={(e) => update({ proof: e.target.value as Req['proof'] })}
                  >
                    <option value="scenario">Отдельные сценарии</option>
                    <option value="universal">Всеобщее свойство</option>
                  </select>
                </label>
              </div>
              <Input label="Формулировка" value={item.title} on={(title) => update({ title })} />
              <Input
                label="Исходная фраза, решение или файл"
                value={item.source}
                on={(source) => update({ source })}
              />
              <Input
                label="Критерий приёмки"
                value={item.criterion}
                on={(criterion) => update({ criterion })}
              />
              {item.kind === 'question' && (
                <>
                  <LineInput
                    key={item.id}
                    label="Варианты и последствия, по одному в строке"
                    values={item.options}
                    on={(options) => update({ options })}
                  />
                  <div className="row">
                    {item.options.map((x) => (
                      <button
                        key={x}
                        className={item.choice === x ? 'tint' : ''}
                        onClick={() => update({ choice: x })}
                      >
                        {item.choice === x && <Check />}
                        {x}
                      </button>
                    ))}
                  </div>
                  <Input
                    label="Решение или свой ответ"
                    value={item.choice}
                    on={(choice) => update({ choice })}
                  />
                  {p.ws && (
                    <button
                      disabled={dirty}
                      onClick={() =>
                        act('requirements', {
                          comment:
                            'Я делегирую выбор ответа для ' +
                            item.id +
                            '. Заполни choice, укажи основание и последствия. Не меняй другие решения. ' +
                            comment,
                        })
                      }
                    >
                      Делегировать выбор агенту
                    </button>
                  )}
                </>
              )}
            </>
          ) : (
            <button onClick={add}>
              <Plus />
              Сформулировать требование
            </button>
          )}
        </div>
      </div>
      <Notices items={errors} />
      {(earlier || dirty) && <Compare old={dirty ? p.reqs : earlier} value={reqs} />}
    </>
  )
}

function LineInput({ label, values, on }: { label: string; values: string[]; on: (v: string[]) => void }) {
  const [value, set] = useState(values.join('\n'))
  return (
    <Input
      label={label}
      area
      value={value}
      on={(t) => {
        set(t)
        on(lines(t))
      }}
    />
  )
}

function orderModel(steps: Step[]): Model {
  const m = emptyModel()
  m.states = ['Начало', ...steps.map((s) => s.id)]
  m.start = 'Начало'
  m.goals = m.states.slice(-1)
  m.transitions = steps.map((s, i) => ({ from: m.states[i], to: s.id, action: s.title, when: {} }))
  return m
}

function ModelPanel({ model, set }: { model: Model; set: (m: Model) => void }) {
  const a = analyse(model)
  return (
    <div className="stack">
      <div className="row spread">
        <h3>Исследование модели</h3>
        <Flag value={a.status} />
      </div>
      <div className={'notice ' + (a.status === 'failed' ? 'bad' : '')}>
        {a.reasons.join(' ')}
        {!!a.path.length && (
          <ol>
            {a.path.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ol>
        )}
      </div>
      <div className="row">
        {Object.entries(model.variables).map(([name, values]) => (
          <label key={name} className="field">
            {name}
            <select
              value={model.selection[name] || ''}
              onChange={(e) => set({ ...model, selection: { ...model.selection, [name]: e.target.value } })}
            >
              <option disabled value="">
                Выберите
              </option>
              {values.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <small>
        Достигнуто состояний · {a.seen} из {model.states.length}. Вывод ограничен описанными переходами.
      </small>
      {Object.keys(model.variables).length > 0 && (
        <div className="stack">
          <strong>Допустимые варианты · до 100</strong>
          {a.solutions.map((s, i) => (
            <button key={i} onClick={() => set({ ...model, selection: s })}>
              {Object.entries(s)
                .map(([k, v]) => k + ' = ' + v)
                .join(' · ')}
              <ChevronRight />
            </button>
          ))}
        </div>
      )}
      <Disclosure title={'Переходы · ' + model.transitions.length}>
        {model.transitions.map((t, i) => (
          <div className="line" key={i}>
            <strong>
              {t.from} → {t.to}
            </strong>
            <p>
              {t.action} {Object.keys(t.when).length ? JSON.stringify(t.when) : ''}
            </p>
          </div>
        ))}
      </Disclosure>
    </div>
  )
}
export function Planning({ p, act, go }: Screen) {
  const [steps, set] = useState(p.steps),
    [focus, pick] = useState(steps[0]?.id),
    [comment, note] = useState('')
  const [raw, write] = useState(JSON.stringify(p.model, null, 2))
  const show = (m: Model) => write(JSON.stringify(m, null, 2))
  const [ack, allow] = useState(false)
  const step = steps.find((x) => x.id === focus)
  const update = (changes: Partial<Step>) => set(steps.map((s) => (s === step ? { ...s, ...changes } : s)))
  let model: Model | undefined,
    errors: string[] = []
  try {
    const m = JSON.parse(raw)
    validatePlan(steps, m)
    model = m
    errors = planErrors({ ...p, steps, model: m })
  } catch (e) {
    errors = [errorText(e)]
  }
  const dirty =
    !model || JSON.stringify({ steps, model }) !== JSON.stringify({ steps: p.steps, model: p.model })
  const old = p.history.map((h) => h.data as { steps?: Step[] }).find((d) => d?.steps && hDifferent(d.steps))
  function hDifferent(s: Step[]) {
    return JSON.stringify(s) !== JSON.stringify(p.steps)
  }
  function add() {
    const id = nextKey('S', steps)
    set([
      ...steps,
      { id, title: '', files: [], checks: [], requires: [], depends: [], before: '', after: '', release: '' },
    ])
    pick(id)
  }
  return (
    <>
      <Heading
        title={'План · v' + p.version}
        subtitle={'Требования v' + p.revision + '  /  Архитектура v' + p.architectureNo}
      >
        {!p.reqOK && <button onClick={() => go('requirements')}>К требованиям</button>}
        {dirty ? (
          <button disabled={!model} className="primary" onClick={() => act('editPlan', { steps, model })}>
            <Save />
            Сохранить версию
          </button>
        ) : (
          p.approved && (
            <button className="primary" onClick={() => go('run')}>
              К выполнению
              <ArrowRight />
            </button>
          )
        )}
      </Heading>
      {p.ws && (
        <div className="panel stack">
          <Input
            label="Уточнение для агента"
            value={comment}
            on={note}
            placeholder="Ограничения, язык, команды проверки"
          />
          <div className="row">
            <button onClick={() => go('settings')}>Контекст · {p.settings.context.length}</button>
            <button className="tint" disabled={!p.reqOK || dirty} onClick={() => act('plan', { comment })}>
              <Bot />
              Составить план и модель
            </button>
          </div>
        </div>
      )}
      {p.architectureChange && (
        <div className="notice">Учтите изменения архитектуры · {p.architectureChange}</div>
      )}
      {dirty && (
        <div className="notice">
          Черновик открыт до выхода из раздела. Сохранение новой версии отменит прежний допуск.
        </div>
      )}
      <div className="split">
        <div className="panel compact stack">
          <div className="row spread">
            <h3>Шаги · {steps.length}</h3>
            <button className="icon" onClick={add} title="Добавить шаг">
              <Plus />
            </button>
          </div>
          {steps.map((s) => (
            <button
              key={s.id}
              className={'item ' + (step === s ? 'selected' : '')}
              onClick={() => pick(s.id)}
            >
              <small>
                {s.id}
                {s.depends.length ? ' ← ' + s.depends.join(', ') : ''} · {s.requires.join(', ')}
              </small>
              {s.title || 'Новый шаг'}
            </button>
          ))}
        </div>
        <div className="panel stack" key={focus}>
          {!step ? (
            <button onClick={add}>
              <FilePlus2 />
              Добавить шаг
            </button>
          ) : (
            <>
              <div className="row spread">
                <h3>{step.id}</h3>
                <button
                  className="icon"
                  title="Удалить шаг"
                  onClick={() => {
                    const rest = steps.filter((x) => x !== step)
                    set(rest)
                    pick(rest[0]?.id)
                  }}
                >
                  <Trash2 />
                </button>
              </div>
              <Input label="Что сделать" value={step.title} on={(title) => update({ title })} />
              <div className="row">
                <b>Требования</b>
                {p.reqs.map((r) => (
                  <Toggle
                    key={r.id}
                    label={<span title={r.title}>{r.id}</span>}
                    value={step.requires.includes(r.id)}
                    on={(v) =>
                      update({
                        requires: v ? [...step.requires, r.id] : step.requires.filter((x) => x !== r.id),
                      })
                    }
                  />
                ))}
              </div>
              {steps.length > 1 && (
                <div className="row">
                  <b>Зависимости</b>
                  {steps
                    .filter((s) => s !== step)
                    .map((s) => (
                      <Toggle
                        key={s.id}
                        label={<span title={s.title}>{s.id}</span>}
                        value={step.depends.includes(s.id)}
                        on={(v) =>
                          update({
                            depends: v ? [...step.depends, s.id] : step.depends.filter((x) => x !== s.id),
                          })
                        }
                      />
                    ))}
                </div>
              )}
              <div className="grid two">
                <LineInput
                  label="Пути файлов, по одному в строке"
                  values={step.files}
                  on={(files) => update({ files })}
                />
                <LineInput
                  label="Команды, по одной в строке"
                  values={step.checks}
                  on={(checks) => update({ checks })}
                />
              </div>
              <Input label="Перед началом" value={step.before} on={(before) => update({ before })} />
              <Input label="Для приёмки" value={step.after} on={(after) => update({ after })} />
              <Input label="Для выпуска" value={step.release} on={(release) => update({ release })} />
            </>
          )}
        </div>
      </div>
      <div className="panel stack">
        <div className="row spread">
          <h2>Модель поведения</h2>
          <div className="row">
            <button onClick={() => show(orderModel(steps))}>Порядок шагов</button>
            <button onClick={() => show(csvModel())}>CSV</button>
            <button onClick={() => show(paymentModel(24))}>Оплата · 24 ч</button>
            <button onClick={() => show(paymentModel(1))}>Оплата · 1 ч</button>
          </div>
        </div>
        <p>
          Шаблон порядка проверяет только достижимость последнего шага. Для проверки поведения опишите
          события, цель и запрещённые состояния. В примере оплаты key повторяет запись, status читает статус.
        </p>
        <div className="grid two">
          <label className="field">
            Конечная модель · JSON
            <textarea
              spellCheck={false}
              className="model mono"
              value={raw}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          {model && <ModelPanel model={model} set={show} />}
        </div>
      </div>
      {(old || dirty) && (
        <Compare old={dirty ? { steps: p.steps, model: p.model } : old} value={{ steps, model }} />
      )}
      <Notices items={errors} />
      {!dirty && !p.approved && (
        <div className="panel stack">
          <h2>Допуск к выполнению</h2>
          {steps.map((s) => (
            <div key={s.id} className="line">
              <b>
                {s.id} · {s.title}
              </b>
              <p>{s.files.join(', ')}</p>
              {s.checks.map((c, i) => (
                <code key={i}>{c}</code>
              ))}
            </div>
          ))}
          <Toggle
            label="Я сверил модель, доступные агенту файлы и команды, которые будут запускаться на этом компьютере."
            value={ack}
            on={allow}
          />
          <button
            className="primary"
            disabled={!ack || !!errors.length}
            onClick={() => act('approvePlan', {}, 'run')}
          >
            <Check />
            Одобрить план v{p.version}
          </button>
        </div>
      )}
    </>
  )
}
