import { env } from '../config/env.js'
import { prisma } from '../config/prisma.js'

let timer: NodeJS.Timeout | null = null

const CLEANUP_AGE_MS = 5 * 60 * 1000 // 5 minutes

async function sweep(): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - CLEANUP_AGE_MS)

    const result = await prisma.notification.deleteMany({
      where: {
        isRead: true,
        readAt: { not: null, lt: cutoff },
      },
    })

    if (result.count > 0) {
      console.log(`[notification-cleanup] deleted ${result.count} read notifications older than 5 minutes`)
    }
  } catch (err) {
    console.error('[notification-cleanup] sweep failed:', err)
  }
}

/**
 * Starts the periodic notification cleanup job.
 * Deletes notifications that have been read for more than 5 minutes.
 * Runs immediately on boot, then every `NOTIFICATION_CLEANUP_INTERVAL_MS`.
 */
export function startNotificationCleanupJob(): void {
  if (env.NODE_ENV === 'test' || timer) return

  void sweep()
  timer = setInterval(() => void sweep(), env.NOTIFICATION_CLEANUP_INTERVAL_MS)
  timer.unref()
}