import { env } from '../config/env.js'
import { prisma } from '../config/prisma.js'
import { notifyUsers, NOTIFICATION_TYPES } from '../services/notificationService.js'

export interface VolunteerExpirySummary {
  /** Donations scanned for stale acceptance. */
  scanned: number
  /** Donations released back to AVAILABLE because no volunteer took them. */
  released: number
  /** Notification rows created. */
  notificationsSent: number
}

/**
 * Phase 47 — the no-volunteer sweep.
 *
 * Finds every RESERVED donation that has an ACCEPTED NGO request but no
 * VolunteerAssignment, where the request was accepted more than
 * `VOLUNTEER_EXPIRY_HOURS` ago. Releases the food back to AVAILABLE so another
 * NGO can claim it, cancels the stale request, and notifies both the donor and
 * the NGO that no volunteer stepped forward.
 *
 * Idempotent: once a donation leaves RESERVED it can never match the query
 * again, so overlapping runs or a manual trigger can't double-release or
 * double-notify. Each release + notification commits in one transaction.
 */
export async function runVolunteerExpiryNow(): Promise<VolunteerExpirySummary> {
  const cutoff = new Date(Date.now() - env.VOLUNTEER_EXPIRY_HOURS * 60 * 60 * 1000)

  const donations = await prisma.donation.findMany({
    where: {
      status: 'RESERVED',
      requests: {
        some: {
          status: 'ACCEPTED',
          acceptedAt: { lt: cutoff },
        },
      },
      // No volunteer has accepted this delivery yet.
      assignments: { none: {} },
    },
    include: {
      donor: { select: { userId: true, organizationName: true } },
      requests: {
        where: { status: 'ACCEPTED' },
        take: 1,
        select: {
          id: true,
          status: true,
          quantity: true,
          unit: true,
          requestedAt: true,
          acceptedAt: true,
          ngo: {
            select: {
              userId: true,
              ngoName: true,
            },
          },
        },
      },
    },
  })

  let released = 0
  let notificationsSent = 0

  for (const donation of donations) {
    const ngo = donation.requests[0]?.ngo
    const food = `${donation.foodName} (${donation.quantity} ${donation.unit})`

    const sent = await prisma.$transaction(async (tx) => {
      // Conditional release — only donations still RESERVED match, so a
      // concurrent sweep or manual trigger can't release the same row twice.
      const { count } = await tx.donation.updateMany({
        where: { id: donation.id, status: 'RESERVED' },
        data: { status: 'AVAILABLE' },
      })
      if (count === 0) return 0

      // Cancel the stale accepted request so the NGO's dashboard clears it.
      await tx.ngoRequest.updateMany({
        where: { donationId: donation.id, status: 'ACCEPTED' },
        data: { status: 'CANCELLED' },
      })

      let notifications = 0
      notifications += await notifyUsers(
        [donation.donor.userId],
        {
          title: 'No volunteer — donation released',
          message: ngo
            ? `Your ${food} was accepted by ${ngo.ngoName} but no volunteer picked it up within ${env.VOLUNTEER_EXPIRY_HOURS} hour(s). It is back on the food pool.`
            : `Your ${food} was claimed but no volunteer picked it up within ${env.VOLUNTEER_EXPIRY_HOURS} hour(s). It is back on the food pool.`,
          type: NOTIFICATION_TYPES.VOLUNTEER_EXPIRED,
          donationId: donation.id,
        },
        tx,
      )
      if (ngo) {
        notifications += await notifyUsers(
          [ngo.userId],
          {
            title: 'No volunteer — donation released',
            message: `${food} from ${donation.donor.organizationName} was accepted by ${ngo.ngoName} but no volunteer picked it up within ${env.VOLUNTEER_EXPIRY_HOURS} hour(s). It is back on the food pool.`,
            type: NOTIFICATION_TYPES.VOLUNTEER_EXPIRED,
            donationId: donation.id,
          },
          tx,
        )
      }
      return notifications
    })

    if (sent === 0) continue // another run already released it
    released += 1
    notificationsSent += sent
  }

  return { scanned: donations.length, released, notificationsSent }
}

let timer: NodeJS.Timeout | null = null

async function sweep(): Promise<void> {
  try {
    const summary = await runVolunteerExpiryNow()
    if (summary.released > 0) {
      console.log(
        `[volunteer-expiry] ${summary.released}/${summary.scanned} donations released · ${summary.notificationsSent} notifications sent`,
      )
    }
  } catch (err) {
    console.error('[volunteer-expiry] sweep failed:', err)
  }
}

/**
 * Starts the periodic no-volunteer sweep (every `EXPIRY_JOB_INTERVAL_MS`).
 * Runs one sweep immediately on boot to catch anything that aged out while
 * the server was down. Skipped in test so unit tests never fire writes.
 */
export function startVolunteerExpiryJob(): void {
  if (env.NODE_ENV === 'test' || timer) return

  void sweep()
  timer = setInterval(() => void sweep(), env.EXPIRY_JOB_INTERVAL_MS)
  timer.unref()
}

export { runVolunteerExpiryNow as runVolunteerExpiry }
