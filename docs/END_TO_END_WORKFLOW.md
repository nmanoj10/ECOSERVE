# ECOSERVE — End-to-End Workflow Documentation

This document provides a step-by-step walkthrough of the complete ECOSERVE platform workflow, explaining every major component, how they interact, and the main logic implemented in the codebase.

---

## Table of Contents

1. [System Overview](#system-overview)
2. [Core User Flows](#core-user-flows)
3. [Priority System (Rescue Tiers)](#priority-system-rescue-tiers)
4. [Distance Calculation (Haversine Formula)](#distance-calculation-haversine-formula)
5. [Socket.IO Real-time Architecture](#socketio-real-time-architecture)
6. [Map Integration & Routing](#map-integration--routing)
7. [Live Tracking](#live-tracking)
8. [All Functions Reference](#all-functions-reference)
9. [Database Models & Relationships](#database-models--relationships)
10. [Background Jobs](#background-jobs)
11. [API Endpoints Summary](#api-endpoints-summary)

---

## System Overview

ECOSERVE is a food redistribution platform connecting **Donors** (restaurants, caterers), **NGOs** (shelters, community kitchens), and **Volunteers** (delivery riders) to reduce food waste and feed people in need.

### Three Main Flows

| Flow | Description | Key Actors |
|------|-------------|------------|
| **Standard Delivery** | Donor lists food → NGO claims → Volunteer delivers | Donor, NGO, Volunteer |
| **Rescue Redistribution** | Food about to expire → Volunteer picks up & hands out directly at transit points | Donor, Volunteer |
| **Live Tracking** | Real-time GPS sharing during active deliveries | Volunteer (sender), Donor + NGO (watchers) |

---

## Core User Flows

### 1. Standard Delivery Flow

```
┌─────────────┐     ┌─────────────┐     ┌─────────────┐     ┌─────────────┐
│   DONOR     │────▶│    NGO      │────▶│  VOLUNTEER  │────▶│   NGO       │
│  (lists)    │     │  (claims)   │     │ (delivers)  │     │ (receives)  │
└─────────────┘     └─────────────┘     └─────────────┘     └─────────────┘
      │                   │                   │                   │
      ▼                   ▼                   ▼                   ▼
  Create           POST /ngo/          POST /assignments      POST /deliveries/
  Donation         requests            (accept)               start (pickup)
      │                   │                   │                   │
      ▼                   ▼                   ▼                   ▼
  AI Freshness     Request            Assignment +         IN_TRANSIT
  Score +          ACCEPTED           Delivery created      Live GPS
  Classifier       (donor)            Volunteer→BUSY        tracking
      │                   │                   │                   │
      ▼                   ▼                   ▼                   ▼
  AVAILABLE        Donation→        Delivery:             Real-time
  status           RESERVED         VOLUNTEER_ASSIGNED    location updates
                                            │                   │
                                            ▼                   ▼
                                    POST /deliveries/     "Approaching"
                                    /complete                alert (500m)
                                            │
                                            ▼
                                    DELIVERED +         Notifications
                                    Volunteer→AVAILABLE  to all
```

**Step-by-step:**

1. **Donor creates donation** (`POST /api/v1/donations`)
   - Validates donor profile exists
   - Creates food category (upsert by name)
   - Saves donation with images, expiry, pickup time/address, coordinates
   - Triggers **AI Freshness Scoring** (rule-based + optional Python classifier)
   - Returns donation + AI prediction

2. **NGO claims donation** (`POST /api/v1/ngo/requests`)
   - NGO must be verified
   - Creates `NgoRequest` with status `PENDING`
   - Donor accepts/rejects (`PATCH /ngo/requests/:id`)

3. **Donor accepts NGO request**
   - Donation status → `RESERVED`
   - NGO request status → `ACCEPTED`
   - Notifies NGO + nearby volunteers ("Volunteers needed")

4. **Volunteer accepts delivery** (`POST /api/v1/assignments`)
   - Volunteer must be `AVAILABLE`
   - Vehicle capacity check
   - Creates `VolunteerAssignment` (status `ACCEPTED`) + `Delivery` (status `VOLUNTEER_ASSIGNED`)
   - Volunteer availability → `BUSY`
   - Computes distance/ETA to pickup
   - Returns recommendation rank for transparency
   - Notifies donor, NGO, volunteer

5. **Volunteer starts pickup** (`POST /api/v1/deliveries/:id/start`)
   - Atomic status transitions: Delivery→`IN_TRANSIT`, Donation→`PICKED_UP`, Assignment→`IN_TRANSIT`
   - Live GPS tracking begins
   - Notifies donor + NGO

6. **Live GPS tracking** (Socket.IO `delivery:gps` or REST `POST /deliveries/:id/location`)
   - Volunteer sends position every ~10s
   - Server persists to `delivery_locations` (throttled: 15s or 50m movement)
   - Broadcasts to `delivery:{id}` room (donor + NGO + volunteer)
   - **Approaching alert**: once within 500m of drop point → notification + realtime event

7. **Volunteer completes delivery** (`POST /api/v1/deliveries/:id/complete`)
   - Atomic: Delivery→`DELIVERED`, Donation→`DELIVERED`, Assignment→`DELIVERED`
   - Volunteer → `AVAILABLE`, `totalDeliveries++`
   - Notifies donor + NGO + volunteer
   - Real-time status broadcast

---

### 2. Rescue Redistribution Flow (Emergency Food Rescue)

```
┌─────────────┐     ┌──────────────────┐     ┌─────────────┐     ┌──────────────────┐
│   DONOR     │────▶│  RESCUE SWEEP    │────▶│  VOLUNTEER  │────▶│  HANDOUT SPOTS   │
│  (lists)    │     │  (background)    │     │  (claims)   │     │  (stations,      │
└─────────────┘     └──────────────────┘     └─────────────┘     │  shelters, etc)  │
      │                   │                   │                   └──────────────────┘
      ▼                   ▼                   ▼
  Create           Scans AVAILABLE      POST /volunteer/
  Donation         donations in         rescue-claim
  (no NGO          expiry window        (donationId +
   needed)         Alerts donor +        distributionSpot)
      │            nearby volunteers      │
      ▼                   ▼                   ▼
  AI Scoring     Priority tiers:      Donation→RESERVED
  (freshness)    NORMAL/INCREASED/     Assignment + Delivery
      │          URGENT/EMERGENCY         (drop = chosen spot)
      ▼                   ▼                   ▼
  AVAILABLE      Notifications        Live tracking works
  status         with Maps links      exactly like NGO flow
```

**Step-by-step:**

1. **Donor lists food** — same as standard, but no NGO needed
2. **Background rescue sweep** runs every `RESCUE_INTERVAL_MS` (default 5 min)
   - Finds `AVAILABLE` donations within `RESCUE_WINDOW_HOURS` (default 6h) of expiry
   - Computes **priority tier** based on hours left until expiry
   - Only alerts when tier **escalates** (never re-alerts at same/lower tier)
   - Finds nearby `AVAILABLE` volunteers within `VOLUNTEER_RADIUS_KM` (default 5km)
   - Sends notifications with **Google Maps links** to transit points (stations, shelters, etc.)
3. **Volunteer sees rescue alert** → opens dashboard with `?rescue=<donationId>`
4. **Rescue map loads** (`GET /volunteer/rescue-spots`)
   - Shows donor pickup pin + nearby handout spots from **Overpass API (OpenStreetMap)**
   - Each spot: name, type, address, distance, travel time, Maps link
5. **Volunteer claims rescue** (`POST /volunteer/rescue-claim`)
   - Atomic: Donation `AVAILABLE` → `RESERVED` (guarded update)
   - Cancels any pending NGO requests
   - Creates Assignment + Delivery (drop = chosen distribution spot)
   - Volunteer → `BUSY`
   - Notifies donor + volunteer
5. **Rest works exactly like standard delivery** — pickup, live tracking, completion

---

### 3. Live Tracking Flow

```
VOLUNTEER (mobile browser)          BACKEND (Socket.IO)           DONOR/NGO (dashboard)
     │                                   │                             │
     ├─ connectSocket(token) ──────────▶│                             │
     │                                   │                             │
     ├─ joinDeliveryRoom(id) ─────────▶│                             │
     │                                   │                             │
     │                        (auth + join room)                      │
     │                                   │                             │
     ├─ watchPosition() ──────────────▶│                             │
     │   (every GPS fix)                │                             │
     ├─ sendGpsPosition() ───────────▶│                             │
     │        {lat, lng, acc, speed,    │                             │
     │         heading, timestamp}      │                             │
     │                                   │                             │
     │                         [validate]                            │
     │                         [throttle persist]                   │
     │                         [broadcast to room]                  │
     │                                   ├─ emit('delivery:location')──▶│
     │                                   │    {lat, lng, ...}           │
     │                                   │                             │
     │                                   ├─ maybeNotifyApproaching()──▶│
     │                                   │    (once at 500m)            │
     │                                   │                             │
     │                                   │                             │
```

---

## Priority System (Rescue Tiers)

### How It Works

The rescue system uses **time-until-expiry** to assign a priority tier. This is evaluated on every sweep.

**File:** `backend/src/services/rescuePriority.ts`

```typescript
// Environment-configurable thresholds (hours)
RESCUE_PRIORITY_INCREASED_HOURS = 6   // default
RESCUE_PRIORITY_URGENT_HOURS      = 3   // default
RESCUE_PRIORITY_EMERGENCY_HOURS   = 1   // default

// Tier logic:
hoursLeft >= 6h          → NORMAL      (ℹ️)
3h ≤ hoursLeft < 6h      → INCREASED   (⚡)
1h ≤ hoursLeft < 3h      → URGENT      (🚨)
hoursLeft < 1h           → EMERGENCY   (⛔)
```

### Escalation-Only Alerts

**Critical design:** A donation is only notified when its tier **rises**. The sweep compares `stored rescuePriorityLevel` (from last alert) vs. current computed tier.

```typescript
// In rescueService.ts collectActionable()
const storedRank = storedLevel ? RESCUE_PRIORITY_RANK[storedLevel] : -1
if (RESCUE_PRIORITY_RANK[priority.level] <= storedRank) continue  // Skip — no escalation
```

**Example timeline:**
| Time | Hours Left | Tier | Alert Sent? |
|------|------------|------|-------------|
| 5h before expiry | 5h | INCREASED | ✅ First alert |
| 2.5h before expiry | 2.5h | URGENT | ✅ Escalated |
| 45min before expiry | 0.75h | EMERGENCY | ✅ Escalated |
| 30min before expiry | 0.5h | EMERGENCY | ❌ Same tier |

### Priority in Notifications

- **Title** includes emoji: `ℹ️ Normal`, `⚡ Increased`, `🚨 Urgent`, `⛔ Emergency`
- **Message** includes countdown: `"45 min left"`, `"~3h left"`
- **Maps links** to transit spots (railway stations, bus stands, shelters)

---

## Distance Calculation (Haversine Formula)

### Implementation

**File:** `backend/src/utils/geo.ts`

```typescript
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const EARTH_RADIUS_KM = 6371

  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a))
}
```

### Where It's Used

| Location | Purpose |
|----------|---------|
| `rescueService.ts` | Find volunteers within `VOLUNTEER_RADIUS_KM` (5km) of expiring food |
| `recommendationService.ts` | Score volunteers by distance to pickup (decay at 15km) |
| `deliveryService.ts` | "Approaching" alert at 500m from drop point |
| `transitService.ts` | Distance from pickup to handout spots |
| `volunteerController.ts` | Distance for rescue claim, dashboard stats |
| `assignmentController.ts` | Distance/ETA for volunteer acceptance |

### Frontend Usage

The frontend **does not compute distances** — all distances come from the backend API responses. The map components only render coordinates.

---

## Socket.IO Real-time Architecture

### Server Setup

**File:** `backend/src/sockets/index.ts`

```typescript
export function attachSocketServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: { origin: allowedOrigins, credentials: true }
  })

  // Auth middleware — same JWT as REST API
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token
    const payload = await verifyLocalToken(token)
    socket.data.userId = payload.sub
    next()
  })

  io.on('connection', (socket) => {
    const userId = socket.data.userId
    socket.join(`user:${userId}`)  // Personal room for notifications

    // Delivery room events
    socket.on('delivery:join', async (deliveryId) => { ... })
    socket.on('delivery:leave', (deliveryId) => { ... })
    socket.on('delivery:gps', async (raw) => { ... })  // Main GPS handler
  })
}
```

### Room Structure

| Room | Members | Purpose |
|------|---------|---------|
| `user:{userId}` | Single user | Push notifications, personal alerts |
| `delivery:{deliveryId}` | Volunteer + Donor + NGO | Live GPS tracking, status updates |

### Access Control

Only authorized participants can join a delivery room:
```typescript
async function canAccessDelivery(userId, deliveryId) {
  const delivery = await prisma.delivery.findUnique({ ... })
  return delivery.assignment.volunteer.userId === userId
      || delivery.assignment.donation.donor.userId === userId
      || delivery.assignment.donation.requests[0]?.ngo.userId === userId
}
```

### GPS Handler (`delivery:gps`)

1. **Validate** input with Zod schema
2. **Authorize** — only assigned volunteer can send
3. **Check status** — only `IN_TRANSIT` deliveries
4. **Throttle persistence** (Phase 27):
   - Save to DB every 15s OR when moved >50m
   - `lastSaved` Map tracks last persisted sample per delivery
5. **Broadcast immediately** to `delivery:{id}` room (all watchers)
6. **Trigger approaching check** — shared with REST endpoint

### Realtime Service (Service-to-Socket Bridge)

**File:** `backend/src/services/realtime.ts`

```typescript
let ioRef: Server | null = null

export function setRealtime(io: Server): void { ioRef = io }
export function getRealtime(): Server | null { return ioRef }

// Used by background jobs, controllers to push events
export function emitToUser(userId, event, payload) {
  ioRef?.to(`user:${userId}`).emit(event, payload)
}
export function emitToDeliveryRoom(deliveryId, event, payload) {
  ioRef?.to(`delivery:${deliveryId}`).emit(event, payload)
}
```

**Set once at boot** in `server.ts`:
```typescript
const io = attachSocketServer(httpServer)
setRealtime(io)
```

---

## Map Integration & Routing

### Map Tiles: OpenStreetMap via Leaflet

**Frontend:** `react-leaflet` + `leaflet`
- Tile URL: `https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png`
- No API key required

### Routing: OSRM (Open Source Routing Machine)

**File:** `frontend/src/services/routing.ts`

```typescript
const OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving'

export async function getRoute(pickup, drop): Promise<RouteResult | null> {
  const url = `${OSRM_BASE}/${pLng},${pLat};${dLng},${dLat}?geometries=geojson&overview=full`
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  // Returns { geometry: [lat,lng][], distanceKm, durationSec }
}
```

**Used in:** `DeliveryMap.tsx` — draws road route between pickup→drop (and origin→pickup→drop for full journey)

### Two Map Components

| Component | Purpose | Data Source |
|-----------|---------|-------------|
| `DeliveryMap` | Standard delivery route | Backend API (`/deliveries/tracking`) + OSRM |
| `RescueSpotsMap` | Rescue handout spots | Overpass API (OSM) via backend |

### Rescue Spots: Overpass API (OpenStreetMap)

**File:** `backend/src/services/transitService.ts`

```typescript
// Queries Overpass for: railway=station, highway=bus_stop, amenity=shelter/place_of_worship/community_centre
const query = `
  [out:json][timeout:20];
  ( nwr["railway"="station"](around:${radius},${lat},${lng});
    nwr["highway"="bus_stop"](around:${radius},${lat},${lng}); );
  out center tags 8;
  ( nwr["amenity"="shelter"](around:${radius},${lat},${lng});
    nwr["amenity"="place_of_worship"](around:${radius},${lat},${lng});
    nwr["amenity"="community_centre"](around:${radius},${lat},${lng}); );
  out center tags 4;
`
```

**Returns:** `TransitPoint[]` with name, type, address, coordinates, distance, travel time estimate

**Frontend:** `RescueSpotsPanel` + `RescueSpotsMap` — shows donor pin + handout spots with Maps links

---

## Live Tracking

### Frontend Hook: `useDeliveryTracking`

**File:** `frontend/src/hooks/useDeliveryTracking.ts`

```typescript
export function useDeliveryTracking(deliveryId, isActive) {
  // Starts navigator.geolocation.watchPosition when isActive=true
  // Throttles: sends at most once per 10 seconds
  // Connects socket, joins delivery room
  // Returns { isTracking, position, error }
}
```

**Triggered in:** `VolunteerDashboardPage.tsx`
```typescript
const isTransit = assignment?.status === 'IN_TRANSIT'
const { isTracking, position, error } = useDeliveryTracking(assignment?.delivery?.id, isTransit)
```

### GPS Sample Structure

```typescript
interface GpsSample {
  latitude: number
  longitude: number
  accuracy?: number      // meters
  speed?: number         // m/s
  heading?: number       // degrees
  timestamp: string      // ISO 8601
}
```

### Throttling Strategy

| Layer | Throttle |
|-------|----------|
| **Frontend** | 10 seconds between `sendGpsPosition` calls |
| **Backend (Socket)** | Persist to DB every 15s OR >50m movement |
| **Backend (REST)** | No throttle — every request persists (legacy fallback) |

### Approaching Alert (Once-Only)

**File:** `backend/src/services/deliveryService.ts`

```typescript
const APPROACH_RADIUS_KM = 0.5  // 500 meters

export async function maybeNotifyApproaching(delivery, latitude, longitude) {
  const targetLat = ngo?.latitude ?? delivery.dropLatitude
  const targetLng = ngo?.longitude ?? delivery.dropLongitude

  if (delivery.approachingNotifiedAt == null &&
      haversineKm(latitude, longitude, targetLat, targetLng) <= APPROACH_RADIUS_KM) {
    
    // Atomic guard — only first arrival flips the flag
    const claimed = await prisma.delivery.updateMany({
      where: { id: delivery.id, approachingNotifiedAt: null },
      data: { approachingNotifiedAt: new Date() }
    })

    if (claimed.count === 1) {
      // Notify donor + NGO
      // Emit realtime 'delivery:approaching' to delivery room
    }
  }
}
```

**Shared by both channels:** Socket.IO `delivery:gps` AND REST `POST /deliveries/:id/location` call the same function.

---

## All Functions Reference

### Backend Services

#### `rescuePriority.ts`
| Function | Description |
|----------|-------------|
| `rescuePriority(hoursLeft)` | Returns `{ level, label, emoji }` for given hours until expiry |

#### `geo.ts`
| Function | Description |
|----------|-------------|
| `haversineKm(lat1, lng1, lat2, lng2)` | Great-circle distance in km |

#### `rescueService.ts`
| Function | Description |
|----------|-------------|
| `runRescueCheck()` | Main sweep: finds expiring donations, alerts donors + nearby volunteers |
| `collectActionable(donations, now)` | Filters donations by tier escalation, builds recipient lists |
| `findRescueRecipients(dLat, dLng, ownerId, ownerOptedOut)` | Finds owner + volunteers within radius |
| `notifyActionable(actionable, transitByDonation, now)` | Sends notifications, updates `rescuePriorityLevel` + `rescueNotifiedAt` |

#### `deliveryService.ts`
| Function | Description |
|----------|-------------|
| `maybeNotifyApproaching(delivery, lat, lng)` | Once-only alert when volunteer within 500m of drop |

#### `recommendationService.ts`
| Function | Description |
|----------|-------------|
| `recommendVolunteers(donation)` | Scores AVAILABLE volunteers by distance, vehicle, workload, ETA, rating |
| `vehicleCapacityKg(vehicleType)` | Returns kg capacity for vehicle type |
| `vehicleBaseScore(vehicleType)` | Base score for vehicle suitability |

#### `transitService.ts`
| Function | Description |
|----------|-------------|
| `findNearbyTransitPoints(lat, lng, radiusMeters, limit)` | Queries Overpass API for rescue spots |

#### `freshnessService.ts`
| Function | Description |
|----------|-------------|
| `scoreDonation(input)` | Rule-based freshness score, safe hours, spoilage risk, priority (1-5) |

#### `foodClassifierService.ts`
| Function | Description |
|----------|-------------|
| `classifyFoodImage(imageUrl)` | Calls Python AI service for dish classification (fail-open) |

#### `notificationService.ts`
| Function | Description |
|----------|-------------|
| `notifyUsers(recipientIds, options, client?)` | Creates Notification rows + pushes realtime to `user:{id}` rooms |

#### `realtime.ts`
| Function | Description |
|----------|-------------|
| `setRealtime(io)` / `getRealtime()` | Singleton Socket.IO reference |
| `emitToUser(userId, event, payload)` | Push to personal room |
| `emitToDeliveryRoom(deliveryId, event, payload)` | Push to delivery room |

### Backend Controllers

| Controller | Key Functions |
|------------|---------------|
| `donationController` | `createDonation`, `listDonations`, `getDonation` (with timeline) |
| `assignmentController` | `recommend` (volunteer ranking), `createAssignment` (accept delivery) |
| `volunteerController` | `dashboardStats`, `updateAvailability`, `updateProfile`, `rescueSpots`, `rescueClaim` |
| `deliveryController` | `startDelivery`, `submitLocation`, `listActiveDeliveries`, `completeDelivery` |
| `ngoController` | `createRequest`, `acceptRequest`, `rejectRequest`, `listRequests` |
| `authController` | `register`, `login`, `refresh`, `logout`, `forgotPassword`, `resetPassword` |

### Backend Jobs (Background Workers)

| Job | Interval | Function |
|-----|----------|----------|
| `rescueJob` | `RESCUE_INTERVAL_MS` (5 min) | `runRescueCheck()` — emergency food redistribution sweep |
| `expiryJob` | `EXPIRY_JOB_INTERVAL_MS` (1 hour) | `runExpiryNow()` — mark overdue donations EXPIRED |
| `reminderJob` | `REMINDER_JOB_INTERVAL_MS` (30 min) | Pickup/delivery reminders |
| `analyticsJob` | Daily | Aggregate volunteer/NGO/donor metrics |
| `notificationCleanupJob` | Daily | Delete old read notifications |

### Frontend API Layer

**File:** `frontend/src/api/volunteer.ts`

| Function | Endpoint | Description |
|----------|----------|-------------|
| `fetchVolunteerDashboard()` | GET `/v1/volunteer/dashboard` | KPIs, current assignment, history |
| `updateVolunteerAvailability()` | PATCH `/v1/volunteer/availability` | Toggle AVAILABLE/BUSY/OFFLINE |
| `updateVolunteerProfile()` | PATCH `/v1/volunteer/profile` | Vehicle, location pin |
| `fetchActiveDeliveries()` | GET `/v1/deliveries/tracking` | Active deliveries for any role |
| `submitDeliveryLocation()` | POST `/v1/deliveries/:id/location` | REST GPS fallback |
| `startDelivery()` | POST `/v1/deliveries/:id/start` | Begin pickup |
| `completeDelivery()` | POST `/v1/deliveries/:id/complete` | Mark delivered |
| `acceptDelivery()` | POST `/v1/assignments` | Accept claimed donation |
| `fetchRescueSpots()` | GET `/v1/volunteer/rescue-spots` | Donor + handout spots map |
| `claimRescue()` | POST `/v1/volunteer/rescue-claim` | Accept rescue redistribution |

### Frontend Services

| Service | Key Exports |
|---------|-------------|
| `socket.ts` | `connectSocket()`, `joinDeliveryRoom()`, `leaveDeliveryRoom()`, `sendGpsPosition()` |
| `routing.ts` | `getRoute(pickup, drop)` — OSRM road routing |

### Frontend Hooks

| Hook | Purpose |
|------|---------|
| `useDeliveryTracking(deliveryId, isActive)` | Manages GPS watcher + socket for live tracking |
| `useAuth()` | Current user, login/logout |
| `useToast()` | Toast notifications |

### Frontend Components

| Component | Purpose |
|-----------|---------|
| `DeliveryMap` | Route map with OSRM road geometry, live marker, origin pin |
| `RescueSpotsMap` | Donor pin + handout spots (railway, bus, shelter, worship, community) |
| `RescueSpotsPanel` | Full rescue UI: urgency badge, spot list with addresses, claim button |
| `VolunteerDashboardPage` | Main volunteer view: KPIs, assignment, map, rescue panel, analytics |

---

## Database Models & Relationships

### Key Models (Prisma Schema)

```prisma
model User {
  id              String    @id @default(cuid())
  email           String    @unique
  role            Role      // DONOR | NGO | VOLUNTEER | ADMIN
  fullName        String
  locationAlertsEnabled Boolean @default(true)
  
  donor           Donor?
  ngo             Ngo?
  volunteer       Volunteer?
  notifications   Notification[]
}

model Donation {
  id                String    @id @default(cuid())
  donorId           String
  categoryId        String
  foodName          String
  quantity          Int
  unit              String    // "kg" | "portions" | "packets"
  status            DonationStatus // AVAILABLE | RESERVED | PICKED_UP | DELIVERED | EXPIRED | CANCELLED
  expiryTime        DateTime?
  pickupTime        DateTime?
  pickupAddress     String
  latitude          Float?
  longitude         Float?
  rescuePriorityLevel String?   // NORMAL | INCREASED | URGENT | EMERGENCY
  rescueNotifiedAt  DateTime?
  
  donor             Donor       @relation(fields: [donorId], references: [id])
  category          FoodCategory @relation(fields: [categoryId], references: [id])
  images            DonationImage[]
  requests          NgoRequest[]
  assignments       VolunteerAssignment[]
  predictions       AiPrediction?
}

model Volunteer {
  id                  String    @id @default(cuid())
  userId              String    @unique
  availability        VolunteerAvailability // AVAILABLE | BUSY | OFFLINE
  vehicleType         String?
  vehicleNumber       String?
  currentLatitude     Float?
  currentLongitude    Float?
  rating              Float     @default(5)
  totalDeliveries     Int       @default(0)
  
  user                User      @relation(fields: [userId], references: [id])
  assignments         VolunteerAssignment[]
}

model VolunteerAssignment {
  id            String    @id @default(cuid())
  volunteerId   String
  donationId    String    @unique
  status        AssignmentStatus // PENDING | ACCEPTED | IN_TRANSIT | DELIVERED | CANCELLED
  assignedAt    DateTime  @default(now())
  acceptedAt    DateTime?
  pickupTime    DateTime?
  deliveryTime  DateTime?
  
  volunteer     Volunteer @relation(fields: [volunteerId], references: [id])
  donation      Donation  @relation(fields: [donationId], references: [id])
  delivery      Delivery?
}

model Delivery {
  id                String    @id @default(cuid())
  assignmentId      String    @unique
  pickupLocation    String
  dropLocation      String
  dropLatitude      Float?
  dropLongitude     Float?
  status            DeliveryStatus // VOLUNTEER_ASSIGNED | PICKED_UP | IN_TRANSIT | DELIVERED
  startedAt         DateTime?
  completedAt       DateTime?
  eta               DateTime?
  distance          Float?
  approachingNotifiedAt DateTime?
  
  assignment        VolunteerAssignment @relation(fields: [assignmentId], references: [id])
  locations         DeliveryLocation[]
}

model DeliveryLocation {
  id          String   @id @default(cuid())
  deliveryId  String
  latitude    Float
  longitude   Float
  accuracy    Float?
  speed       Float?
  heading     Float?
  timestamp   DateTime @default(now())
  
  delivery    Delivery @relation(fields: [deliveryId], references: [id])
}

model Notification {
  id          String    @id @default(cuid())
  userId      String
  title       String
  message     String
  type        String    // REQUEST | ASSIGNMENT | PICKUP | DELIVERY | APPROACHING | COMPLETED | RESCUE | VERIFICATION | NEEDED
  isRead      Boolean   @default(false)
  donationId  String?
  createdAt   DateTime  @default(now())
  
  user        User      @relation(fields: [userId], references: [id])
}
```

---

## Background Jobs

### Rescue Job (`rescueJob.ts`)

```typescript
export function startRescueJob(): void {
  if (env.NODE_ENV === 'test' || timer) return
  void sweep()  // Run immediately on boot
  timer = setInterval(() => void sweep(), env.RESCUE_INTERVAL_MS)  // 5 min default
  timer.unref()
}
```

**Sweep logic:** `runRescueCheck()` → `collectActionable()` → `notifyActionable()`

### Expiry Job (`expiryJob.ts`)

```typescript
export function startExpiryJob(): void {
  if (env.NODE_ENV === 'test' || timer) return
  void sweep()
  timer = setInterval(() => void sweep(), env.EXPIRY_JOB_INTERVAL_MS)  // 1 hour default
}
```

**Sweep logic:** Find `AVAILABLE`/`RESERVED` donations with `expiryTime < now` → atomic status flip to `EXPIRED` → notify donor + NGO

---

## API Endpoints Summary

### Authentication
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/v1/auth/register` | Register new user |
| POST | `/api/v1/auth/login` | Login (returns access + refresh tokens) |
| POST | `/api/v1/auth/refresh` | Refresh access token |
| POST | `/api/v1/auth/logout` | Logout |
| POST | `/api/v1/auth/forgot-password` | Request password reset |
| POST | `/api/v1/auth/reset-password` | Reset password with token |

### Donations (Donor)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/v1/donations` | Create donation listing |
| GET | `/api/v1/donations` | List own donations (with filters) |
| GET | `/api/v1/donations/:id` | Get donation with timeline |

### NGO Requests
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/v1/ngo/requests` | Request a donation |
| PATCH | `/api/v1/ngo/requests/:id` | Accept/reject request (donor) |
| GET | `/api/v1/ngo/requests` | List NGO's requests |

### Assignments (Volunteer)
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/assignments/recommend` | Ranked volunteers for a claimed donation |
| POST | `/api/v1/assignments` | Accept delivery (creates assignment + delivery) |

### Deliveries
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/v1/deliveries/:id/start` | Start pickup (→ IN_TRANSIT) |
| POST | `/api/v1/deliveries/:id/location` | Submit GPS (REST fallback) |
| GET | `/api/v1/deliveries/tracking` | Active deliveries for current user |
| POST | `/api/v1/deliveries/:id/complete` | Complete delivery |

### Volunteer
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/volunteer/dashboard` | Dashboard stats + current assignment |
| PATCH | `/api/v1/volunteer/availability` | Update availability |
| PATCH | `/api/v1/volunteer/profile` | Update vehicle + location pin |
| GET | `/api/v1/volunteer/rescue-spots` | Rescue map (donor + handout spots) |
| POST | `/api/v1/volunteer/rescue-claim` | Claim rescue redistribution |

### Admin
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/admin/users` | List all users |
| GET | `/api/v1/admin/donations` | All donations |
| GET | `/api/v1/admin/deliveries` | All deliveries |
| GET | `/api/v1/admin/ngo-verification` | Pending NGO verifications |
| PATCH | `/api/v1/admin/ngo-verification/:id` | Verify/reject NGO |

---

## Key Design Decisions

1. **Escalation-only rescue alerts** — prevents notification fatigue, only alerts when urgency increases
2. **Atomic status transitions** — `updateMany` with status filter prevents race conditions
3. **Dual GPS channels** — Socket.IO (primary, real-time) + REST (fallback) both call same `maybeNotifyApproaching`
4. **Throttled persistence** — GPS broadcasts instantly, DB writes every 15s/50m to control `delivery_locations` growth
5. **Fail-open AI** — Freshness scoring never blocks donation creation; classifier enrichment is advisory
6. **OSM/Overpass for rescue spots** — Free, keyless, global coverage for transit points
7. **OSRM for routing** — Free demo server for development; swap for self-hosted in production
8. **Shared realtime service** — `emitToUser`/`emitToDeliveryRoom` usable from any service/job without passing `io`

---

## Environment Variables (Key)

```bash
# Rescue
RESCUE_WINDOW_HOURS=6
RESCUE_INTERVAL_MS=300000
RESCUE_PRIORITY_INCREASED_HOURS=6
RESCUE_PRIORITY_URGENT_HOURS=3
RESCUE_PRIORITY_EMERGENCY_HOURS=1
VOLUNTEER_RADIUS_KM=5
RESCUE_SPOT_RADIUS_KM=3
RESCUE_AVG_SPEED_KMH=30

# Expiry
EXPIRY_JOB_INTERVAL_MS=3600000
EXPIRY_GRACE_MINUTES=10

# AI
AI_SERVICE_URL=http://localhost:8000  # Python ai-service

# Socket/Realtime
VITE_SOCKET_URL=http://localhost:3001  # Frontend

# Database
DATABASE_URL=postgresql://...

# Auth
JWT_SECRET=...
SUPABASE_URL=...
SUPABASE_SERVICE_KEY=...
```

---

## Testing the End-to-End Workflow

### Manual Test Checklist

1. **Donor Flow**
   - [ ] Register as donor → complete profile
   - [ ] Create donation with images, expiry, coordinates
   - [ ] Verify AI prediction returned (freshnessScore, priority)

2. **NGO Flow**
   - [ ] Register as NGO → get verified (admin)
   - [ ] Request donation → status PENDING
   - [ ] Donor accepts → donation RESERVED, request ACCEPTED
   - [ ] Volunteer notification sent ("Volunteers needed")

3. **Volunteer Flow (Standard)**
   - [ ] Register as volunteer → set vehicle, location, AVAILABLE
   - [ ] Accept delivery → assignment ACCEPTED, delivery VOLUNTEER_ASSIGNED
   - [ ] Start pickup → IN_TRANSIT, live tracking starts
   - [ ] Verify GPS broadcasts to donor/NGO dashboards
   - [ ] Approach drop point → "Volunteer approaching" alert (once)
   - [ ] Complete delivery → DELIVERED, volunteer AVAILABLE

4. **Rescue Flow**
   - [ ] Create donation expiring in <6h, no NGO request
   - [ ] Wait for rescue sweep (or trigger manually)
   - [ ] Volunteer receives rescue notification with Maps links
   - [ ] Open dashboard with `?rescue=<id>` → rescue map loads
   - [ ] Claim rescue → assignment + delivery created (drop = chosen spot)
   - [ ] Complete rescue delivery → works identically to standard

5. **Live Tracking**
   - [ ] Volunteer in transit → blue pulsing marker on map
   - [ ] Donor/NGO dashboards show same live marker
   - [ ] Socket reconnects on network change
   - [ ] Final GPS flush on completion

---

This documentation covers the complete ECOSERVE platform logic. For API testing, see `docs/postman/ECOSERVE.postman_collection.json`.