import { useState } from 'react'
import { FolderOpen, Plus, RotateCcw, Save, Trash2 } from 'lucide-react'
import { lines, type Project, type Settings } from './domain'
import { Heading, Input, Modal, Toggle, errorText, type Screen } from './ui'
import type { Bridge } from './bridge'
export function Create({
  close,
  open,
  notify,
}: {
  close: () => void
  open: (p: Project) => void
  notify: (s: string) => void
}) {
  const [repo, choose] = useState<Awaited<ReturnType<Bridge['pick']>>>(),
    [name, rename] = useState(''),
    [task, write] = useState('')
  const [base, set] = useState<Settings['base']>('head'),
    [busy, wait] = useState(false)
  async function pick() {
    try {
      const x = await window.prm.pick()
      if (x) {
        choose(x)
        rename(x.name)
      }
    } catch (e) {
      notify(errorText(e))
    }
  }
  async function create() {
    wait(true)
    try {
      open(await window.prm.create(name, task, base))
      close()
    } catch (e) {
      notify(errorText(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal title="Новый проект" close={() => !busy && close()}>
      <button disabled={busy} onClick={pick}>
        <FolderOpen />
        Выбрать Git-репозиторий
      </button>
      {repo && (
        <>
          <div>
            <strong>{repo.path}</strong>
            <p>
              {repo.branch} · {repo.head.slice(0, 9)} · {repo.files.length} файлов ·{' '}
              {repo.dirty ? 'Есть местные изменения' : 'Чистая рабочая папка'}
            </p>
          </div>
          <Input label="Название" value={name} on={rename} />
          <BaseChoice value={base} on={set} />
        </>
      )}
      <Input
        label="Задача программирования"
        area
        placeholder="Опишите ожидаемое поведение и ограничения"
        value={task}
        on={write}
      />
      <small>
        PRmission подготовит отдельный снимок. Перед вызовом агента вы выберете, какие файлы передать.
      </small>
      <button disabled={!repo || !task.trim() || !name.trim() || busy} className="primary" onClick={create}>
        {busy ? 'Создаём снимок…' : 'Создать проект'}
      </button>
    </Modal>
  )
}
function BaseChoice({ value, on }: { value: Settings['base']; on: (v: Settings['base']) => void }) {
  return (
    <label className="field">
      Основа снимка
      <select value={value} onChange={(e) => on(e.target.value as Settings['base'])}>
        <option value="head">Последний коммит · HEAD</option>
        <option value="working">Рабочая папка с местными изменениями</option>
      </select>
    </label>
  )
}
const counts = {
  timeout: 'Таймаут, секунд',
  maxCalls: 'Лимит вызовов',
  cost: 'Цена запроса',
  budget: 'Бюджет',
}
export function Config({ p, act, notify }: Screen) {
  const [c, set] = useState(p.settings),
    [base, choose] = useState(p.settings.base)
  const [q, search] = useState(''),
    [info, show] = useState(''),
    [confirm, ask] = useState(false)
  const a = c.agents.find((x) => x.id === c.current)!
  const edit = (data: Partial<Settings>) => set({ ...c, ...data })
  const agent = (data: Partial<typeof a>) =>
    edit({ agents: c.agents.map((x) => (x === a ? { ...x, ...data } : x)) })
  const matches = p.files.filter((f) => f.toLowerCase().includes(q.toLowerCase()))
  const dirty = JSON.stringify(c) !== JSON.stringify(p.settings)
  function add() {
    const id = crypto.randomUUID()
    edit({
      current: id,
      agents: [...c.agents, { id, name: 'Новый агент', command: '', args: [], kind: 'external' }],
    })
    show('')
  }
  async function probe() {
    show('Проверяем подключение…')
    try {
      show((await window.prm.info(p.id)).message)
    } catch (e) {
      show(errorText(e))
    }
  }
  return (
    <>
      <Heading title="Настройки проекта" subtitle="Изменения действуют только для текущей задачи.">
        <button
          className="primary"
          disabled={!dirty}
          onClick={() =>
            act('settings', c).then((ok) => {
              if (ok) notify('Настройки сохранены')
            })
          }
        >
          <Save />
          Сохранить
        </button>
      </Heading>
      <div className="panel stack">
        <div className="row spread">
          <h2>Подключение агента</h2>
          <button onClick={add}>
            <Plus />
            Внешний адаптер
          </button>
        </div>
        <label className="field">
          Активный исполнитель
          <select
            value={a.id}
            onChange={(e) => {
              edit({ current: e.target.value })
              show('')
            }}
          >
            {c.agents.map((x) => (
              <option value={x.id} key={x.id}>
                {x.name} · {x.kind === 'codex' ? 'Codex App Server' : 'prmission/1'}
              </option>
            ))}
          </select>
        </label>
        <div className="grid two">
          <Input label="Название" value={a.name} on={(name) => agent({ name })} />
          <Input
            label="Программа или абсолютный путь"
            value={a.command}
            on={(command) => agent({ command })}
          />
        </div>
        {a.kind === 'codex' && (
          <p>
            PRmission самостоятельно запускает Codex App Server через stdio. Укажите только исполняемый файл
            Codex. Агент предлагает правки, PRmission проверяет их и записывает в изолированную копию.
          </p>
        )}
        {a.kind === 'external' && (
          <>
            <label className="field">
              Аргументы, по одному в строке
              <textarea
                key={a.id}
                defaultValue={a.args.join('\n')}
                onChange={(e) => agent({ args: lines(e.target.value) })}
              />
            </label>
            <div className="notice warn">
              Подключайте только доверенные программы. Внешний адаптер работает с правами вашей учётной
              записи. Протокол prmission/1 использует --prmission-info и --prmission-run.
            </div>
          </>
        )}
        <div className="row">
          <button disabled={dirty} onClick={probe}>
            Проверить подключение
          </button>
          {a.kind === 'external' && (
            <button onClick={() => edit({ agents: c.agents.filter((x) => x !== a), current: 'codex' })}>
              <Trash2 />
              Удалить
            </button>
          )}
          <small>{dirty ? 'Перед проверкой сохраните изменения.' : info}</small>
        </div>
        <div className="grid four">
          {(Object.keys(counts) as Array<keyof typeof counts>).map((k) => (
            <label key={k} className="field">
              {counts[k]}
              <input
                type="number"
                step="any"
                min={0}
                value={c[k]}
                onChange={(e) => edit({ [k]: Number(e.target.value) })}
              />
            </label>
          ))}
        </div>
        <p>
          Использовано вызовов · {p.calls}. Расчётная сумма · {p.spent.toFixed(2)}. Бюджет 0 отключает
          ограничение. Стоимость задаётся вручную, фактический счёт провайдера может отличаться.
        </p>
      </div>
      {p.ws ? (
        <>
          <div className="panel stack">
            <h2>Контекст для чтения · {c.context.length}</h2>
            <p>
              Выбранные файлы и связанные черновики доступны агенту. При реализации он также получит файлы
              одобренного шага. Изменение контекста потребует повторного согласования.
            </p>
            <input placeholder="Фильтр по пути" value={q} onChange={(e) => search(e.target.value)} />
            <div className="fileList">
              {matches.slice(0, 300).map((f) => (
                <Toggle
                  key={f}
                  label={f}
                  value={c.context.includes(f)}
                  on={(b) => edit({ context: b ? [...c.context, f] : c.context.filter((x) => x !== f) })}
                />
              ))}
            </div>
            <small>
              {matches.length > 300 ? 'Первые 300 совпадений · уточните поиск. ' : ''}Исключено из снимка ·{' '}
              {p.ws.excluded.length}
            </small>
          </div>
          <div className="panel stack">
            <h2>Передача принятого результата</h2>
            <label className="field">
              Режим
              <select value={c.mode} onChange={(e) => edit({ mode: e.target.value as Settings['mode'] })}>
                <option value="manual">По подтверждению</option>
                <option value="auto">Автоматически при приёмке последнего шага</option>
                <option value="branch">В отдельную локальную ветку</option>
              </select>
            </label>
            {c.mode === 'branch' && (
              <Input label="Имя новой ветки" value={c.branch} on={(branch) => edit({ branch })} />
            )}
            <p>Рабочая папка · {p.repo}</p>
            <p>Изолированный снимок · {p.ws.path}</p>
            <BaseChoice value={base} on={choose} />
            <Toggle
              value={confirm}
              on={ask}
              label="Сохранить текущий снимок и черновики кода в истории, обновить схему, сбросить приёмку и заново согласовать требования и план"
            />
            <button disabled={!confirm || dirty} onClick={() => act('snapshot', { base }, 'requirements')}>
              <RotateCcw />
              Обновить снимок из Git
            </button>
          </div>
        </>
      ) : (
        <div className="panel stack">
          <h3>Учебный проект</h3>
          <p>Работа с реальным агентом и перенос изменений доступны после открытия репозитория.</p>
          <Toggle value={confirm} on={ask} label="Сбросить изменения учебного примера" />
          <button disabled={!confirm} onClick={() => act('resetDemo', {}, 'home')}>
            Восстановить учебный проект
          </button>
        </div>
      )}
    </>
  )
}
