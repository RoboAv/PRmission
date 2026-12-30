import { _electron as electron } from 'playwright'
import { mkdtemp, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const profile = await mkdtemp(join(tmpdir(), 'prmission-package-'))
const executablePath = resolve(process.argv[2] || 'release/win-unpacked/PRmission.exe')
let client
try {
  client = await electron.launch({
    executablePath,
    args: ['--user-data-dir=' + profile],
    timeout: 45000,
  })
  const info = await client.evaluate(({ app }) => ({
    packaged: app.isPackaged,
    data: app.getPath('userData'),
    name: app.getName(),
    version: app.getVersion(),
  }))
  assert(info.packaged)
  assert.equal(await realpath(info.data), await realpath(profile))
  const page = await client.firstWindow()
  await page.locator('.intro h1').waitFor({ timeout: 15000 })
  await page.locator('[data-page="architecture"]').click()
  await page.locator('.dm-block').first().waitFor({ timeout: 15000 })
  await page.locator('[data-page="lattice"]').click()
  await page.locator('.lv-preview').first().waitFor({ timeout: 15000 })
  console.log(info.name, info.version, 'OK: packaged app, temporary profile, diagram, code')
} finally {
  await client?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
