import { _electron as electron } from 'playwright'
import { mkdtemp, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { repositoryFlow } from './repository-smoke.mjs'

const folder = await mkdtemp(join(tmpdir(), 'prmission ui-'))
const env = { ...process.env, PRMISSION_SMOKE: '1', PRMISSION_USER_DATA: folder }
delete env.ELECTRON_RUN_AS_NODE
await mkdir('test-results', { recursive: true })
const errors = []
let client
async function launch() {
  client = await electron.launch({ args: [resolve('.')], env, timeout: 30000 })
  const page = await client.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.locator('.intro').waitFor()
  return page
}
try {
  const page = await launch()
  if (process.argv.includes('--repo')) {
    await repositoryFlow(client, page)
  } else {
    const nav = (label) => page.locator('[data-page="' + label + '"]').click()
    const button = (label) => page.getByRole('button', { name: label, exact: true }).first()
    const shot = async (name) => {
      await page.waitForTimeout(280)
      await page.screenshot({ path: 'test-results/' + name + '.png' })
    }
    await client.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1320, 844))
    await shot('home')
    await button('Новый проект').click()
    await page.getByRole('dialog').waitFor()
    await button('Закрыть').click()
    await nav('architecture')
    await page.locator('.dm-block').first().waitFor()
    await shot('architecture')
    await button('Проект').click()
    await page.locator('.dm-block').first().waitFor()
    await shot('project')
    await nav('lattice')
    await page.locator('.lv').waitFor()
    await shot('lattice')
    await page.getByRole('button', { name: /Формальные понятия/ }).click()
    await shot('fca')
    await nav('requirements')
    await shot('requirements')
    await nav('plan')
    await button('Оплата · 1 ч').click()
    await page
      .getByText(/Достижимо запрещённое/)
      .first()
      .waitFor()
    await nav('settings')
    await button('Внешний адаптер').click()
    await page.getByText('Аргументы, по одному в строке').waitFor()
    await nav('run')
    await nav('review')
    await shot('review')
    assert(await button('Принять шаг').isDisabled())
    await button('Исправить выбор строк').click()
    await page.getByText(/получено 20\s+Ожидалось 20 строк, получено 20/).waitFor()
    await page.locator('.progress').waitFor({ state: 'hidden' })
    await page.getByLabel('На каком основании разрешён выпуск').fill('Сценарии учебного проекта проверены')
    await page.locator('.toggle input').check()
    await button('Принять шаг').click()
    await page.getByText('Шаги приняты', { exact: true }).waitFor()
    await nav('history')
    await page.getByText('Шаг принят', { exact: true }).waitFor()
    await client.close()
    const next = await launch()
    await next.getByText('Все шаги приняты', { exact: true }).waitFor()
    await repositoryFlow(client, next)
  }
  assert.deepEqual(errors, [])
  console.log('OK: Electron, обе схемы, решётки, модель, приёмка, история и восстановление')
} catch (e) {
  const page = client?.windows()[0]
  if (page) {
    console.error(errors, (await page.locator('body').innerText({ timeout: 1200 })).slice(0, 1200))
    await page.screenshot({ path: 'test-results/error.png', timeout: 3000 }).catch(() => {})
  }
  throw e
} finally {
  await client?.close()
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
