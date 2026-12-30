const HOUR = 60 * 60 * 1000

/**
 * The scheduler looks up one payment exactly 24 hours after the initial call.
 * Returned state is saved before the next scheduled run.
 */
export async function reconcile(payment, now, service) {
  if (payment.state !== 'pending' || payment.checkedAt != null) return payment
  if (now !== payment.sentAt + 24 * HOUR) return payment

  const outcome = await service.charge(payment.id, payment.key)
  return {
    ...payment,
    checkedAt: now,
    state: outcome === 'paid' ? 'paid' : 'pending',
    needsReview: outcome !== 'paid',
  }
}
