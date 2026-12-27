/**
 * Partial-claim delivery test — one end-to-end flow with temporary in-memory
 * data (cleaned up automatically with the test run):
 *
 *   donation 10 kg
 *     → NGO A partially claims 4 kg (donation stays AVAILABLE)
 *     → NGO B claims the remaining 6 kg (donation becomes RESERVED)
 *     → volunteer starts + completes the delivery
 *     → partial claim rows are automatically stamped deliveredAt
 *     → each NGO's dashboard reflects only its claimed quantity
 */
import { describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  ngo: { findUnique: vi.fn() },
  donation: { findUnique: vi.fn() },
  delivery: { findUnique: vi.fn() },
  ngoRequest: { findMany: vi.fn() },
  $transaction: vi.fn(),
}))

vi.mock('../src/config/prisma.js', () => ({ prisma: prismaMock }))

vi.mock('../src/services/notificationService.js', () => ({
  NOTIFICATION_TYPES: {
    DONATION_ACCEPTED: 'REQUEST',
    VOLUNTEER_NEEDED: 'NEEDED',
    PICKUP_STARTED: 'PICKUP',
    DELIVERY_STARTED: 'DELIVERY',
    DELIVERY_COMPLETED: 'COMPLETED',
  },
  notifyUsers: vi.fn(),
}))

vi.mock('../src/services/realtime.js', () => ({
  emitToUser: vi.fn(),
  emitToDeliveryRoom: vi.fn(),
}))

import { completeDelivery, startDelivery } from '../src/controllers/deliveryController.js'
import { createRequest, dashboardStats } from '../src/controllers/ngoController.js'
import { notifyUsers } from '../src/services/notificationService.js'

function makeRes() {
  return { json: vi.fn(), status: vi.fn().mockReturnThis() }
}

