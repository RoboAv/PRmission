import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

export async function repositoryFlow(app, page) {
  const repo = await mkdtemp(join(tmpdir(), 'Проект PRmission-'))
  const name = 'sample.txt',
    path = join(repo, name)
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'),
        '-c',
        'commit.gpgSign=false',
        ...args,
      ],
      { cwd: repo, windowsHide: true },
    )
  const button = (label) => page.getByRole('button', { name: label, exact: true }).first()
  const click = async (label) => {
    await button(label).click()
    await page.locator('.progress').waitFor({ state: 'hidden' })
  }
  const fill = async (label, text) => page.getByLabel(label).first().fill(text)
  try {
    git('init', '-q')
    await writeFile(path, 'old\n')
    git('add', name)
    git('-c', 'user.name=Smoke', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture')
    // Only the native OS picker and the confirmation for this one test file are substituted.
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
      dialog.showMessageBox = async (_, spec) => {
        if (
          spec.detail !== folder + '\n\nsample.txt' ||
          spec.message !== 'Перенести принятые изменения в рабочие файлы?'
        )
          throw new Error('Unexpected operation in smoke test')
        return { response: 1 }
      }
    }, repo)
    await click('Новый проект')
    await click('Выбрать Git-репозиторий')
    await fill('Название', 'Пробный проект')
    await fill('Задача программирования', 'Заменить old на new в sample.txt')
    await click('Создать проект')
    await page.locator('.intro h1', { hasText: 'Пробный проект' }).waitFor()
    await page.locator('[data-page="requirements"]').click()
    await click('Сформулировать требование')
    await fill('Формулировка', 'Заменить строку')
    await fill('Критерий приёмки', 'Строка new')
    await click('Сохранить версию')
    await click('Одобрить требования')
    await click('Добавить шаг')
    await fill('Что сделать', 'Исправить файл')
    await page.getByLabel('R1', { exact: true }).check()
    await fill('Пути файлов', name)
    await fill('Перед началом', 'Файл доступен')
    await fill('Для приёмки', 'Только new')
    await fill('Для выпуска', 'Изменения проверены')
    await click('Порядок шагов')
    await click('Сохранить версию')
    await page.getByLabel(/Я сверил модель/).check()
    await page.getByRole('button', { name: /Одобрить план v/ }).click()
    await click('Редактор кода')
    await page.getByRole('button', { name: 'Отвязать от файла' }).waitFor()
    assert.equal(await page.getByLabel('Шаблон кода').inputValue(), 'old\n')
    await fill('Шаблон кода', 'new\n')
    await click('Создать черновик')
    await click('Передать на проверку')
    await page.getByLabel(/Подтверждаю условие старта/).check()
    await click('Применить в копии')
    await click('Запустить проверки')
    await fill('Какой риск принимаете', 'Проверено вручную на учебном файле')
    await click('Принять этот риск')
    await fill('Чем подтверждается', 'Сравнение с условием')
    await click('Подтвердить соответствие')
    await fill('На каком основании разрешён выпуск', 'Текст проверен')
    await page.getByLabel(/Я сверил изменения/).check()
    await click('Принять шаг')
    await button('Перенести в проект').waitFor()
    assert.equal(await readFile(path, 'utf8'), 'old\n')
    await click('Перенести в проект')
    await page.locator('h1', { hasText: 'Результат передан' }).waitFor()
    assert.equal(await readFile(path, 'utf8'), 'new\n')
    console.log('OK: create, approve, stage, accept risk, deliver to a temporary repository')
  } finally {
    await rm(repo, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
  }
}
