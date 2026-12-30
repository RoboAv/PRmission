import { app, BrowserWindow, dialog, ipcMain, session } from 'electron'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Controller } from './controller'
import { ensure, agentOf, stepOf } from './domain'
import { inspectRepo, agentInfo } from './execution'

const html = join(__dirname, 'index.html')
const smoke = !app.isPackaged && process.env.PRMISSION_SMOKE === '1'
if (smoke && process.env.PRMISSION_USER_DATA) app.setPath('userData', process.env.PRMISSION_USER_DATA)
let win: BrowserWindow | undefined, controller: Controller | undefined
let picked = ''
function show() {
  if (win) {
    win.show()
    win.focus()
    return
  }
  win = new BrowserWindow({
    title: 'PRmission',
    width: 1480,
    height: 950,
    minWidth: 1000,
    minHeight: 700,
    show: false,
    backgroundColor: '#f7f8fa',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      backgroundThrottling: !smoke,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.once('ready-to-show', () => {
    if (!smoke) win?.show()
  })
  win.on('closed', () => {
    win = undefined
  })
  win.on('close', (e) => {
    if (controller?.active) {
      e.preventDefault()
      controller.stop()
      setTimeout(() => win?.close(), 200)
    }
  })
  void win.loadFile(html)
}
function register(c: Controller) {
  const handle = (name: string, fn: (...args: any[]) => unknown) =>
    ipcMain.handle(name, (e, ...args) => {
      ensure(
        win &&
          e.sender === win.webContents &&
          e.senderFrame === win.webContents.mainFrame &&
          e.senderFrame?.url === pathToFileURL(html).href,
        'Запрос вне приложения.',
      )
      return fn(...args)
    })
  const confirm = async (message: string, detail: string) => {
    const result = await dialog.showMessageBox(win!, {
      title: 'PRmission',
      type: 'question',
      message,
      detail,
      buttons: ['Отмена', 'Продолжить'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    ensure(result.response === 1, 'Отменено пользователем.')
  }
  handle('list', () => c.store.list())
  handle('open', (id) => c.store.open(id))
  handle('pick', async () => {
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openDirectory'],
      title: 'Выберите локальный Git-репозиторий',
    })
    if (result.canceled) return null
    const path = result.filePaths[0]
    const info = await inspectRepo(path)
    picked = path
    return { ...info, name: basename(path), path }
  })
  handle('create', (name, task, base) => {
    ensure(picked, 'Выберите репозиторий.')
    return c.create(picked, name, task, base)
  })
  handle('info', async (id) => {
    const a = agentOf(c.store.open(id))
    if (a.kind !== 'codex' || a.command !== 'codex' || a.args.length)
      await confirm('Проверить доверенный исполняемый файл?', JSON.stringify([a.command, ...a.args]))
    return agentInfo(a, true)
  })
  handle('read', (id, path) => c.read(id, path))
  handle('act', async (id, action, data) => {
    const p = c.store.open(id)
    if (p.ws) {
      if (['requirements', 'research', 'plan', 'implement'].includes(action)) {
        const a = agentOf(p)
        const files = [
          ...new Set([...p.settings.context, ...(action === 'implement' ? stepOf(p)?.files || [] : [])]),
        ]
        await confirm(
          'Отправить задание агенту «' + a.name + '»?',
          [
            JSON.stringify([a.command, ...a.args]),
            'Будут переданы задача, требования, решение об архитектуре, связанная модель, исследование, результаты проверок и разрешённые фрагменты.',
            'Файлы и их черновики',
            files.join('\n') || 'Файлы не выбраны.',
          ].join('\n\n'),
        )
      }
      if (action === 'checks' || (action === 'deliver' && p.settings.mode === 'branch')) {
        const commands = [
          ...new Set(
            p.steps.filter((s) => s.id === stepOf(p)?.id || p.done.includes(s.id)).flatMap((s) => s.checks),
          ),
        ]
        if (commands.length)
          await confirm(
            'Разрешить запуск команд на этом компьютере?',
            commands.join('\n') +
              '\n\nЗапускайте только доверенный код. Проверки выполняются в копии с правами вашей учётной записи.',
          )
      }
      if (
        action === 'deliver' ||
        (action === 'accept' && p.settings.mode === 'auto' && p.done.length === p.steps.length - 1)
      )
        await confirm(
          p.settings.mode === 'branch'
            ? 'Создать локальную ветку ' + p.settings.branch + '?'
            : 'Перенести принятые изменения в рабочие файлы?',
          p.repo + '\n\n' + p.changes.map((c) => c.path).join('\n'),
        )
    }
    return c.act(id, action, data)
  })
  handle('stop', () => c.stop())
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => win?.show())
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_w, _p, callback) => callback(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    controller = new Controller(app.getPath('userData'), (e) => win?.webContents.send('event', e))
    register(controller)
    show()
    app.on('activate', show)
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' || smoke) app.quit()
  })
  app.on('will-quit', () => controller?.store.close())
}
