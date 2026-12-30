import { useState } from 'react'
import { ArrowRight, Check, FileCode2, GitBranch, Play, RefreshCcw, ShieldCheck } from 'lucide-react'
import { acceptanceErrors, agentOf, doneAll, stepOf, type Project } from './domain'
import { analyse } from './model'
import { Disclosure, Flag, Heading, Input, Json, Notices, stamp, Toggle, type Screen } from './ui'

export function Diff({ p, go }: Pick<Screen, 'p' | 'go'>) {
  if (!p.changes.length) return <p>Рабочая копия совпадает со снимком.</p>
  return (
    <div className="stack">
      {p.changes.map((c) => (
        <div key={c.path} className="file">
          <div className="row spread">
            <strong className="mono">{c.path}</strong>
            <button onClick={() => go('lattice', c.path)}>
              <FileCode2 />К подстановкам
            </button>
          </div>
          <pre>
            {c.diff.split('\n').map((line, i) => (
              <span
                key={i}
                className={
                  line.startsWith('+')
                    ? 'plus'
                    : line.startsWith('-')
                      ? 'minus'
                      : line.startsWith('@@')
                        ? 'hunk'
                        : ''
                }
              >
                {line + '\n'}
              </span>
            ))}
          </pre>
        </div>
      ))}
    </div>
  )
}
function Release({ p, act, go }: Screen) {
  const mode = p.settings.mode
  return (
    <>
      <Heading title={p.delivered ? 'Результат передан' : 'Шаги приняты'} subtitle={p.releaseNote}>
        {!p.ws ? (
          <button onClick={() => act('resetDemo', {}, 'home')}>Повторить пример</button>
        ) : (
          !p.delivered && (
            <button className="primary" onClick={() => act('deliver')}>
              {mode === 'branch' ? 'Создать ветку ' + p.settings.branch : 'Перенести в проект'}
              <ArrowRight />
            </button>
          )
        )}
      </Heading>
      {p.delivered && <div className="notice">{p.delivered}</div>}
      <div className="panel stack">
        <div className="row spread">
          <h2>Условия выпуска</h2>
          <button onClick={() => go('history')}>История решений</button>
        </div>
        {p.steps.map((s) => (
          <div key={s.id} className="line">
            <b>
              {s.id} · {s.title}
            </b>
            <p>
              {s.release} · {s.requires.join(', ')}
            </p>
          </div>
        ))}
        {p.history
          .filter(
            (h) =>
              h.ref.startsWith('Т' + p.revision + ' · П' + p.version + ' ·') &&
              /^(Принято с риском|Шаг принят)/.test(h.title),
          )
          .map((h, i) => (
            <Disclosure key={i} title={h.title + ' · ' + h.detail}>
              <Json value={h.data} />
            </Disclosure>
          ))}
        <Diff p={p} go={go} />
      </div>
    </>
  )
}
export function Run(props: Screen) {
  const { p, go, act } = props,
    s = stepOf(p)
  const [comment, note] = useState(''),
    [ready, set] = useState(false)
  if (doneAll(p)) return <Release {...props} />
  if (!p.approved || !s) return <Blocked {...props} />
  return (
    <>
      <Heading
        title="Выполнение"
        subtitle={'План v' + p.version + ' · принято ' + p.done.length + ' из ' + p.steps.length + ' шагов'}
      >
        <button onClick={() => go('architecture')}>Архитектура</button>
        {p.started && (
          <button className="primary" onClick={() => go('review')}>
            К проверкам
            <ArrowRight />
          </button>
        )}
      </Heading>
      <div className="split">
        <div className="panel compact stack">
          {p.steps.map((t) => (
            <button
              className={'item ' + (t === s ? 'selected' : '')}
              key={t.id}
              disabled={p.started || p.done.includes(t.id) || !t.depends.every((d) => p.done.includes(d))}
              onClick={() => act('select', { id: t.id })}
            >
              <small>
                {t.id} ·{' '}
                {p.done.includes(t.id)
                  ? 'Принят'
                  : t === s
                    ? 'Текущий'
                    : t.depends.length
                      ? 'После ' + t.depends.join(', ')
                      : 'Готов'}
              </small>
              {t.title}
            </button>
          ))}
        </div>
        <div className="panel stack">
          <h2>
            {s.id} · {s.title}
          </h2>
          {p.reqs
            .filter((r) => s.requires.includes(r.id))
            .map((r) => (
              <div key={r.id} className="line">
                <strong>
                  {r.id} · {r.title}
                </strong>
                <p>
                  {r.choice} {r.criterion}
                </p>
              </div>
            ))}
          <div>
            <b>Приёмка</b>
            <p>{s.after}</p>
          </div>
          <div>
            <b>Выпуск</b>
            <p>{s.release}</p>
          </div>
          <div>
            <b>Разрешённые файлы</b>
            <div className="row">
              {s.files.map((f) => (
                <button key={f} className="link mono" onClick={() => go('lattice', f)}>
                  {f}
                </button>
              ))}
            </div>
          </div>
          <div>
            <b>Проверки</b>
            {s.checks.map((c) => (
              <code key={c}>{c}</code>
            ))}
            {!s.checks.length && <p>Без автоматических проверок понадобится принять риск.</p>}
          </div>
          {p.ws && (
            <Input
              label={'Указания для ' + agentOf(p).name}
              value={comment}
              on={note}
              area
              placeholder="Какие ошибки нужно исправить или какие варианты учесть"
            />
          )}
          <Toggle label={'Подтверждаю условие старта · ' + s.before} value={ready} on={set} />
          <div className="row">
            {p.ws ? (
              <button
                className="primary"
                disabled={!ready}
                onClick={() => act('implement', { ready, comment }, 'review')}
              >
                <Play />
                {p.started ? 'Исправить с агентом' : 'Выполнить шаг'}
              </button>
            ) : (
              <button
                className="primary"
                disabled={!ready}
                onClick={() => act('repair', { ready }, 'review')}
              >
                Применить учебное исправление
              </button>
            )}
            {!!p.changes.length && !p.started && p.ws && (
              <button disabled={!ready} onClick={() => act('resume', { ready }, 'review')}>
                Проверить имеющийся код
              </button>
            )}
            <button onClick={() => go('lattice', s.files[0])}>Редактор кода</button>
          </div>
        </div>
      </div>
      <Diff p={p} go={go} />
    </>
  )
}
function Blocked({ p, go }: Screen) {
  return (
    <div className="panel stack">
      <h2>Нужен согласованный план</h2>
      <p>Последние результаты доступны в истории. Сначала сверьте условия работы.</p>
      <div className="row">
        <button className="primary" onClick={() => go(p.reqOK ? 'plan' : 'requirements')}>
          {p.reqOK ? 'К плану' : 'К требованиям'}
        </button>
        <button onClick={() => go('history')}>История</button>
      </div>
      <Diff p={p} go={go} />
    </div>
  )
}
function Decision({
  name,
  risk,
  act,
  done,
}: {
  name: string
  risk: boolean
  act: Screen['act']
  done: boolean
}) {
  const [reason, set] = useState('')
  return (
    <div className="line stack">
      <b>{name}</b>
      {done ? (
        <span>{risk ? 'Риск принят человеком. Статус остался неопределённым.' : 'Сверено человеком'}</span>
      ) : (
        <>
          <Input
            label={risk ? 'Какой риск принимаете и почему' : 'Чем подтверждается этот выбор'}
            value={reason}
            on={set}
          />
          <div>
            <button
              disabled={!reason.trim()}
              onClick={() => act(risk ? 'risk' : 'decision', { name, reason })}
            >
              {risk ? 'Принять этот риск' : 'Подтвердить соответствие'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
export function Review(props: Screen) {
  const { p, go, act } = props,
    s = stepOf(p)
  const [ok, agree] = useState(false),
    [release, sign] = useState('')
  if (doneAll(p)) return <Release {...props} />
  if (!p.approved || !s) return <Blocked {...props} />
  const a = analyse(p.model)
  const errors = acceptanceErrors(p)
  const last = p.done.length === p.steps.length - 1
  const failed = p.checks.some((c) => c.status === 'failed')
  return (
    <>
      <Heading title="Проверки и приёмка" subtitle={s.id + ' · ' + s.title}>
        <button onClick={() => go('run')}>К шагу</button>
        <button className="primary" disabled={!p.started} onClick={() => act('checks')}>
          <RefreshCcw />
          {p.checks.length ? 'Перепроверить' : 'Запустить проверки'}
        </button>
      </Heading>
      <div className="panel stack">
        <div className="row spread">
          <h3>Конечная модель · v{p.version}</h3>
          <Flag value={a.status} />
        </div>
        <p>{a.reasons.join(' ')} Вывод относится только к модели.</p>
      </div>
      <div className="panel stack">
        <div className="row spread">
          <h2>Реализация</h2>
          <button onClick={() => go('architecture')}>На диаграмме</button>
        </div>
        {p.report && <pre className="prose">{p.report}</pre>}
        {!p.checks.length && (
          <p>
            {p.started ? 'Код готов к проверке. Запустите одобренные команды.' : 'Для начала выполните шаг.'}
          </p>
        )}
        {p.checks.map((c) => (
          <div className="line stack" key={c.name}>
            <div className="row spread">
              <strong>{c.name}</strong>
              <Flag value={c.status} />
            </div>
            <pre className="source">{c.output}</pre>
            <small>{stamp(c.at)} · Вывод в пределах выполненного сценария</small>
            {c.status === 'unknown' && (
              <Decision name={c.name} act={act} risk done={p.risks.includes(c.name)} />
            )}
          </div>
        ))}
        {failed && (
          <div className="row">
            {p.ws ? (
              <button className="primary" onClick={() => go('run')}>
                Вернуть на исправление
              </button>
            ) : (
              <button className="primary" onClick={() => act('repair', { ready: true })}>
                Исправить выбор строк
              </button>
            )}
            <button onClick={() => go('requirements')}>Уточнить поведение</button>
            <button onClick={() => go('plan')}>Пересмотреть план</button>
          </div>
        )}
        <Diff p={p} go={go} />
        {!!p.issues.length && (
          <>
            <h3>Решения для сверки</h3>
            <p>
              Подсказки по изменённым строкам и отчёту агента могут быть неполными. Сверьте весь код с
              требованиями.
            </p>
          </>
        )}
        {p.issues.map((i) => (
          <Decision key={i} name={i} risk={false} act={act} done={p.decisions.includes(i)} />
        ))}
      </div>
      <div className="panel stack">
        <h2>Приёмка шага</h2>
        <Notices items={errors} />
        {last && (
          <>
            <h3>Условия выпуска</h3>
            {p.steps.map((t) => (
              <p key={t.id}>
                {t.id} · {t.release}
              </p>
            ))}
            <Input label="На каком основании разрешён выпуск" value={release} on={sign} />
          </>
        )}
        <Toggle
          label={'Я сверил изменения, покрытие проверок и условие «' + s.after + '»'}
          value={ok}
          on={agree}
        />
        <div className="row">
          <button
            className="primary"
            disabled={!ok || !!errors.length || (last && !release.trim())}
            onClick={() => act('accept', { release, reviewed: ok }, 'run')}
          >
            <ShieldCheck />
            {last && p.settings.mode === 'auto' ? 'Принять и перенести' : 'Принять шаг'}
          </button>
        </div>
      </div>
    </>
  )
}
export function History({ p }: Screen) {
  const [q, set] = useState('')
  return (
    <>
      <Heading title="История решений" subtitle="Т — требования, П — план, А — архитектура." />
      <input
        value={q}
        placeholder="Найти событие, решение или версию"
        onChange={(e) => set(e.target.value)}
      />
      <div className="panel">
        {p.history
          .filter((h) => (h.title + h.detail + h.ref).toLowerCase().includes(q.toLowerCase()))
          .map((h, i) => (
            <div className="line stack" key={h.at + i}>
              <div className="row spread">
                <strong>{h.title}</strong>
                <small>
                  {h.ref} · {stamp(h.at)}
                </small>
              </div>
              {h.detail && <p>{h.detail}</p>}
              {h.data != null && (
                <Disclosure title="Данные версии">
                  <Json value={h.data} />
                </Disclosure>
              )}
            </div>
          ))}
      </div>
    </>
  )
}
