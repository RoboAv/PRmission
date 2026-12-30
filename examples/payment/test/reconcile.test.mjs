import test from 'node:test'
import assert from 'node:assert/strict'
import { reconcile } from '../src/reconcile.mjs'

const HOUR = 3_600_000
const sentAt = Date.UTC(2026, 1, 5, 13, 30)
const checkAt = sentAt + 24 * HOUR
const payment = Object.freeze({id:'p-117', key:'once-81', state:'pending', sentAt})

// A deterministic local double. No network, timers or real transactions.
function fakeProvider(readResult, originalDebit, now) {
  const log = []
  let debits = originalDebit
  return {
    log,
    get debits() {return debits},
    async charge(id,key) {
      log.push(['charge', id, key, now])
      if (id !== payment.id || key !== payment.key || now - sentAt > HOUR) debits++
      return 'paid'
    },
    async status(id) {
      log.push(['status', id, now])
      return readResult
    },
  }
}

for (const delta of [0, HOUR / 2, HOUR, 24 * HOUR - 1, 24 * HOUR + 1]) {
  test('Вне момента проверки действий нет, смещение '+delta+' мс',async () => {
    const now = sentAt + delta
    const provider = fakeProvider('unknown',1,now)
    const state = await reconcile(payment,now,provider)
    assert.deepEqual(state,payment)
    assert.deepEqual(provider.log,[])
  })
}

for (const [outcome, n0] of [['paid',1], ['unknown',1], ['unknown',0]]) {
  test('Через 24 часа ответ '+outcome+', исходных списаний '+n0, async () => {
    const service = fakeProvider(outcome,n0,checkAt)
    const next = await reconcile(payment,checkAt,service)
    assert.equal(service.debits,n0,'Число списаний изменилось')
    assert.deepEqual(service.log, [['status',payment.id,checkAt]],'Разрешено только чтение статуса')
    assert.equal(next.id,payment.id)
    assert.equal(next.state,outcome === 'paid' ? 'paid' : 'pending')
    assert.equal(next.needsReview,outcome === 'unknown')
    assert.equal(next.checkedAt,checkAt)
    const again = await reconcile(Object.freeze(next),checkAt,service)
    assert.deepEqual(again,next)
    assert.equal(service.log.length,1,'Повторный запуск не должен вызывать провайдера')
  })
}

test('Для завершённой операции запрос не нужен',async () => {
  const service = fakeProvider('paid',1,checkAt)
  const previous = {...payment,state:'paid'}
  assert.deepEqual(await reconcile(previous,checkAt,service),previous)
  assert.deepEqual(service.log,[])
})