describe('partial claim delivery', () => {
  it('delivers partially claimed food and automatically updates the partial claim data', async () => {
    vi.clearAllMocks()
    vi.mocked(notifyUsers).mockResolvedValue(1)

    // ── Temporary test data ───────────────────────────────────────────────
    const now = new Date()
    const donor = {
      id: 'donor-1',
      userId: 'donor-user',
      organizationName: 'Temp Kitchen',
      latitude: null as number | null,
      longitude: null as number | null,
    }
    const ngos = [
      { id: 'ngo-a', userId: 'ngo-user-a', ngoName: 'Temp NGO A', address: 'A Street', latitude: null, longitude: null },
      { id: 'ngo-b', userId: 'ngo-user-b', ngoName: 'Temp NGO B', address: 'B Street', latitude: null, longitude: null },
    ]
    const donation = {
      id: 'don-1',
      donorId: donor.id,
      foodName: 'Temp Biryani',
      quantity: 10,
      unit: 'kg',
      status: 'AVAILABLE',
      expiryTime: null as Date | null,
      pickupTime: null as Date | null,
      pickupAddress: 'Temp pickup address',
      latitude: null as number | null,
      longitude: null as number | null,
    }
    const requests: Array<{
      id: string
      ngoId: string
      donationId: string
      quantity: number | null
      unit: string | null
      status: string
      requestedAt: Date
      acceptedAt: Date | null
      rejectedAt: Date | null
      deliveredAt: Date | null
    }> = []
    const assignment = {
      id: 'asg-1',
      volunteerId: 'vol-1',
      donationId: donation.id,
      status: 'ACCEPTED',
      assignedAt: now,
      acceptedAt: now,
      pickupTime: null as Date | null,
      deliveryTime: null as Date | null,
    }
    const delivery = {
      id: 'del-1',
      assignmentId: assignment.id,
      pickupLocation: donation.pickupAddress,
      dropLocation: ngos[0]!.address,
      dropLatitude: null as number | null,
      dropLongitude: null as number | null,
      status: 'VOLUNTEER_ASSIGNED',
      startedAt: null as Date | null,
      completedAt: null as Date | null,
      approachingNotifiedAt: null as Date | null,
      eta: null as Date | null,
      distance: null as number | null,
    }
    const volunteer = {
      id: 'vol-1',
      userId: 'vol-user',
      availability: 'AVAILABLE',
      totalDeliveries: 0,
    }

    const tx = {
      ngoRequest: {
        findMany: vi.fn(async ({ where }: { where: { donationId: string; status: string } }) =>
          requests
            .filter((r) => r.donationId === where.donationId && r.status === where.status)
            .map((r) => ({ quantity: r.quantity })),
        ),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = {
            id: `req-${requests.length + 1}`,
            ngoId: data.ngoId as string,
            donationId: data.donationId as string,
            quantity: (data.quantity as number | null | undefined) ?? null,
            unit: (data.unit as string | null | undefined) ?? null,
            status: data.status as string,
            requestedAt: new Date(),
            acceptedAt: (data.acceptedAt as Date | null | undefined) ?? null,
            rejectedAt: null,
            deliveredAt: null,
          }
          requests.push(row)
          return { ...row }
        }),
        updateMany: vi.fn(
          async ({ where, data }: { where: { donationId?: string; status?: string }; data: Record<string, unknown> }) => {
            let count = 0
            for (const r of requests) {
              if (where.donationId && r.donationId !== where.donationId) continue
              if (where.status && r.status !== where.status) continue
              Object.assign(r, data)
              count += 1
            }
            return { count }
          },
        ),
      },
      donation: {
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          if (donation.id !== where.id) throw new Error('Unexpected donation id')
          Object.assign(donation, data)
          return { ...donation }
        }),
      },
      delivery: {
        updateMany: vi.fn(
          async ({ where, data }: { where: { id: string; status?: string }; data: Record<string, unknown> }) => {
            if (delivery.id !== where.id || (where.status && delivery.status !== where.status)) return { count: 0 }
            Object.assign(delivery, data)
            return { count: 1 }
          },
        ),
      },
      volunteerAssignment: {
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          if (assignment.id !== where.id) throw new Error('Unexpected assignment id')
          Object.assign(assignment, data)
          return { ...assignment }
        }),
      },
      volunteer: {
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          if (volunteer.id !== where.id) throw new Error('Unexpected volunteer id')
          if (typeof data.availability === 'string') volunteer.availability = data.availability
          const total = data.totalDeliveries as { increment?: number } | undefined
          if (total?.increment) volunteer.totalDeliveries += total.increment
          return { ...volunteer }
        }),
      },
      auditLog: { create: vi.fn(async () => ({})) },
    }

    prismaMock.ngo.findUnique.mockImplementation(async ({ where }: { where: { id?: string; userId?: string } }) =>
      ngos.find((n) => (where.id ? n.id === where.id : n.userId === where.userId)) ?? null,
    )
    prismaMock.donation.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
      if (donation.id !== where.id) return null
      return { ...donation, donor }
    })
    prismaMock.delivery.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
      if (delivery.id !== where.id) return null
      const accepted = requests.filter((r) => r.donationId === donation.id && r.status === 'ACCEPTED')
      const first = accepted[0]
      const firstNgo = first ? ngos.find((n) => n.id === first.ngoId) : undefined
      return {
        ...delivery,
        assignment: {
          ...assignment,
          volunteer: { ...volunteer, user: { id: volunteer.userId, fullName: 'Temp Volunteer' } },
          donation: {
            ...donation,
            donor: { userId: donor.userId, organizationName: donor.organizationName },
            requests:
              first && firstNgo
                ? [{ ...first, ngo: { userId: firstNgo.userId, ngoName: firstNgo.ngoName } }]
                : [],
          },
        },
      }
    })
    prismaMock.ngoRequest.findMany.mockImplementation(
      async ({ where }: { where: { ngoId: string; status?: string } }) =>
        requests
          .filter((r) => r.ngoId === where.ngoId && (!where.status || r.status === where.status))
          .map((r) => ({
            ...r,
            donation: {
              ...donation,
              images: [],
              category: { name: 'Rice' },
              donor: { organizationName: donor.organizationName },
              predictions: [],
              assignments: [{ ...assignment, delivery: { status: delivery.status, completedAt: delivery.completedAt } }],
            },
          })),
    )
    prismaMock.$transaction.mockImplementation(async (cb: (client: typeof tx) => unknown) => cb(tx))

    // ── 1. Two partial claims complete the 10 kg donation ─────────────────
    const ngoAReq = { user: { userId: 'ngo-user-a', role: 'NGO', email: 'a@test' }, body: { donationId: donation.id, quantity: 4, unit: 'kg' } }
    const resA = makeRes()
    await createRequest(ngoAReq as never, resA as never)

    expect(resA.status).toHaveBeenCalledWith(201)
    expect(donation.status).toBe('AVAILABLE')
    expect(requests[0]).toMatchObject({ quantity: 4, unit: 'kg', status: 'ACCEPTED', deliveredAt: null })

    const ngoBReq = { user: { userId: 'ngo-user-b', role: 'NGO', email: 'b@test' }, body: { donationId: donation.id, quantity: 6, unit: 'kg' } }
    const resB = makeRes()
    await createRequest(ngoBReq as never, resB as never)

    expect(resB.status).toHaveBeenCalledWith(201)
    expect(donation.status).toBe('RESERVED')
    expect(requests[1]).toMatchObject({ quantity: 6, unit: 'kg', status: 'ACCEPTED', deliveredAt: null })

    // ── 2. Volunteer starts and completes the delivery ────────────────────
    const volunteerReq = {
      params: { id: delivery.id },
      user: { userId: 'vol-user', role: 'VOLUNTEER', email: 'vol@test' },
    }
    const startRes = makeRes()
    await startDelivery(volunteerReq as never, startRes as never)

    expect(delivery.status).toBe('IN_TRANSIT')
    expect(donation.status).toBe('PICKED_UP')

    const completeRes = makeRes()
    await completeDelivery(volunteerReq as never, completeRes as never)

    // ── 3. Delivery data + partial claim rows update automatically ────────
    expect(delivery.status).toBe('DELIVERED')
    expect(donation.status).toBe('DELIVERED')
    expect(assignment.status).toBe('DELIVERED')
    expect(volunteer).toMatchObject({ availability: 'AVAILABLE', totalDeliveries: 1 })

    expect(requests.map((r) => r.quantity)).toEqual([4, 6])
    for (const request of requests) {
      expect(request.status).toBe('ACCEPTED')
      expect(request.deliveredAt).toBeInstanceOf(Date)
    }

    // ── 4. Each NGO dashboard only counts its own claimed quantity ────────
    const statsResA = makeRes()
    await dashboardStats(
      { user: { userId: 'ngo-user-a', role: 'NGO', email: 'a@test' } } as never,
      statsResA as never,
    )
    expect(statsResA.json).toHaveBeenCalledWith(
      expect.objectContaining({ acceptedCount: 1, mealsDistributed: 16, peopleServed: 16, inventory: [] }),
    )

    const statsResB = makeRes()
    await dashboardStats(
      { user: { userId: 'ngo-user-b', role: 'NGO', email: 'b@test' } } as never,
      statsResB as never,
    )
    expect(statsResB.json).toHaveBeenCalledWith(
      expect.objectContaining({ acceptedCount: 1, mealsDistributed: 24, peopleServed: 24, inventory: [] }),
    )
  })
})
