import cors from 'cors'
import express from 'express'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import multer from 'multer'
import { z } from 'zod'
import {
  configureAuthDatabase,
  createRefreshToken,
  getAuth,
  hashRefreshToken,
  REFRESH_COOKIE_NAME,
  REFRESH_TOKEN_TTL_SECONDS,
  requireAuth,
  requireRole,
  signToken,
} from './auth.js'
import type { AppDatabase } from './db.js'
import { buildReportCsv, computeAdminMetrics, computeAdminReport } from './insights.js'
import { provisionClubFromApproval, type ClubApprovalRow } from './club-provisioning.js'
import { registerAiAssistantRoutes } from './ai-assistant.js'
import { registerClubChatRoutes } from './club-chat.js'
import { registerDirectChatRoutes } from './direct-chat.js'
import {
  backfillExistingGamification,
  ensureGamificationTables,
  recordAppreciationPoints,
  recordCommunityPostPoints,
  recordCommunityPostPopularBonus,
  recordEventCheckinPoints,
  registerGamificationRoutes,
  revokeGamificationPointsByReference,
} from './gamification.js'
import { registerIsoComplianceRoutes } from './iso-compliance.js'
import { registerClubLeaderRoutes } from './club-leader.js'
import { registerSupportChatRoutes } from './support-chat.js'
import { registerClubActivityStatsRoutes } from './club-activity-stats.js'
import { registerTournamentRoutes } from './tournaments.js'
import { registerInternalAuthRoutes } from './internal-auth.js'
import { ensureMhcStandaloneClub, registerMhcRoutes } from './mhc.js'
import { syncMlgEmployeeAvatars } from './mlg-directory.js'
import { MlgApiError } from './mlg-mhc-api.js'
import { registerNavigationRoutes } from './navigation.js'
import {
  notifyAdminsAndHr,
  notifyAllActiveUsers,
  notifyUsers,
} from './notifications-helper.js'
import { registerRealApiRoutes } from './real-api.js'
import {
  buildMicrosoftAuthorizationUrl,
  createSsoExchangeCode,
  createSsoState,
  exchangeMicrosoftCode,
  fetchMicrosoftProfile,
  hashSsoExchangeCode,
  microsoftSsoConfig,
} from './sso.js'

const imageUrlInput = z
  .string()
  .max(500)
  .regex(/^\/(?:uploads|assets)\/[A-Za-z0-9][A-Za-z0-9._/-]*$/, 'Đường dẫn ảnh không hợp lệ.')
const eventInput = z.object({
  title: z.string().trim().min(5).max(160),
  category: z.enum(['SPORTS', 'LEARNING', 'CULTURE', 'CHARITY', 'ENTERTAINMENT']),
  startAt: z.string().datetime({ offset: true }),
  endAt: z.string().datetime({ offset: true }),
  location: z.string().trim().min(2),
  capacity: z.number().int().positive().max(10000),
  description: z.string().trim().min(10).max(5000),
  status: z.enum(['DRAFT', 'PUBLISHED']).default('DRAFT'),
  imageUrl: imageUrlInput.nullable().optional(),
})
const eventUpdateInput = z.object({
  title: z.string().trim().min(5).max(160).optional(),
  category: z.enum(['SPORTS', 'LEARNING', 'CULTURE', 'CHARITY', 'ENTERTAINMENT']).optional(),
  startAt: z.string().datetime({ offset: true }).optional(),
  endAt: z.string().datetime({ offset: true }).optional(),
  location: z.string().trim().min(2).optional(),
  capacity: z.number().int().positive().max(10000).optional(),
  description: z.string().trim().min(10).max(5000).optional(),
  status: z.enum(['DRAFT', 'PUBLISHED']).optional(),
  imageUrl: imageUrlInput.nullable().optional(),
})
const approvalInput = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  note: z.string().trim().max(1000).optional(),
})
const employeeIdInput = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9._-]{2,39}$/)
const onboardingInput = z.object({
  interests: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  timeSlots: z.array(z.string().trim().min(1).max(80)).max(10).default([]),
  communitySuggestions: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  notifications: z
    .object({
      eventReminders: z.boolean().optional(),
      clubUpdates: z.boolean().optional(),
      appreciationFromColleagues: z.boolean().optional(),
      syncTeamsCalendar: z.boolean().optional(),
    })
    .optional(),
})
const checkinInput = z.object({ code: z.string().trim().min(1).max(200) })
const CLUB_ID_ALIASES: Record<string, string> = {
  'club-sach-tra': 'sach-tra',
  'club-cau-long': 'cau-long-chien-binh',
}

type SearchEventRow = {
  id: string
  title: string
  description: string
  location: string
  category: string
  start_at: string
  capacity: number
  registered_count: number
  status: string
}

type SearchClubRow = {
  id: string
  name: string
  description: string
  category: string
  member_count: number
}

type SearchPostRow = {
  id: string
  title: string
  content: string
  author_name: string
  created_at: string
}

type SearchUserRow = {
  id: string
  employee_id: string
  full_name: string
  department: string
  job_title: string
  avatar_url?: string | null
}

type CheckinRow = {
  id: string
  event_id: string
  user_id: string
  status: string
  registered_at: string
  checked_in_at: string | null
  employee_id: string
  full_name: string
  department: string
  event_title: string
  event_start_at: string
  event_end_at: string
  event_location: string
  short_code: string | null
}

/** Mã ngắn in trên vé QR/check-in; duy nhất và ổn định qua các lần hủy/đăng ký lại. */
async function generateRegistrationShortCode(database: AppDatabase) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const shortCode = randomBytes(6).toString('hex').toUpperCase()
    const clash = await database.get('SELECT id FROM registrations WHERE short_code=?', [shortCode])
    if (!clash) return shortCode
  }
  throw new Error('Không tạo được mã vé duy nhất. Vui lòng thử lại.')
}

function normalizeTicketCode(raw: string) {
  const trimmed = raw.trim()
  return trimmed.startsWith('mylan-connect://ticket/')
    ? trimmed.slice('mylan-connect://ticket/'.length)
    : trimmed
}

function parseCookies(request: express.Request) {
  return Object.fromEntries(
    (request.headers.cookie ?? '')
      .split(';')
      .map((item) => item.trim().split('='))
      .filter(([key, value]) => Boolean(key && value))
      .map(([key, value]) => [key, decodeURIComponent(value)]),
  )
}

function isValidImageFile(filePath: string, mimeType: string) {
  const bytes = readFileSync(filePath).subarray(0, 12)
  if (mimeType === 'image/png')
    return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  if (mimeType === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if (mimeType === 'image/webp')
    return bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'
  if (mimeType === 'image/gif') {
    const header = bytes.subarray(0, 6).toString()
    return header === 'GIF87a' || header === 'GIF89a'
  }
  return false
}

function isValidVideoFile(filePath: string, mimeType: string) {
  const bytes = readFileSync(filePath).subarray(0, 12)
  if (mimeType === 'video/mp4' || mimeType === 'video/quicktime')
    return bytes.subarray(4, 8).toString() === 'ftyp'
  if (mimeType === 'video/webm')
    return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3
  return false
}

function isValidCommunityMedia(filePath: string, mimeType: string) {
  if (mimeType.startsWith('image/')) return isValidImageFile(filePath, mimeType)
  if (mimeType.startsWith('video/')) return isValidVideoFile(filePath, mimeType)
  return false
}

function mapAuthUser(user: Record<string, unknown>) {
  return {
    id: user.id,
    employeeId: user.employee_id,
    fullName: user.full_name,
    email: user.email,
    department: user.department,
    jobTitle: user.job_title,
    site: user.site,
    avatarUrl: user.avatar_url ?? undefined,
    coverUrl: user.cover_url ?? undefined,
    roles: JSON.parse(String(user.roles)) as string[],
    completedOnboarding: Boolean(user.completed_onboarding),
  }
}

export function createApp(database: AppDatabase) {
  configureAuthDatabase(database)
  const app = express()
  // Mock login/OTP chỉ dành cho dev/test và phải bật cờ rõ ràng; production luôn dùng SSO thật.
  const mockAuthEnabled =
    process.env.ALLOW_MOCK_LOGIN === 'true' &&
    ['development', 'test'].includes(process.env.NODE_ENV ?? '')
  const rejectMockAuth = (response: express.Response) =>
    response.status(404).json({
      error: 'AUTH_METHOD_DISABLED',
      message: 'Đăng nhập mock đã bị tắt. Vui lòng dùng Microsoft 365 SSO.',
    })
  const rateBuckets = new Map<string, { count: number; resetAt: number }>()
  const authRateLimit = (
    request: express.Request,
    response: express.Response,
    next: express.NextFunction,
  ) => {
    const body = request.body as unknown
    const employeeId =
      typeof body === 'object' &&
      body !== null &&
      'employeeId' in body &&
      typeof body.employeeId === 'string'
        ? body.employeeId.toUpperCase()
        : 'unknown'
    const key = `${request.ip}:${request.path}:${employeeId}`
    const now = Date.now()
    const current = rateBuckets.get(key)
    const bucket =
      !current || current.resetAt <= now ? { count: 0, resetAt: now + 15 * 60_000 } : current
    bucket.count += 1
    rateBuckets.set(key, bucket)
    if (bucket.count > 5) {
      response.setHeader('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1000)))
      return response.status(429).json({ error: 'RATE_LIMITED', message: 'Thử lại sau ít phút.' })
    }
    next()
  }
  const refreshCookieOptions = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/api/auth',
    maxAge: REFRESH_TOKEN_TTL_SECONDS * 1000,
  }
  const ssoStateCookieOptions = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/api/auth',
    maxAge: 10 * 60 * 1000,
  }
  const issueSession = async (user: Record<string, unknown>, response: express.Response) => {
    const roles = JSON.parse(String(user.roles)) as string[]
    const refresh = createRefreshToken()
    const now = new Date()
    await database.run(
      'INSERT INTO refresh_sessions (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)',
      [
        refresh.hash,
        String(user.id),
        new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString(),
        now.toISOString(),
      ],
    )
    response.cookie(REFRESH_COOKIE_NAME, refresh.token, refreshCookieOptions)
    return {
      token: signToken({ id: String(user.id), employeeId: String(user.employee_id), roles }),
      expiresIn: 15 * 60,
      user: mapAuthUser(user),
    }
  }
  const uploadDirectory = path.resolve(process.env.UPLOAD_DIR ?? 'uploads')
  mkdirSync(uploadDirectory, { recursive: true })
  const upload = multer({
    storage: multer.diskStorage({
      destination: uploadDirectory,
      filename: (_request, file, callback) => {
        const extension =
          file.mimetype === 'image/png'
            ? '.png'
            : file.mimetype === 'image/webp'
              ? '.webp'
              : file.mimetype === 'image/gif'
                ? '.gif'
                : '.jpg'
        callback(null, `${randomUUID()}${extension}`)
      },
    }),
    limits: { fileSize: 8 * 1024 * 1024, files: 1 },
    fileFilter: (_request, file, callback) =>
      callback(
        null,
        ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype),
      ),
  })
  const communityUpload = multer({
    storage: multer.diskStorage({
      destination: uploadDirectory,
      filename: (_request, file, callback) => {
        const extensions: Record<string, string> = {
          'image/jpeg': '.jpg',
          'image/png': '.png',
          'image/webp': '.webp',
          'video/mp4': '.mp4',
          'video/webm': '.webm',
          'video/quicktime': '.mov',
        }
        callback(null, `${randomUUID()}${extensions[file.mimetype] ?? '.bin'}`)
      },
    }),
    limits: { fileSize: 25 * 1024 * 1024, files: 1 },
    fileFilter: (_request, file, callback) =>
      callback(
        null,
        [
          'image/jpeg',
          'image/png',
          'image/webp',
          'video/mp4',
          'video/webm',
          'video/quicktime',
        ].includes(file.mimetype),
      ),
  })
  const removeUploadedFile = (value: unknown) => {
    if (typeof value !== 'string' || !value.startsWith('/uploads/')) return
    try {
      unlinkSync(path.join(uploadDirectory, path.basename(value)))
    } catch {
      // File cũ có thể đã bị xóa hoặc không còn tồn tại.
    }
  }
  const auditProfileImage = async (
    userId: string,
    action: string,
    imageKind: 'avatar' | 'cover',
    detail: Record<string, unknown>,
  ) => {
    await database.run(
      'INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,detail,created_at) VALUES (?,?,?,?,?,?,?)',
      [
        `audit-${randomUUID()}`,
        userId,
        action,
        'user',
        userId,
        JSON.stringify({ imageKind, ...detail }),
        new Date().toISOString(),
      ],
    )
  }
  const saveProfileImage = async (
    request: express.Request,
    response: express.Response,
    imageKind: 'avatar' | 'cover',
  ) => {
    const auth = getAuth(request)
    if (!request.file)
      return response.status(400).json({
        error: 'INVALID_IMAGE',
        message: 'Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP tối đa 5 MB.',
      })
    if (!isValidImageFile(request.file.path, request.file.mimetype)) {
      unlinkSync(request.file.path)
      return response
        .status(400)
        .json({ error: 'INVALID_IMAGE', message: 'Nội dung file ảnh không hợp lệ.' })
    }
    const url = `/uploads/${request.file.filename}`
    const column = imageKind === 'avatar' ? 'avatar_url' : 'cover_url'
    const previous = await database.get<Record<string, unknown>>(
      `SELECT ${column} AS url FROM users WHERE id=?`,
      [auth.id],
    )
    if (imageKind === 'avatar') {
      await database.run("UPDATE users SET avatar_url=?,avatar_source='CUSTOM' WHERE id=?", [
        url,
        auth.id,
      ])
    } else {
      await database.run('UPDATE users SET cover_url=? WHERE id=?', [url, auth.id])
    }
    removeUploadedFile(previous?.url)
    await auditProfileImage(auth.id, 'USER_PROFILE_IMAGE_UPDATE', imageKind, { url })
    return response.status(201).json({ data: { url } })
  }
  app.disable('x-powered-by')
  app.use((request, response, next) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('X-Frame-Options', 'DENY')
    response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    if (
      request.secure ||
      String(request.headers['x-forwarded-proto'] ?? '').toLowerCase() === 'https'
    ) {
      response.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    }
    next()
  })
  app.use(cors({ origin: true, credentials: false }))
  app.use(express.json({ limit: '1mb' }))
  app.use('/uploads', express.static(uploadDirectory, { fallthrough: false, maxAge: '7d' }))
  const reportRange = (
    request: express.Request,
    response: express.Response,
  ): { from?: string; to?: string } | null => {
    const parse = (value: unknown): string | undefined | null => {
      if (typeof value !== 'string' || !value.trim()) return undefined
      const date = new Date(value)
      return Number.isNaN(date.getTime()) ? null : date.toISOString()
    }
    const from = parse(request.query.from)
    const to = parse(request.query.to)
    if (from === null || to === null) {
      response.status(400).json({ error: 'INVALID_DATE_RANGE' })
      return null
    }
    return { ...(from ? { from } : {}), ...(to ? { to } : {}) }
  }
  // Danh tính người gửi luôn lấy từ token, không tin tên/phòng ban do client gửi lên.
  const currentUserProfile = async (
    request: express.Request,
    response: express.Response,
  ): Promise<{ id: string; fullName: string; department: string } | null> => {
    const userId = getAuth(request).id
    const user = await database.get<{ full_name: string; department: string }>(
      'SELECT full_name,department FROM users WHERE id=?',
      [userId],
    )
    if (!user) {
      response.status(401).json({ error: 'UNAUTHORIZED' })
      return null
    }
    return { id: userId, fullName: user.full_name, department: user.department }
  }
  const checkinRegistration = async (
    rawCode: string,
    actorId: string,
    response: express.Response,
  ) => {
    const code = normalizeTicketCode(rawCode)
    const registration = await database.get<CheckinRow>(
      `SELECT r.id,r.event_id,r.user_id,r.status,r.registered_at,r.checked_in_at,r.short_code,
              u.employee_id,u.full_name,u.department,
              e.title AS event_title,e.start_at AS event_start_at,e.end_at AS event_end_at,
              e.location AS event_location
         FROM registrations r
         JOIN users u ON u.id=r.user_id
         JOIN events e ON e.id=r.event_id
        WHERE r.id=? OR UPPER(r.short_code)=UPPER(?)
        LIMIT 1`,
      [code, code],
    )
    if (!registration)
      return response.status(404).json({
        error: 'TICKET_NOT_FOUND',
        message: 'Mã vé không hợp lệ hoặc chưa được đăng ký.',
      })
    const details = {
      id: registration.id,
      shortCode: registration.short_code,
      status: registration.status,
      checkedInAt: registration.checked_in_at,
      attendee: {
        name: registration.full_name,
        employeeId: registration.employee_id,
        department: registration.department,
      },
      event: {
        id: registration.event_id,
        title: registration.event_title,
        startAt: registration.event_start_at,
        endAt: registration.event_end_at,
        location: registration.event_location,
      },
    }
    if (registration.status === 'CANCELLED')
      return response.status(409).json({
        error: 'TICKET_CANCELLED',
        message: 'Vé đã bị hủy nên không thể check-in.',
        data: details,
      })
    if (registration.status === 'CHECKED_IN')
      return response.status(409).json({
        error: 'ALREADY_CHECKED_IN',
        message: `Vé đã được check-in lúc ${new Date(
          String(registration.checked_in_at),
        ).toLocaleString('vi-VN')}.`,
        data: details,
      })
    if (registration.status !== 'REGISTERED')
      return response.status(409).json({
        error: 'TICKET_NOT_ACTIVE',
        message: 'Vé chưa được xác nhận nên chưa thể check-in.',
        data: details,
      })
    const checkedInAt = new Date().toISOString()
    const result = await database.run(
      `UPDATE registrations SET status='CHECKED_IN',checked_in_at=?,checked_in_by=?
       WHERE id=? AND status='REGISTERED'`,
      [checkedInAt, actorId, registration.id],
    )
    if (result.changes > 0) {
      await recordEventCheckinPoints(database, {
        userId: registration.user_id,
        eventId: registration.event_id,
        eventTitle: registration.event_title,
        createdAt: checkedInAt,
      }).catch(() => {})
    }
    if (result.changes === 0)
      return response.status(409).json({
        error: 'CHECKIN_CONFLICT',
        message: 'Vé vừa được thay đổi bởi thiết bị khác. Vui lòng quét lại.',
      })
    return response.json({
      data: { ...details, status: 'CHECKED_IN', checkedInAt },
    })
  }
  app.get('/api/health', (_request, response) =>
    response.json({
      status: 'ok',
      service: 'mylan-connect-api',
      timestamp: new Date().toISOString(),
    }),
  )
  app.get('/api/health/ready', async (_request, response) => {
    const state = await database.readiness()
    const ready = state.database === 'ok' && state.schemaVersion >= 19
    return response.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
      database: state.database,
      schemaVersion: state.schemaVersion,
    })
  })
  app.post(
    '/api/admin/uploads/images',
    requireAuth,
    requireRole('HR', 'ADMIN', 'CLUB_LEADER'),
    upload.single('image'),
    (request, response) => {
      if (!request.file)
        return response.status(400).json({
          error: 'INVALID_IMAGE',
          message: 'Chỉ chấp nhận ảnh JPEG, PNG, WebP hoặc GIF tối đa 8 MB.',
        })
      if (!isValidImageFile(request.file.path, request.file.mimetype)) {
        unlinkSync(request.file.path)
        return response
          .status(400)
          .json({ error: 'INVALID_IMAGE', message: 'Nội dung file ảnh không hợp lệ.' })
      }
      return response.status(201).json({
        data: {
          url: `/uploads/${request.file.filename}`,
          filename: request.file.filename,
          size: request.file.size,
          mimeType: request.file.mimetype,
        },
      })
    },
  )
  app.post(
    '/api/chat/uploads/images',
    requireAuth,
    upload.single('image'),
    (request, response) => {
      if (!request.file)
        return response.status(400).json({
          error: 'INVALID_IMAGE',
          message: 'Chỉ chấp nhận ảnh JPEG, PNG, WebP hoặc GIF tối đa 8 MB.',
        })
      if (!isValidImageFile(request.file.path, request.file.mimetype)) {
        unlinkSync(request.file.path)
        return response
          .status(400)
          .json({ error: 'INVALID_IMAGE', message: 'Nội dung file ảnh không hợp lệ.' })
      }
      return response.status(201).json({
        data: {
          url: `/uploads/${request.file.filename}`,
          filename: request.file.filename,
          size: request.file.size,
          mimeType: request.file.mimetype,
        },
      })
    },
  )
  app.post('/api/me/avatar', requireAuth, upload.single('image'), (request, response) =>
    saveProfileImage(request, response, 'avatar'),
  )
  app.post('/api/me/cover', requireAuth, upload.single('image'), (request, response) =>
    saveProfileImage(request, response, 'cover'),
  )
  app.delete('/api/me/avatar', requireAuth, async (request, response) => {
    const auth = getAuth(request)
    const previous = await database.get<Record<string, unknown>>(
      'SELECT avatar_url AS url FROM users WHERE id=?',
      [auth.id],
    )
    await database.run("UPDATE users SET avatar_url=NULL,avatar_source='MLG' WHERE id=?", [auth.id])
    removeUploadedFile(previous?.url)
    await auditProfileImage(auth.id, 'USER_PROFILE_IMAGE_DELETE', 'avatar', {})
    return response.status(204).send()
  })
  app.delete('/api/me/cover', requireAuth, async (request, response) => {
    const auth = getAuth(request)
    const previous = await database.get<Record<string, unknown>>(
      'SELECT cover_url AS url FROM users WHERE id=?',
      [auth.id],
    )
    await database.run('UPDATE users SET cover_url=NULL WHERE id=?', [auth.id])
    removeUploadedFile(previous?.url)
    await auditProfileImage(auth.id, 'USER_PROFILE_IMAGE_DELETE', 'cover', {})
    return response.status(204).send()
  })
  app.post(
    '/api/community/uploads',
    requireAuth,
    communityUpload.single('media'),
    (request, response) => {
      if (!request.file)
        return response.status(400).json({
          error: 'INVALID_MEDIA',
          message: 'Chỉ chấp nhận ảnh JPEG/PNG/WebP hoặc video MP4/WebM/MOV tối đa 25 MB.',
        })
      if (!isValidCommunityMedia(request.file.path, request.file.mimetype)) {
        unlinkSync(request.file.path)
        return response
          .status(400)
          .json({ error: 'INVALID_MEDIA', message: 'Nội dung file ảnh/video không hợp lệ.' })
      }
      return response.status(201).json({
        data: {
          url: `/uploads/${request.file.filename}`,
          mediaType: request.file.mimetype.startsWith('video/') ? 'VIDEO' : 'IMAGE',
          size: request.file.size,
          mimeType: request.file.mimetype,
        },
      })
    },
  )
  app.post('/api/auth/mock-login', authRateLimit, async (request, response) => {
    if (!mockAuthEnabled) return rejectMockAuth(response)
    const parsed = z.object({ employeeId: employeeIdInput }).safeParse(request.body)
    if (!parsed.success)
      return response
        .status(400)
        .json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() })
    const user = await database.get('SELECT * FROM users WHERE employee_id = ?', [
      parsed.data.employeeId,
    ])
    if (!user)
      return response
        .status(401)
        .json({ error: 'INVALID_CREDENTIALS', message: 'Không tìm thấy mã nhân viên.' })
    return response.json(await issueSession(user, response))
  })
  app.post('/api/auth/request-otp', authRateLimit, async (request, response) => {
    if (!mockAuthEnabled) return rejectMockAuth(response)
    const parsed = z.object({ employeeId: employeeIdInput }).safeParse(request.body)
    if (!parsed.success) return response.status(400).json({ error: 'VALIDATION_ERROR' })
    const user = await database.get('SELECT id FROM users WHERE employee_id = ?', [
      parsed.data.employeeId,
    ])
    return user
      ? response.status(204).send()
      : response
          .status(404)
          .json({ error: 'USER_NOT_FOUND', message: 'Không tìm thấy mã nhân viên.' })
  })
  app.post('/api/auth/verify-otp', authRateLimit, async (request, response) => {
    if (!mockAuthEnabled) return rejectMockAuth(response)
    const parsed = z
      .object({ employeeId: employeeIdInput, otp: z.string().regex(/^\d{6}$/) })
      .safeParse(request.body)
    if (!parsed.success) return response.status(400).json({ error: 'VALIDATION_ERROR' })
    if (parsed.data.otp !== '202626')
      return response
        .status(401)
        .json({ error: 'INVALID_OTP', message: 'Mã OTP không đúng hoặc đã hết hạn.' })
    const user = await database.get('SELECT * FROM users WHERE employee_id = ?', [
      parsed.data.employeeId,
    ])
    if (!user)
      return response
        .status(404)
        .json({ error: 'USER_NOT_FOUND', message: 'Không tìm thấy mã nhân viên.' })
    return response.json(await issueSession(user, response))
  })
  registerInternalAuthRoutes(app, database, issueSession)
  app.post('/api/auth/refresh', async (request, response) => {
    const rawToken = parseCookies(request)[REFRESH_COOKIE_NAME]
    if (!rawToken) return response.status(401).json({ error: 'REFRESH_REQUIRED' })
    const tokenHash = hashRefreshToken(rawToken)
    const session = await database.get(
      `SELECT r.token_hash,r.expires_at,r.revoked_at,u.* FROM refresh_sessions r
         JOIN users u ON u.id=r.user_id WHERE r.token_hash=?`,
      [tokenHash],
    )
    if (!session || session.revoked_at || new Date(String(session.expires_at)) <= new Date()) {
      response.clearCookie(REFRESH_COOKIE_NAME, { path: '/api/auth' })
      return response.status(401).json({ error: 'INVALID_REFRESH_TOKEN' })
    }
    await database.run('UPDATE refresh_sessions SET revoked_at=? WHERE token_hash=?', [
      new Date().toISOString(),
      tokenHash,
    ])
    return response.json(await issueSession(session, response))
  })
  app.get('/api/auth/me', requireAuth, async (request, response) => {
    const user = await database.get<Record<string, unknown>>('SELECT * FROM users WHERE id=?', [
      getAuth(request).id,
    ])
    if (!user)
      return response
        .status(401)
        .json({ error: 'INVALID_TOKEN', message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' })
    return response.json({ user: mapAuthUser(user) })
  })
  app.post('/api/auth/logout', async (request, response) => {
    const rawToken = parseCookies(request)[REFRESH_COOKIE_NAME]
    if (rawToken)
      await database.run('UPDATE refresh_sessions SET revoked_at=? WHERE token_hash=?', [
        new Date().toISOString(),
        hashRefreshToken(rawToken),
      ])
    response.clearCookie(REFRESH_COOKIE_NAME, { path: '/api/auth' })
    return response.status(204).send()
  })
  app.post('/api/auth/onboarding', requireAuth, async (request, response) => {
    const parsed = onboardingInput.safeParse(request.body)
    if (!parsed.success)
      return response
        .status(400)
        .json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() })
    const userId = getAuth(request).id
    const joinedClubIds: string[] = []
    await database.transaction(async (transaction) => {
      // Boolean thuần: SQLite adapter tự chuyển thành 1, PostgreSQL nhận đúng kiểu BOOLEAN.
      await transaction.run(
        'UPDATE users SET completed_onboarding=?,onboarding_data=? WHERE id=?',
        [true, JSON.stringify(parsed.data), userId],
      )
      for (const rawId of [...new Set(parsed.data.communitySuggestions)]) {
        const clubId = CLUB_ID_ALIASES[rawId] ?? rawId
        const club = await transaction.get('SELECT id FROM clubs WHERE id=?', [clubId])
        if (!club) continue
        const existing = await transaction.get(
          'SELECT club_id FROM club_memberships WHERE club_id=? AND user_id=?',
          [clubId, userId],
        )
        if (existing) {
          joinedClubIds.push(clubId)
          continue
        }
        await transaction.run(
          'INSERT INTO club_memberships (club_id,user_id,joined_at) VALUES (?,?,?)',
          [clubId, userId, new Date().toISOString()],
        )
        await transaction.run('UPDATE clubs SET member_count=member_count+1 WHERE id=?', [clubId])
        joinedClubIds.push(clubId)
      }
    })
    return response.json({
      data: { completedOnboarding: true, joinedClubIds, onboarding: parsed.data },
    })
  })
  app.get('/api/auth/microsoft/status', (_request, response) =>
    response.json({ data: { configured: microsoftSsoConfig().configured } }),
  )
  app.get('/api/auth/microsoft/start', (_request, response) => {
    const config = microsoftSsoConfig()
    if (!config.configured)
      return response.redirect(`${config.appBaseUrl}/login?sso=not_configured`)
    const state = createSsoState()
    response.cookie('mylan_sso_state', state, ssoStateCookieOptions)
    return response.redirect(buildMicrosoftAuthorizationUrl(config, state))
  })
  app.get('/api/auth/microsoft/callback', async (request, response) => {
    const config = microsoftSsoConfig()
    if (!config.configured)
      return response.redirect(`${config.appBaseUrl}/login?sso=not_configured`)
    const code = typeof request.query.code === 'string' ? request.query.code : ''
    const state = typeof request.query.state === 'string' ? request.query.state : ''
    const expectedState = parseCookies(request).mylan_sso_state
    response.clearCookie('mylan_sso_state', { path: '/api/auth' })
    if (!code || !state || !expectedState || state !== expectedState)
      return response.redirect(`${config.appBaseUrl}/login?sso=invalid_state`)
    try {
      const accessToken = await exchangeMicrosoftCode(config, code)
      const profile = await fetchMicrosoftProfile(accessToken)
      const user = await database.get<Record<string, unknown>>(
        'SELECT * FROM users WHERE LOWER(email)=LOWER(?)',
        [profile.email],
      )
      if (!user) return response.redirect(`${config.appBaseUrl}/login?sso=account_not_linked`)
      await database.run(
        'UPDATE users SET full_name=?,department=?,job_title=?,onboarding_data=COALESCE(onboarding_data,?) WHERE id=?',
        [
          profile.displayName,
          profile.department ?? String(user.department),
          profile.jobTitle ?? String(user.job_title),
          JSON.stringify({ microsoftId: profile.id, email: profile.email }),
          String(user.id),
        ],
      )
      const exchange = createSsoExchangeCode()
      const now = new Date()
      await database.run(
        'DELETE FROM sso_login_codes WHERE expires_at <= ? OR used_at IS NOT NULL',
        [now.toISOString()],
      )
      await database.run(
        'INSERT INTO sso_login_codes (code_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)',
        [
          exchange.hash,
          String(user.id),
          new Date(now.getTime() + 60_000).toISOString(),
          now.toISOString(),
        ],
      )
      return response.redirect(
        `${config.appBaseUrl}/login?sso_code=${encodeURIComponent(exchange.code)}`,
      )
    } catch {
      return response.redirect(`${config.appBaseUrl}/login?sso=failed`)
    }
  })
  app.post('/api/auth/microsoft/exchange', async (request, response) => {
    const parsed = z.object({ code: z.string().trim().min(10).max(200) }).safeParse(request.body)
    if (!parsed.success) return response.status(400).json({ error: 'VALIDATION_ERROR' })
    const record = await database.get<Record<string, unknown>>(
      `SELECT c.user_id,c.expires_at,c.used_at,u.* FROM sso_login_codes c
         JOIN users u ON u.id=c.user_id WHERE c.code_hash=?`,
      [hashSsoExchangeCode(parsed.data.code)],
    )
    if (!record || record.used_at || new Date(String(record.expires_at)) <= new Date())
      return response.status(401).json({ error: 'INVALID_SSO_CODE' })
    await database.run('UPDATE sso_login_codes SET used_at=? WHERE code_hash=?', [
      new Date().toISOString(),
      hashSsoExchangeCode(parsed.data.code),
    ])
    return response.json(await issueSession(record, response))
  })
  app.get('/api/events', requireAuth, async (_request, response) =>
    response.json({
      data: await database.all("SELECT * FROM events WHERE status<>'DRAFT' ORDER BY start_at ASC"),
    }),
  )
  app.get(
    '/api/admin/events',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (_request, response) =>
      response.json({ data: await database.all('SELECT * FROM events ORDER BY start_at ASC') }),
  )
  app.get(
    '/api/admin/events/:id',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (request, response) => {
      const item = await database.get('SELECT * FROM events WHERE id = ?', [
        String(request.params.id),
      ])
      return item
        ? response.json({ data: item })
        : response.status(404).json({ error: 'NOT_FOUND' })
    },
  )
  app.get('/api/events/:id', requireAuth, async (request, response) => {
    const eventId = String(request.params.id)
    const item = await database.get("SELECT * FROM events WHERE id = ? AND status<>'DRAFT'", [
      eventId,
    ])
    return item ? response.json({ data: item }) : response.status(404).json({ error: 'NOT_FOUND' })
  })
  app.post('/api/events', requireAuth, requireRole('HR', 'ADMIN'), async (request, response) => {
    const isDraft = request.body?.status === 'DRAFT'
    let eventData: {
      title: string
      category: 'SPORTS' | 'LEARNING' | 'CULTURE' | 'CHARITY' | 'ENTERTAINMENT'
      startAt: string
      endAt: string
      location: string
      capacity: number
      description: string
      status: 'DRAFT' | 'PUBLISHED'
      imageUrl?: string | null
    }

    if (isDraft) {
      const rawTitle = typeof request.body?.title === 'string' ? request.body.title.trim() : ''
      const draftTitle = rawTitle.length >= 3 ? rawTitle : 'Bản nháp sự kiện mới'
      const now = Date.now()
      const defaultStart = new Date(now + 7 * 86400000).toISOString()
      const defaultEnd = new Date(now + 7 * 86400000 + 7200000).toISOString()
      const startAtVal = request.body?.startAt ? String(request.body.startAt) : defaultStart
      const endAtVal = request.body?.endAt ? String(request.body.endAt) : defaultEnd
      eventData = {
        title: draftTitle,
        category: (['SPORTS', 'LEARNING', 'CULTURE', 'CHARITY', 'ENTERTAINMENT'].includes(
          request.body?.category,
        )
          ? request.body.category
          : 'CULTURE') as 'SPORTS' | 'LEARNING' | 'CULTURE' | 'CHARITY' | 'ENTERTAINMENT',
        startAt: startAtVal,
        endAt: endAtVal,
        location:
          typeof request.body?.location === 'string' && request.body.location.trim()
            ? request.body.location.trim()
            : 'Chưa cập nhật địa điểm',
        capacity:
          typeof request.body?.capacity === 'number' && request.body.capacity > 0
            ? Math.floor(request.body.capacity)
            : 100,
        description:
          typeof request.body?.description === 'string' && request.body.description.trim()
            ? request.body.description.trim()
            : 'Bản nháp đang soạn thảo.',
        status: 'DRAFT',
        imageUrl: typeof request.body?.imageUrl === 'string' ? request.body.imageUrl : null,
      }
    } else {
      const parsed = eventInput.safeParse(request.body)
      if (!parsed.success)
        return response.status(400).json({
          error: 'VALIDATION_ERROR',
          message:
            'Thông tin sự kiện không hợp lệ: tên tối thiểu 5 ký tự, mô tả tối thiểu 10 ký tự, thời gian bắt đầu và kết thúc hợp lệ.',
          issues: parsed.error.flatten(),
        })
      if (new Date(parsed.data.endAt) <= new Date(parsed.data.startAt))
        return response.status(400).json({
          error: 'INVALID_DATE_RANGE',
          message: 'Thời gian kết thúc phải sau thời gian bắt đầu.',
        })
      eventData = parsed.data
    }

    const id = `event-${randomUUID()}`
    const now = new Date().toISOString()
    const d = eventData
    await database.run(
      `INSERT INTO events (id,title,category,start_at,end_at,location,capacity,registered_count,description,status,image_url,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        id,
        d.title,
        d.category,
        d.startAt,
        d.endAt,
        d.location,
        d.capacity,
        0,
        d.description,
        d.status,
        d.imageUrl ?? null,
        getAuth(request).id,
        now,
      ],
    )
    if (d.status === 'PUBLISHED') {
      await notifyAllActiveUsers(database, getAuth(request).id, {
        category: 'EVENT',
        title: `Sự kiện mới: ${d.title}`,
        description: `Địa điểm: ${d.location}. Đăng ký tham gia ngay trên Mỹ Lan Connect!`,
        href: `/events/${id}`,
        actionLabel: 'Xem sự kiện',
      })
    }
    return response
      .status(201)
      .json({ data: await database.get('SELECT * FROM events WHERE id = ?', [id]) })
  })
  app.patch(
    '/api/events/:id',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (request, response) => {
      const parsed = eventUpdateInput.safeParse(request.body)
      if (!parsed.success)
        return response
          .status(400)
          .json({ error: 'VALIDATION_ERROR', issues: parsed.error.flatten() })
      const eventId = String(request.params.id)
      const existing = await database.get<Record<string, unknown>>(
        'SELECT * FROM events WHERE id=?',
        [eventId],
      )
      if (!existing) return response.status(404).json({ error: 'NOT_FOUND' })
      const d = parsed.data
      const nextStart = String(d.startAt ?? existing.start_at)
      const nextEnd = String(d.endAt ?? existing.end_at)
      if (new Date(nextEnd) <= new Date(nextStart))
        return response.status(400).json({
          error: 'INVALID_DATE_RANGE',
          message: 'Thời gian kết thúc phải sau thời gian bắt đầu.',
        })
      const columns: Array<[string, unknown]> = []
      if (d.title !== undefined) columns.push(['title', d.title])
      if (d.category !== undefined) columns.push(['category', d.category])
      if (d.startAt !== undefined) columns.push(['start_at', d.startAt])
      if (d.endAt !== undefined) columns.push(['end_at', d.endAt])
      if (d.location !== undefined) columns.push(['location', d.location])
      if (d.capacity !== undefined) columns.push(['capacity', d.capacity])
      if (d.description !== undefined) columns.push(['description', d.description])
      if (d.status !== undefined) columns.push(['status', d.status])
      if (d.imageUrl !== undefined) columns.push(['image_url', d.imageUrl])
      if (columns.length > 0) {
        await database.run(
          `UPDATE events SET ${columns.map(([column]) => `${column}=?`).join(',')} WHERE id=?`,
          [...columns.map(([, value]) => value), eventId],
        )
      }
      if (existing.status === 'DRAFT' && d.status === 'PUBLISHED') {
        const nextTitle = String(d.title ?? existing.title)
        const nextLocation = String(d.location ?? existing.location)
        await notifyAllActiveUsers(database, getAuth(request).id, {
          category: 'EVENT',
          title: `Sự kiện mới: ${nextTitle}`,
          description: `Địa điểm: ${nextLocation}. Đăng ký tham gia ngay trên Mỹ Lan Connect!`,
          href: `/events/${eventId}`,
          actionLabel: 'Xem sự kiện',
        })
      }
      return response.json({
        data: await database.get('SELECT * FROM events WHERE id=?', [eventId]),
      })
    },
  )
  app.delete(
    '/api/events/:id',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (request, response) => {
      const eventId = String(request.params.id)
      const event = await database.get('SELECT id,title FROM events WHERE id=?', [eventId])
      if (!event) return response.status(404).json({ error: 'NOT_FOUND' })
      await database.transaction(async (transaction) => {
        await transaction.run('DELETE FROM registrations WHERE event_id=?', [eventId])
        await transaction.run('DELETE FROM events WHERE id=?', [eventId])
      })
      return response.status(204).send()
    },
  )
  app.post('/api/events/:id/register', requireAuth, async (request, response) => {
    const eventId = String(request.params.id)
    const userId = getAuth(request).id
    const event = await database.get<{
      capacity: number
      registered_count: number
      start_at: string
      end_at: string
    }>('SELECT * FROM events WHERE id = ? AND status = ?', [eventId, 'PUBLISHED'])
    if (!event) return response.status(404).json({ error: 'NOT_FOUND' })
    const now = Date.now()
    if (now >= new Date(event.end_at).getTime())
      return response.status(409).json({
        error: 'EVENT_ENDED',
        message: 'Sự kiện đã kết thúc nên không thể đăng ký.',
      })
    if (now >= new Date(event.start_at).getTime())
      return response.status(409).json({
        error: 'REGISTRATION_CLOSED',
        message: 'Sự kiện đã bắt đầu nên đã đóng đăng ký.',
      })
    if (event.registered_count >= event.capacity)
      return response.status(409).json({ error: 'EVENT_FULL' })

    const existing = await database.get<{ id: string; status: string; short_code: string | null }>(
      'SELECT id,status,short_code FROM registrations WHERE event_id=? AND user_id=?',
      [eventId, userId],
    )
    if (existing?.status === 'CHECKED_IN')
      return response.status(409).json({
        error: 'ALREADY_CHECKED_IN',
        message: 'Bạn đã check-in sự kiện này nên không thể đăng ký lại.',
      })
    // Chỉ cho tái đăng ký khi lượt cũ đã hủy; mọi trạng thái khác coi như đã đăng ký.
    if (existing && existing.status !== 'CANCELLED')
      return response.status(409).json({ error: 'ALREADY_REGISTERED' })

    const id = existing?.id ?? `registration-${randomUUID()}`
    // Giữ nguyên mã vé cũ khi đăng ký lại để vé/QR đã phát hành vẫn dùng được.
    const shortCode = existing?.short_code ?? (await generateRegistrationShortCode(database))
    await database.transaction(async (transaction) => {
      if (existing) {
        await transaction.run(
          'UPDATE registrations SET status=?,registered_at=?,short_code=?,checked_in_at=NULL,checked_in_by=NULL WHERE id=?',
          ['REGISTERED', new Date().toISOString(), shortCode, id],
        )
      } else {
        await transaction.run(
          'INSERT INTO registrations (id,event_id,user_id,status,registered_at,short_code) VALUES (?,?,?,?,?,?)',
          [id, eventId, userId, 'REGISTERED', new Date().toISOString(), shortCode],
        )
      }
      await transaction.run(
        'UPDATE events SET registered_count = registered_count + 1 WHERE id = ?',
        [eventId],
      )
    })
    return response.status(201).json({ data: { id, shortCode, status: 'REGISTERED' } })
  })
  app.get('/api/registrations/me', requireAuth, async (request, response) => {
    const data = await database.all(
      `SELECT r.*, u.employee_id, u.full_name, u.department
      FROM registrations r JOIN users u ON u.id = r.user_id
      WHERE r.user_id = ? ORDER BY r.registered_at DESC`,
      [getAuth(request).id],
    )
    return response.json({ data })
  })
  app.delete('/api/registrations/:id', requireAuth, async (request, response) => {
    const registrationId = String(request.params.id)
    const record = await database.get<{
      event_id: string
      status: string
      checked_in_at: string | null
      event_start_at: string
    }>(
      `SELECT r.*, e.start_at AS event_start_at
         FROM registrations r JOIN events e ON e.id = r.event_id
        WHERE r.id = ? AND r.user_id = ?`,
      [registrationId, getAuth(request).id],
    )
    if (!record) return response.status(404).json({ error: 'NOT_FOUND' })
    if (record.status === 'CHECKED_IN' || record.checked_in_at)
      return response.status(409).json({
        error: 'ALREADY_CHECKED_IN',
        message: 'Vé đã check-in nên không thể hủy đăng ký.',
      })
    if (record.status === 'CANCELLED')
      return response.status(409).json({ error: 'ALREADY_CANCELLED' })
    if (Date.now() >= new Date(record.event_start_at).getTime())
      return response.status(409).json({
        error: 'EVENT_STARTED',
        message: 'Sự kiện đã bắt đầu hoặc kết thúc nên không thể hủy đăng ký.',
      })
    await database.transaction(async (transaction) => {
      await transaction.run('UPDATE registrations SET status = ? WHERE id = ?', [
        'CANCELLED',
        registrationId,
      ])
      await transaction.run(
        'UPDATE events SET registered_count = MAX(registered_count - 1, 0) WHERE id = ?',
        [record.event_id],
      )
    })
    return response.json({
      data: await database.get(
        `SELECT r.*, u.employee_id, u.full_name, u.department FROM registrations r JOIN users u ON u.id=r.user_id WHERE r.id=?`,
        [registrationId],
      ),
    })
  })
  app.post(
    '/api/registrations/:id/checkin',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (request, response) =>
      checkinRegistration(String(request.params.id), getAuth(request).id, response),
  )
  app.post(
    '/api/admin/checkin',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (request, response) => {
      const parsed = checkinInput.safeParse(request.body)
      if (!parsed.success) return response.status(400).json({ error: 'VALIDATION_ERROR' })
      return checkinRegistration(parsed.data.code, getAuth(request).id, response)
    },
  )
  app.get('/api/search', requireAuth, async (request, response) => {
    const raw = typeof request.query.q === 'string' ? request.query.q : ''
    const query = raw.trim().slice(0, 100)
    if (!query) return response.json({ data: { events: [], clubs: [], posts: [], people: [] } })
    const normalized = query.toLocaleLowerCase('vi')
    const matches = (...values: Array<string | null | undefined>) =>
      values.join(' ').toLocaleLowerCase('vi').includes(normalized)
    const auth = getAuth(request)
    const currentUserId = auth.id
    const isAdminOrHr = auth.roles.includes('ADMIN') || auth.roles.includes('HR') ? 1 : 0
    const [eventRows, clubRows, postRows, userRows] = await Promise.all([
      database.all<SearchEventRow>(
        `SELECT id,title,description,location,category,start_at,capacity,registered_count,status
           FROM events WHERE status<>'DRAFT' ORDER BY start_at ASC`,
      ),
      database.all<SearchClubRow>(
        `SELECT c.id,c.name,c.description,c.category,c.member_count
           FROM clubs c
          WHERE (? = 1 OR COALESCE(c.visibility, 'PUBLIC') = 'PUBLIC' OR c.leader_user_id = ?
                 OR EXISTS (SELECT 1 FROM club_memberships m WHERE m.club_id = c.id AND m.user_id = ?))
          ORDER BY c.member_count DESC`,
        [isAdminOrHr, currentUserId, currentUserId],
      ),
      database.all<SearchPostRow>(
        `SELECT p.id,p.title,p.content,p.author_name,p.created_at
           FROM community_posts p
           LEFT JOIN clubs c ON c.id = p.club_id
          WHERE (p.club_id IS NULL OR ? = 1 OR COALESCE(c.visibility, 'PUBLIC') = 'PUBLIC' OR c.leader_user_id = ?
                 OR EXISTS (SELECT 1 FROM club_memberships m WHERE m.club_id = c.id AND m.user_id = ?))
          ORDER BY p.created_at DESC`,
        [isAdminOrHr, currentUserId, currentUserId],
      ),
      database.all<SearchUserRow>(
        'SELECT id,employee_id,full_name,department,job_title,avatar_url FROM users ORDER BY full_name',
      ),
    ])
    return response.json({
      data: {
        events: eventRows
          .filter((item) => matches(item.title, item.description, item.location))
          .slice(0, 10),
        clubs: clubRows.filter((item) => matches(item.name, item.description)).slice(0, 10),
        posts: postRows
          .filter((item) => matches(item.title, item.content, item.author_name))
          .slice(0, 10),
        people: userRows
          .filter(
            (item) =>
              item.id !== currentUserId &&
              matches(item.full_name, item.department, item.job_title, item.employee_id),
          )
          .slice(0, 10),
      },
    })
  })
  app.get('/api/users/colleagues', requireAuth, async (request, response) => {
    const raw = typeof request.query.q === 'string' ? request.query.q : ''
    const query = raw.trim().slice(0, 100)
    const normalized = query.toLocaleLowerCase('vi')
    const currentUserId = getAuth(request).id
    const users = await database.all<SearchUserRow>(
      'SELECT id,employee_id,full_name,department,job_title,avatar_url FROM users ORDER BY full_name',
    )
    const data = users
      .filter(
        (item) =>
          item.id !== currentUserId &&
          (!normalized ||
            `${item.full_name} ${item.employee_id} ${item.department} ${item.job_title}`
              .toLocaleLowerCase('vi')
              .includes(normalized)),
      )
      .slice(0, 50)
    return response.json({ data })
  })
  app.get('/api/users/profile/:identifier', requireAuth, async (request, response) => {
    const raw = typeof request.params.identifier === 'string' ? request.params.identifier.trim() : ''
    if (!raw) {
      return response.status(400).json({ error: 'BAD_REQUEST', message: 'Mã định danh không hợp lệ.' })
    }
    const user = await database.get<{
      id: string
      employee_id: string
      full_name: string
      email: string
      department: string
      job_title: string
      site: string
      company: string
      avatar_url: string | null
      cover_url: string | null
      roles: string
    }>(
      `SELECT id, employee_id, full_name, email, department, job_title, site, company, avatar_url, cover_url, roles
       FROM users
       WHERE id = ? OR UPPER(employee_id) = UPPER(?)
       LIMIT 1`,
      [raw, raw],
    )
    if (!user) {
      return response.status(404).json({ error: 'NOT_FOUND', message: 'Không tìm thấy hồ sơ nhân viên.' })
    }

    const clubs = await database.all<{
      id: string
      name: string
      category: string
      image_url: string | null
      member_count: number
    }>(
      `SELECT c.id, c.name, c.category, c.image_url, c.member_count
       FROM clubs c
       JOIN club_memberships m ON m.club_id = c.id
       WHERE m.user_id = ?
       ORDER BY c.name ASC`,
      [user.id],
    )

    const regCountRow = await database.get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM registrations WHERE user_id = ? AND status <> 'CANCELLED'`,
      [user.id],
    )

    const appreciations = await database.all<{
      id: string
      from_name: string
      to_employee_id: string
      to_name: string
      message: string
      value: string
      created_at: string
    }>(
      `SELECT id, from_name, to_employee_id, to_name, message, value, created_at
       FROM appreciations
       WHERE UPPER(to_employee_id) = UPPER(?)
       ORDER BY created_at DESC`,
      [user.employee_id],
    )

    const activeEvents = Number(regCountRow?.count ?? 0)
    const joinedClubs = clubs.length
    const appreciationCount = appreciations.length
    const points = activeEvents * 10 + joinedClubs * 5 + appreciationCount * 15

    return response.json({
      data: {
        user: {
          id: user.id,
          employeeId: user.employee_id,
          fullName: user.full_name,
          email: user.email,
          department: user.department,
          jobTitle: user.job_title,
          site: user.site,
          company: user.company || 'Mỹ Lan Group',
          avatarUrl: user.avatar_url ?? undefined,
          coverUrl: user.cover_url ?? undefined,
          roles: JSON.parse(String(user.roles || '[]')),
        },
        clubs: clubs.map((c) => ({
          id: c.id,
          name: c.name,
          category: c.category,
          imageUrl: c.image_url ?? undefined,
          memberCount: c.member_count,
        })),
        appreciations: appreciations.map((a) => ({
          id: a.id,
          fromName: a.from_name,
          toEmployeeId: a.to_employee_id,
          toName: a.to_name,
          message: a.message,
          value: a.value,
          createdAt: a.created_at,
        })),
        stats: {
          activeEvents,
          joinedClubs,
          appreciations: appreciationCount,
          points,
        },
      },
    })
  })
  // Ba dấu `?` đầu tiên của SELECT đều là userId; mọi lời gọi phải truyền đúng [userId, userId, userId, ...].
  const CLUB_QUERY_BASE = `SELECT c.*,
              (SELECT COUNT(*) FROM club_memberships cm WHERE cm.club_id = c.id) AS member_count,
              CASE WHEN m.user_id IS NULL THEN 0 ELSE 1 END AS is_joined,
              CASE
                WHEN c.leader_user_id = ? THEN 'LEADER'
                WHEN m.club_role IS NOT NULL THEN m.club_role
                ELSE NULL
              END AS my_club_role,
              jr.status AS join_request_status,
              jr.id AS join_request_id,
              (SELECT COUNT(*) FROM club_join_requests r WHERE r.club_id = c.id AND r.status = 'PENDING') AS pending_request_count
       FROM clubs c
       LEFT JOIN club_memberships m ON m.club_id = c.id AND m.user_id = ?
       LEFT JOIN club_join_requests jr ON jr.club_id = c.id AND jr.user_id = ? AND jr.status = 'PENDING'`

  interface ClubRow extends Record<string, unknown> {
    id: string
    leader_user_id: string | null
    visibility?: string | null
    is_joined: number
    is_mhc_club?: number | null
    my_club_role?: string | null
  }

  // Đọc cờ is_mhc_club thay vì so sánh id cứng: đổi id CLB Hội MHC không làm hở chốt ràng buộc.
  const isMhcLockedClub = (club: { is_mhc_club?: number | null }) => Boolean(club.is_mhc_club)

  const fetchClubForUser = (clubId: string, userId: string) =>
    database.get<ClubRow>(`${CLUB_QUERY_BASE} WHERE c.id = ?`, [userId, userId, userId, clubId])

  const canSeeClub = (club: ClubRow, userId: string, isAdminOrHr: boolean) =>
    isAdminOrHr ||
    (club.visibility ?? 'PUBLIC') === 'PUBLIC' ||
    club.leader_user_id === userId ||
    Boolean(club.is_joined)

  app.get('/api/clubs', requireAuth, async (request, response) => {
    const auth = getAuth(request)
    const userId = auth.id
    const isAdminOrHr = auth.roles.includes('ADMIN') || auth.roles.includes('HR')
    const data = await database.all<ClubRow>(
      `${CLUB_QUERY_BASE}
       WHERE (? = 1 OR COALESCE(c.visibility, 'PUBLIC') = 'PUBLIC' OR c.leader_user_id = ? OR m.user_id IS NOT NULL)
       ORDER BY member_count DESC, c.name ASC`,
      [userId, userId, userId, isAdminOrHr ? 1 : 0, userId],
    )
    return response.json({ data })
  })

  // Ngưỡng tối thiểu để không suy ra được danh tính người duy nhất trong phòng ban nhỏ.
  const MIN_COLLEAGUE_HINT = 2

  app.get('/api/clubs/suggestions', requireAuth, async (request, response) => {
    const auth = getAuth(request)
    const me = await database.get<{ department: string | null }>(
      'SELECT department FROM users WHERE id=?',
      [auth.id],
    )
    const department = me?.department?.trim()
    if (!department) return response.json({ data: [] })

    // Chỉ đếm ở CLB công khai và loại CLB Hội MHC: số liệu sức khỏe không được suy ra từ gợi ý.
    const rows = await database.all<{ club_id: string; colleague_count: number }>(
      `SELECT m.club_id, COUNT(*) AS colleague_count
       FROM club_memberships m
       JOIN clubs c ON c.id = m.club_id
       JOIN users u ON u.id = m.user_id
       WHERE u.department = ? AND m.user_id <> ?
         AND c.status = 'ACTIVE'
         AND COALESCE(c.visibility, 'PUBLIC') = 'PUBLIC'
         AND COALESCE(c.is_mhc_club, 0) = 0
       GROUP BY m.club_id
       ORDER BY colleague_count DESC, m.club_id ASC`,
      [department, auth.id],
    )
    return response.json({
      data: rows
        .filter((row) => Number(row.colleague_count) >= MIN_COLLEAGUE_HINT)
        .map((row) => ({ clubId: row.club_id, colleagueCount: Number(row.colleague_count) })),
    })
  })

  app.get('/api/clubs/:id', requireAuth, async (request, response) => {
    const auth = getAuth(request)
    const isAdminOrHr = auth.roles.includes('ADMIN') || auth.roles.includes('HR')
    const club = await fetchClubForUser(String(request.params.id), auth.id)
    // 404 thay vì 403 để CLB riêng tư không lộ là tồn tại.
    if (!club || !canSeeClub(club, auth.id, isAdminOrHr))
      return response.status(404).json({ error: 'CLUB_NOT_FOUND' })
    return response.json({ data: club })
  })

  app.get('/api/clubs/invite/:code', requireAuth, async (request, response) => {
    const code = String(request.params.code).trim()
    const auth = getAuth(request)
    if (!code) return response.status(404).json({ error: 'INVITE_NOT_FOUND' })
    const club = await database.get<{
      id: string
      name: string
      category: string
      description: string
      leader_name: string
      leader_user_id: string | null
      image_url: string | null
      logo_url: string | null
      visibility: string | null
      member_count: number
      is_joined: number
    }>(
      `SELECT c.id, c.name, c.category, c.description, c.leader_name, c.leader_user_id,
              c.image_url, c.logo_url, c.visibility,
              (SELECT COUNT(*) FROM club_memberships cm WHERE cm.club_id = c.id) AS member_count,
              CASE WHEN m.user_id IS NOT NULL OR c.leader_user_id = ? THEN 1 ELSE 0 END AS is_joined
       FROM clubs c
       LEFT JOIN club_memberships m ON m.club_id = c.id AND m.user_id = ?
       WHERE c.invite_code = ? AND c.status = 'ACTIVE'`,
      [auth.id, auth.id, code],
    )
    if (!club) {
      return response.status(404).json({
        error: 'INVITE_NOT_FOUND',
        message: 'Link mời không hợp lệ hoặc đã bị thu hồi.',
      })
    }
    return response.json({
      data: {
        id: club.id,
        name: club.name,
        category: club.category,
        description: club.description,
        leaderName: club.leader_name,
        imageUrl: club.image_url || '/assets/brand/club-default.webp',
        logoUrl: club.logo_url ?? null,
        visibility: club.visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC',
        memberCount: Number(club.member_count),
        isJoined: Boolean(club.is_joined),
      },
    })
  })

  app.post('/api/clubs/invite/:code/join', requireAuth, async (request, response) => {
    const code = String(request.params.code).trim()
    const auth = getAuth(request)
    const club = await database.get<{
      id: string
      name: string
      leader_user_id: string | null
    }>("SELECT id, name, leader_user_id FROM clubs WHERE invite_code = ? AND status = 'ACTIVE'", [
      code,
    ])
    if (!club) {
      return response.status(404).json({
        error: 'INVITE_NOT_FOUND',
        message: 'Link mời không hợp lệ hoặc đã bị thu hồi.',
      })
    }
    const existing = await database.get(
      'SELECT club_id FROM club_memberships WHERE club_id=? AND user_id=?',
      [club.id, auth.id],
    )
    if (existing || club.leader_user_id === auth.id) {
      return response.json({ data: { clubId: club.id, clubName: club.name, alreadyMember: true } })
    }
    const now = new Date().toISOString()
    await database.transaction(async (tx) => {
      await tx.run(
        "INSERT INTO club_memberships (club_id, user_id, joined_at, source, club_role) VALUES (?, ?, ?, 'INVITE_LINK', 'MEMBER')",
        [club.id, auth.id, now],
      )
      await tx.run('UPDATE clubs SET member_count = member_count + 1 WHERE id=?', [club.id])
      await tx.run(
        "UPDATE club_join_requests SET status='APPROVED', reviewed_at=? WHERE club_id=? AND user_id=? AND status='PENDING'",
        [now, club.id, auth.id],
      )
      await tx.run(
        'INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,detail,created_at) VALUES (?,?,?,?,?,?,?)',
        [
          `audit-${randomUUID()}`,
          auth.id,
          'CLUB_JOIN_VIA_INVITE',
          'club',
          club.id,
          JSON.stringify({ clubName: club.name }),
          now,
        ],
      )
    })
    const joiner = await database.get<{ full_name: string }>('SELECT full_name FROM users WHERE id=?', [
      auth.id,
    ])
    const approverRows = await database.all<{ user_id: string }>(
      `SELECT leader_user_id AS user_id FROM clubs WHERE id=? AND leader_user_id IS NOT NULL
       UNION
       SELECT user_id FROM club_memberships WHERE club_id=? AND club_role='DEPUTY'`,
      [club.id, club.id],
    )
    await notifyUsers(
      database,
      approverRows.map((r) => r.user_id).filter((uid) => uid !== auth.id),
      {
        category: 'CLUB',
        title: `Thành viên mới tham gia ${club.name}`,
        description: `${joiner?.full_name ?? auth.employeeId} vừa tham gia ${club.name} qua link mời.`,
        href: `/clubs/${club.id}`,
        actionLabel: 'Xem CLB',
      },
    )
    return response.status(201).json({
      data: { clubId: club.id, clubName: club.name, alreadyMember: false },
    })
  })

  app.get('/api/clubs/:id/details', requireAuth, async (request, response) => {
    const clubId = String(request.params.id)
    const auth = getAuth(request)
    const club = await database.get<{
      id: string
      name: string
      leader_user_id: string | null
      leader_name: string
      visibility?: string | null
      is_mhc_club?: number | null
    }>(
      'SELECT id,name,leader_user_id,leader_name,visibility,is_mhc_club FROM clubs WHERE id=?',
      [clubId],
    )
    if (!club) return response.status(404).json({ error: 'CLUB_NOT_FOUND' })

    const membership = await database.get<{ club_role: string; source: string | null }>(
      'SELECT club_role, source FROM club_memberships WHERE club_id=? AND user_id=?',
      [clubId, auth.id],
    )
    const mhcAssignment = await database.get<{ found: number }>(
      `SELECT 1 AS found
       FROM mhc_club_assignments a
       JOIN mhc_members mm ON mm.id = a.member_id AND mm.status = 'ACTIVE'
       WHERE a.club_id = ? AND a.ended_at IS NULL AND mm.user_id = ?
       LIMIT 1`,
      [clubId, auth.id],
    )
    const isMhcClub = isMhcLockedClub(club)
    const isMhcMandatory = isMhcClub || Boolean(mhcAssignment)
    const isAdminOrHr = auth.roles.includes('ADMIN') || auth.roles.includes('HR')
    const isMhcManager = auth.roles.includes('MHC_MANAGER')
    const isLeader = club.leader_user_id === auth.id
    const isDeputy = membership?.club_role === 'DEPUTY'
    const isJoined = Boolean(membership) || isLeader || Boolean(mhcAssignment)
    const canViewInternal = isJoined || isAdminOrHr || (isMhcClub && isMhcManager)
    if ((club.visibility ?? 'PUBLIC') === 'PRIVATE' && !canViewInternal) {
      return response.status(403).json({
        error: 'PRIVATE_CLUB',
        message: 'Đây là CLB hoạt động riêng tư. Chỉ thành viên được mời mới có thể truy cập.',
      })
    }
    const canManage = isLeader || isDeputy || isAdminOrHr || (isMhcClub && isMhcManager)
    const canAppointDeputy = isLeader || isAdminOrHr

    const leaderInfo = club.leader_user_id
      ? await database.get<{ id: string; employee_id: string; full_name: string; department: string }>(
          'SELECT id,employee_id,full_name,department FROM users WHERE id=?',
          [club.leader_user_id],
        )
      : null

    const deputies = await database.all<{
      user_id: string
      employee_id: string
      full_name: string
      department: string
    }>(
      `SELECT u.id AS user_id, u.employee_id, u.full_name, u.department
       FROM club_memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.club_id = ? AND m.club_role = 'DEPUTY'
       ORDER BY u.full_name ASC`,
      [clubId],
    )

    let sessions: Array<{
      id: string
      title: string
      startsAt: string
      endsAt: string
      location: string
      topic: string | null
      coach: string | null
      mhcRequired: boolean
      status: string
      myAttendanceStatus: string | null
    }> = []
    let members: Array<{
      userId: string
      employeeId: string
      name: string
      department: string
      company: string
      clubRole: 'LEADER' | 'DEPUTY' | 'MEMBER'
      source: 'CLUB' | 'MHC'
    }> = []
    let pendingRequests: Array<{
      id: string
      userId: string
      employeeId: string
      name: string
      department: string
      company: string
      note: string | null
      status: string
      createdAt: string
    }> = []

    if (canViewInternal) {
      const sessionRows = await database.all<{
        id: string
        title: string
        starts_at: string
        ends_at: string
        location: string
        topic: string | null
        coach: string | null
        mhc_required: number | boolean
        status: string
        my_status: string | null
      }>(
        `SELECT s.id, s.title, s.starts_at, s.ends_at, s.location, s.topic, s.coach, s.mhc_required, s.status,
                a.status AS my_status
         FROM club_sessions s
         LEFT JOIN session_attendance a ON a.session_id = s.id AND a.user_id = ?
         WHERE s.club_id = ?
         ORDER BY s.starts_at DESC
         LIMIT 20`,
        [auth.id, clubId],
      )
      sessions = sessionRows.map((row) => ({
        id: row.id,
        title: row.title,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        location: row.location,
        topic: row.topic,
        coach: row.coach,
        mhcRequired: row.mhc_required === true || row.mhc_required === 1,
        status: row.status,
        myAttendanceStatus: row.my_status ?? null,
      }))

      const rawMembers = await database.all<{
        id: string
        employee_id: string
        full_name: string
        department: string
        company: string
        club_role: string
        source: string
      }>(
        `SELECT u.id, u.employee_id, u.full_name, u.department, u.company, m.club_role, 'CLUB' AS source
         FROM club_memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.club_id = ?
         UNION
         SELECT u.id, u.employee_id, u.full_name, u.department, u.company, 'MEMBER' AS club_role, 'MHC' AS source
         FROM mhc_club_assignments a
         JOIN mhc_members mm ON mm.id = a.member_id AND mm.status = 'ACTIVE'
         JOIN users u ON u.id = mm.user_id
         WHERE a.club_id = ? AND a.ended_at IS NULL`,
        [clubId, clubId],
      )
      const byUser = new Map<string, (typeof rawMembers)[number]>()
      for (const row of rawMembers) {
        const existing = byUser.get(row.id)
        if (!existing || (existing.source === 'MHC' && row.source === 'CLUB')) byUser.set(row.id, row)
      }
      members = [...byUser.values()]
        .map((row) => ({
          userId: row.id,
          employeeId: row.employee_id,
          name: row.full_name,
          department: row.department,
          company: row.company,
          clubRole:
            club.leader_user_id === row.id
              ? ('LEADER' as const)
              : row.club_role === 'DEPUTY'
                ? ('DEPUTY' as const)
                : ('MEMBER' as const),
          source: row.source === 'MHC' ? ('MHC' as const) : ('CLUB' as const),
        }))
        .sort((a, b) => {
          const order = { LEADER: 0, DEPUTY: 1, MEMBER: 2 }
          return order[a.clubRole] - order[b.clubRole] || a.name.localeCompare(b.name)
        })
    }

    if (canManage) {
      const reqRows = await database.all<{
        id: string
        user_id: string
        employee_id: string
        full_name: string
        department: string
        company: string
        note: string | null
        status: string
        created_at: string
      }>(
        `SELECT r.id, r.user_id, u.employee_id, u.full_name, u.department, u.company, r.note, r.status, r.created_at
         FROM club_join_requests r
         JOIN users u ON u.id = r.user_id
         WHERE r.club_id = ? AND r.status = 'PENDING'
         ORDER BY r.created_at ASC`,
        [clubId],
      )
      pendingRequests = reqRows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        employeeId: r.employee_id,
        name: r.full_name,
        department: r.department,
        company: r.company,
        note: r.note,
        status: r.status,
        createdAt: r.created_at,
      }))
    }

    return response.json({
      data: {
        canViewInternal,
        canManage,
        canAppointDeputy,
        isMhcClub,
        isMhcMandatory,
        committee: {
          leader: leaderInfo
            ? {
                userId: leaderInfo.id,
                employeeId: leaderInfo.employee_id,
                name: leaderInfo.full_name,
                department: leaderInfo.department,
              }
            : { userId: null, employeeId: null, name: club.leader_name, department: null },
          deputies: deputies.map((d) => ({
            userId: d.user_id,
            employeeId: d.employee_id,
            name: d.full_name,
            department: d.department,
          })),
        },
        sessions,
        members,
        pendingRequests,
      },
    })
  })
  app.patch(
    '/api/admin/clubs/:id',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (request, response) => {
      const parsed = z
        .object({
          name: z.string().trim().min(3).max(120).optional(),
          category: z.string().trim().min(2).max(60).optional(),
          description: z.string().trim().min(10).max(1000).optional(),
          imageUrl: imageUrlInput.nullable().optional(),
          logoUrl: imageUrlInput.nullable().optional(),
          visibility: z.enum(['PUBLIC', 'PRIVATE']).optional(),
        })
        .safeParse(request.body)
      if (!parsed.success)
        return response.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'Thông tin câu lạc bộ không hợp lệ.',
        })
      const clubId = String(request.params.id)
      const existing = await database.get('SELECT id FROM clubs WHERE id=?', [clubId])
      if (!existing) return response.status(404).json({ error: 'CLUB_NOT_FOUND' })
      const input = parsed.data
      const actor = getAuth(request)
      const isAdmin = actor.roles.includes('ADMIN')
      if ((input.imageUrl !== undefined || input.logoUrl !== undefined) && !isAdmin) {
        return response.status(403).json({
          error: 'FORBIDDEN',
          message: 'Chỉ Trưởng CLB, Phó CLB hoặc Admin mới có quyền thay đổi ảnh bìa và logo CLB.',
        })
      }
      const columns: Array<[string, unknown]> = []
      if (input.name !== undefined) columns.push(['name', input.name])
      if (input.category !== undefined) columns.push(['category', input.category])
      if (input.description !== undefined) columns.push(['description', input.description])
      if (input.imageUrl !== undefined) columns.push(['image_url', input.imageUrl])
      if (input.logoUrl !== undefined) columns.push(['logo_url', input.logoUrl])
      if (input.visibility !== undefined) columns.push(['visibility', input.visibility])
      if (columns.length > 0)
        await database.run(
          `UPDATE clubs SET ${columns.map(([column]) => `${column}=?`).join(',')} WHERE id=?`,
          [...columns.map(([, value]) => value), clubId],
        )
      return response.json({ data: await database.get('SELECT * FROM clubs WHERE id=?', [clubId]) })
    },
  )
  app.delete(
    '/api/admin/clubs/:id',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (request, response) => {
      const clubId = String(request.params.id)
      const club = await database.get<{ id: string; leader_user_id: string | null }>(
        'SELECT id,leader_user_id FROM clubs WHERE id=?',
        [clubId],
      )
      if (!club) return response.status(404).json({ error: 'CLUB_NOT_FOUND' })
      const dependencies = await database.get<{
        tournaments: number
        sessions: number
        mhc_assignments: number
      }>(
        `SELECT
           (SELECT COUNT(*) FROM tournaments WHERE club_id=?) AS tournaments,
           (SELECT COUNT(*) FROM club_sessions WHERE club_id=?) AS sessions,
           (SELECT COUNT(*) FROM mhc_club_assignments WHERE club_id=?) AS mhc_assignments`,
        [clubId, clubId, clubId],
      )
      if (
        Number(dependencies?.tournaments ?? 0) > 0 ||
        Number(dependencies?.sessions ?? 0) > 0 ||
        Number(dependencies?.mhc_assignments ?? 0) > 0
      )
        return response.status(409).json({
          error: 'CLUB_HAS_DEPENDENCIES',
          message:
            'CLB còn giải đấu, lịch sinh hoạt hoặc dữ liệu Hội MHC. Hãy xử lý các dữ liệu liên quan trước khi xóa.',
        })
      await database.transaction(async (transaction) => {
        await transaction.run('UPDATE approvals SET created_club_id=NULL WHERE created_club_id=?', [
          clubId,
        ])
        await transaction.run(
          'DELETE FROM club_chat_reads WHERE room_id IN (SELECT id FROM club_chat_rooms WHERE club_id=?)',
          [clubId],
        )
        await transaction.run('DELETE FROM club_chat_messages WHERE club_id=?', [clubId])
        await transaction.run('DELETE FROM club_chat_rooms WHERE club_id=?', [clubId])
        await transaction.run('DELETE FROM club_join_requests WHERE club_id=?', [clubId])
        await transaction.run('DELETE FROM club_memberships WHERE club_id=?', [clubId])
        await transaction.run('DELETE FROM clubs WHERE id=?', [clubId])
      })
      if (club.leader_user_id) {
        const stillLeads = await database.get(
          'SELECT 1 AS found FROM clubs WHERE leader_user_id=? LIMIT 1',
          [club.leader_user_id],
        )
        if (!stillLeads) {
          const leader = await database.get<{ roles: string }>(
            'SELECT roles FROM users WHERE id=?',
            [club.leader_user_id],
          )
          if (leader) {
            const roles = JSON.parse(leader.roles) as string[]
            if (roles.includes('CLUB_LEADER'))
              await database.run('UPDATE users SET roles=? WHERE id=?', [
                JSON.stringify(roles.filter((role) => role !== 'CLUB_LEADER')),
                club.leader_user_id,
              ])
          }
        }
      }
      return response.status(204).send()
    },
  )
  app.patch(
    '/api/admin/clubs/:id/leader',
    requireAuth,
    requireRole('ADMIN'),
    async (request, response) => {
      const parsed = z
        .object({ userId: z.string().trim().min(1).nullable() })
        .safeParse(request.body)
      if (!parsed.success) return response.status(400).json({ error: 'VALIDATION_ERROR' })
      const clubId = String(request.params.id)
      const club = await database.get<{
        id: string
        leader_name: string
        leader_user_id: string | null
      }>('SELECT id,leader_name,leader_user_id FROM clubs WHERE id=?', [clubId])
      if (!club) return response.status(404).json({ error: 'CLUB_NOT_FOUND' })
      const actor = getAuth(request)
      let leaderName = 'Chưa phân công'
      if (parsed.data.userId) {
        const user = await database.get<{ id: string; full_name: string; roles: string }>(
          'SELECT id,full_name,roles FROM users WHERE id=?',
          [parsed.data.userId],
        )
        if (!user) return response.status(404).json({ error: 'USER_NOT_FOUND' })
        const roles = JSON.parse(user.roles) as string[]
        if (!roles.includes('CLUB_LEADER'))
          await database.run('UPDATE users SET roles=? WHERE id=?', [
            JSON.stringify([...roles, 'CLUB_LEADER']),
            user.id,
          ])
        leaderName = user.full_name
      }
      await database.run('UPDATE clubs SET leader_user_id=?,leader_name=? WHERE id=?', [
        parsed.data.userId,
        leaderName,
        clubId,
      ])
      // Thu hồi CLUB_LEADER của trưởng cũ khi họ không còn phụ trách CLB nào khác.
      if (club.leader_user_id && club.leader_user_id !== parsed.data.userId) {
        const stillLeads = await database.get(
          'SELECT 1 AS found FROM clubs WHERE leader_user_id=? AND id<>? LIMIT 1',
          [club.leader_user_id, clubId],
        )
        if (!stillLeads) {
          const previousLeader = await database.get<{ roles: string }>(
            'SELECT roles FROM users WHERE id=?',
            [club.leader_user_id],
          )
          if (previousLeader) {
            const previousLeaderRoles = JSON.parse(previousLeader.roles) as string[]
            if (previousLeaderRoles.includes('CLUB_LEADER'))
              await database.run('UPDATE users SET roles=? WHERE id=?', [
                JSON.stringify(previousLeaderRoles.filter((role) => role !== 'CLUB_LEADER')),
                club.leader_user_id,
              ])
          }
        }
      }
      await database.run(
        'INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,detail,created_at) VALUES (?,?,?,?,?,?,?)',
        [
          `audit-${randomUUID()}`,
          actor.id,
          'CLUB_ASSIGN_LEADER',
          'club',
          clubId,
          JSON.stringify({ leaderUserId: parsed.data.userId, leaderName }),
          new Date().toISOString(),
        ],
      )
      return response.json({
        data: { id: clubId, leaderUserId: parsed.data.userId, leaderName },
      })
    },
  )

  app.delete('/api/clubs/:id/membership', requireAuth, async (request, response) => {
    const clubId = String(request.params.id)
    const auth = getAuth(request)
    const userId = auth.id

    const club = await database.get<{
      id: string
      name: string
      leader_user_id: string | null
      visibility?: string | null
      is_mhc_club?: number | null
    }>('SELECT id,name,leader_user_id,visibility,is_mhc_club FROM clubs WHERE id=?', [clubId])
    if (!club) return response.status(404).json({ error: 'CLUB_NOT_FOUND' })

    const existing = await database.get<{ club_id: string; club_role: string }>(
      'SELECT club_id, club_role FROM club_memberships WHERE club_id=? AND user_id=?',
      [clubId, userId],
    )
    if (!existing)
      return response
        .status(409)
        .json({ error: 'NOT_A_MEMBER', message: 'Bạn chưa là thành viên của câu lạc bộ này.' })

    if (isMhcLockedClub(club)) {
      return response.status(400).json({
        error: 'MHC_MANDATORY_CLUB',
        message:
          'CLB Hội MHC là hội sức khỏe bắt buộc. Bạn không thể tự rời — chỉ Quản lý MHC mới có quyền gỡ khỏi hội.',
      })
    }

    if (club.leader_user_id === userId) {
      return response.status(400).json({
        error: 'LEADER_CANNOT_LEAVE',
        message: 'Trưởng CLB không thể tự rời câu lạc bộ. Vui lòng bàn giao vai trò trưởng CLB trước.',
      })
    }

    const activeMhcAssignment = await database.get<{ found: number }>(
      `SELECT 1 AS found
       FROM mhc_club_assignments a
       JOIN mhc_members mm ON mm.id = a.member_id AND mm.status = 'ACTIVE'
       WHERE a.club_id = ? AND a.ended_at IS NULL AND mm.user_id = ?
       LIMIT 1`,
      [clubId, userId],
    )
    if (activeMhcAssignment) {
      return response.status(400).json({
        error: 'MHC_ASSIGNMENT_REQUIRED',
        message:
          'CLB này thuộc diện rèn luyện bắt buộc của Hội MHC. Bạn không thể tự rời — chỉ Quản lý MHC mới có thể điều chỉnh hoặc xóa khỏi hội.',
      })
    }

    await database.transaction(async (transaction) => {
      await transaction.run('DELETE FROM club_memberships WHERE club_id=? AND user_id=?', [
        clubId,
        userId,
      ])
      await transaction.run('UPDATE clubs SET member_count=MAX(member_count-1,0) WHERE id=?', [
        clubId,
      ])
      if (existing.club_role === 'DEPUTY') {
        const stillLeadsOrDeputy = await transaction.get(
          `SELECT 1 AS found FROM clubs WHERE leader_user_id=?
           UNION
           SELECT 1 AS found FROM club_memberships WHERE user_id=? AND club_role='DEPUTY'
           LIMIT 1`,
          [userId, userId],
        )
        if (!stillLeadsOrDeputy) {
          const userRow = await transaction.get<{ roles: string }>(
            'SELECT roles FROM users WHERE id=?',
            [userId],
          )
          if (userRow) {
            const roles = JSON.parse(userRow.roles) as string[]
            if (roles.includes('CLUB_LEADER')) {
              await transaction.run('UPDATE users SET roles=? WHERE id=?', [
                JSON.stringify(roles.filter((role) => role !== 'CLUB_LEADER')),
                userId,
              ])
            }
          }
        }
      }
    })
    return response.json({ data: await fetchClubForUser(clubId, userId) })
  })

  app.post('/api/clubs/:id/join-request', requireAuth, async (request, response) => {
    const clubId = String(request.params.id)
    const auth = getAuth(request)
    const userId = auth.id
    const body = z
      .object({
        note: z.string().trim().max(300).optional(),
      })
      .safeParse(request.body ?? {})
    const note = body.success ? body.data.note?.trim() || null : null

    const club = await database.get<{
      id: string
      name: string
      leader_user_id: string | null
      visibility?: string | null
      is_mhc_club?: number | null
    }>('SELECT id,name,leader_user_id,visibility,is_mhc_club FROM clubs WHERE id=?', [clubId])
    if (!club) return response.status(404).json({ error: 'CLUB_NOT_FOUND' })

    const member = await database.get<{ club_id: string }>(
      'SELECT club_id FROM club_memberships WHERE club_id=? AND user_id=?',
      [clubId, userId],
    )
    if (member)
      return response
        .status(409)
        .json({ error: 'ALREADY_MEMBER', message: 'Bạn đã là thành viên của câu lạc bộ này.' })

    if (isMhcLockedClub(club)) {
      return response.status(400).json({
        error: 'MHC_MANDATORY_CLUB',
        message:
          'CLB Hội MHC chỉ tiếp nhận hội viên sau khám sức khỏe định kỳ do Ban Quản lý MHC xét duyệt.',
      })
    }

    if ((club.visibility ?? 'PUBLIC') === 'PRIVATE') {
      return response.status(403).json({
        error: 'PRIVATE_CLUB',
        message: 'CLB riêng tư chỉ tiếp nhận thành viên do Trưởng/Phó CLB mời trực tiếp.',
      })
    }

    const pendingRequest = await database.get<{ id: string }>(
      "SELECT id FROM club_join_requests WHERE club_id=? AND user_id=? AND status='PENDING'",
      [clubId, userId],
    )
    // Idempotent: gửi lại khi đang chờ duyệt không tạo yêu cầu trùng.
    if (pendingRequest)
      return response.json({ data: await fetchClubForUser(clubId, userId) })

    const requestId = `club-req-${randomUUID()}`
    const now = new Date().toISOString()
    const applicant = await database.get<{ full_name: string; department: string }>(
      'SELECT full_name, department FROM users WHERE id=?',
      [userId],
    )

    await database.transaction(async (transaction) => {
      await transaction.run(
        `INSERT INTO club_join_requests (id, club_id, user_id, note, status, created_at)
         VALUES (?, ?, ?, ?, 'PENDING', ?)`,
        [requestId, clubId, userId, note, now],
      )
      await transaction.run(
        'INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,detail,created_at) VALUES (?,?,?,?,?,?,?)',
        [
          `audit-${randomUUID()}`,
          userId,
          'CLUB_JOIN_REQUEST',
          'club',
          clubId,
          JSON.stringify({ requestId, clubName: club.name, note }),
          now,
        ],
      )
    })

    // Gửi thông báo cho Trưởng CLB và tất cả Phó CLB
    const approverRows = await database.all<{ user_id: string }>(
      `SELECT leader_user_id AS user_id FROM clubs WHERE id=? AND leader_user_id IS NOT NULL
       UNION
       SELECT user_id FROM club_memberships WHERE club_id=? AND club_role='DEPUTY'`,
      [clubId, clubId],
    )
    const applicantName = applicant?.full_name ?? auth.employeeId
    for (const approver of approverRows) {
      if (approver.user_id && approver.user_id !== userId) {
        await database.run(
          `INSERT INTO notifications (id,user_id,category,title,description,href,action_label,is_read,created_at)
           VALUES (?,?,?,?,?,?,?,0,?)`,
          [
            `notif-${randomUUID()}`,
            approver.user_id,
            'CLUB',
            `Yêu cầu gia nhập ${club.name}`,
            `${applicantName}${applicant?.department ? ` (${applicant.department})` : ''} đã gửi yêu cầu tham gia CLB ${club.name}.${note ? ` Lời nhắn: "${note}"` : ''}`,
            `/my-club?club=${clubId}`,
            'Xét duyệt ngay',
            now,
          ],
        )
      }
    }

    return response.json({ data: await fetchClubForUser(clubId, userId) })
  })
  app.delete('/api/clubs/:id/join-request', requireAuth, async (request, response) => {
    const auth = getAuth(request)
    const userId = String(auth.id)
    const clubId = String(request.params.id)
    const club = await fetchClubForUser(clubId, userId)
    if (!club) return response.status(404).json({ error: 'CLUB_NOT_FOUND' })
    const pending = await database.get<{ id: string }>(
      `SELECT id FROM club_join_requests WHERE club_id = ? AND user_id = ? AND status = 'PENDING'`,
      [clubId, userId],
    )
    if (!pending)
      return response
        .status(404)
        .json({ error: 'NO_PENDING_REQUEST', message: 'Bạn không có yêu cầu tham gia nào đang chờ duyệt.' })
    const now = new Date().toISOString()
    await database.transaction(async (transaction) => {
      await transaction.run(
        `UPDATE club_join_requests SET status = 'CANCELLED', reviewed_at = ? WHERE id = ?`,
        [now, pending.id],
      )
      await transaction.run(
        `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, detail, created_at)
         VALUES (?, ?, 'CLUB_JOIN_REQUEST_CANCEL', 'club', ?, ?, ?)`,
        [
          `audit-${randomUUID()}`,
          userId,
          clubId,
          JSON.stringify({ requestId: pending.id }),
          now,
        ],
      )
    })
    return response.json({ data: await fetchClubForUser(clubId, userId) })
  })
  app.post('/api/clubs/proposals', requireAuth, async (request, response) => {
    const parsed = z
      .object({
        name: z.string().min(3),
        purpose: z.string().min(10),
        activities: z.string().min(10),
        expectedMembers: z.number().int().min(5),
        category: z.string().trim().min(2).max(60).optional(),
      })
      .safeParse(request.body)
    if (!parsed.success)
      return response.status(400).json({
        error: 'VALIDATION_ERROR',
        message:
          'Thông tin đề xuất không hợp lệ: tên tối thiểu 3 ký tự, mục tiêu/hoạt động tối thiểu 10 ký tự, tối thiểu 5 thành viên.',
      })
    const actor = await currentUserProfile(request, response)
    if (!actor) return
    const id = `approval-${randomUUID()}`
    const payload = {
      name: parsed.data.name.trim(),
      purpose: parsed.data.purpose.trim(),
      activities: parsed.data.activities.trim(),
      expectedMembers: parsed.data.expectedMembers,
      category: parsed.data.category ?? 'LIFESTYLE',
      proposerUserId: actor.id,
    }
    await database.run(
      'INSERT INTO approvals (id,type,title,requester,detail,payload,status,created_at) VALUES (?,?,?,?,?,?,?,?)',
      [
        id,
        'CLUB',
        payload.name,
        actor.fullName,
        `${payload.expectedMembers} thành viên · ${payload.purpose} · ${payload.activities}`,
        JSON.stringify(payload),
        'PENDING',
        new Date().toISOString(),
      ],
    )
    await notifyAdminsAndHr(database, actor.id, {
      category: 'SYSTEM',
      title: `Phiếu đề xuất CLB mới cần duyệt: ${payload.name}`,
      description: `${actor.fullName} đề xuất thành lập CLB "${payload.name}" (${payload.expectedMembers} thành viên dự kiến).`,
      href: '/admin/approvals',
      actionLabel: 'Xem & phê duyệt',
    })
    return response.status(201).json({ data: { id } })
  })

  app.get('/api/community/posts', requireAuth, async (request, response) => {
    const auth = getAuth(request)
    const isAdminOrHr = auth.roles.includes('ADMIN') || auth.roles.includes('HR') ? 1 : 0
    const data = await database.all(
      `SELECT p.*, MAX(u.avatar_url) AS author_avatar_url,
    COUNT(DISTINCT l.user_id) AS like_count, COUNT(DISTINCT c.id) AS comment_count,
    MAX(CASE WHEN l.user_id=? THEN 1 ELSE 0 END) AS liked_by_current_user,
    MAX(CASE WHEN l.user_id=? THEN COALESCE(l.reaction, 'LOVE') ELSE NULL END) AS my_reaction
    FROM community_posts p
    LEFT JOIN users u ON u.id=p.author_user_id
    LEFT JOIN clubs cl ON cl.id=p.club_id
    LEFT JOIN community_likes l ON l.post_id=p.id LEFT JOIN community_comments c ON c.post_id=p.id
    WHERE (p.club_id IS NULL OR ? = 1 OR COALESCE(cl.visibility, 'PUBLIC') = 'PUBLIC' OR cl.leader_user_id = ?
           OR EXISTS (SELECT 1 FROM club_memberships cm WHERE cm.club_id = cl.id AND cm.user_id = ?))
    GROUP BY p.id ORDER BY p.created_at DESC`,
      [auth.id, auth.id, isAdminOrHr, auth.id, auth.id],
    )
    return response.json({
      data: await Promise.all(
        data.map(async (post) => {
          const reactionRows = await database.all<{ reaction: string; cnt: number }>(
            "SELECT COALESCE(reaction, 'LOVE') AS reaction, COUNT(*) AS cnt FROM community_likes WHERE post_id=? GROUP BY COALESCE(reaction, 'LOVE')",
            [String(post.id)],
          )
          const reactions: Record<string, number> = {}
          for (const row of reactionRows) {
            reactions[row.reaction] = Number(row.cnt)
          }
          return {
            ...post,
            reactions,
            comments: await database.all(
              'SELECT * FROM community_comments WHERE post_id=? ORDER BY created_at ASC',
              [String(post.id)],
            ),
          }
        }),
      ),
    })
  })
  app.post('/api/community/posts', requireAuth, async (request, response) => {
    const parsed = z
      .object({
        title: z.string().trim().max(160).optional(),
        content: z.string().min(1).max(5000),
        kind: z.string().trim().min(2).max(50).optional(),
        clubId: z.string().trim().max(120).nullable().optional(),
        mediaUrl: z
          .string()
          .max(500)
          .regex(/^\/uploads\/[A-Za-z0-9._-]+$/, 'Đường dẫn media không hợp lệ.')
          .optional(),
      })
      .safeParse(request.body)
    if (!parsed.success) return response.status(400).json({ error: 'VALIDATION_ERROR' })
    const actor = await currentUserProfile(request, response)
    if (!actor) return
    const auth = getAuth(request)

    let resolvedClubId: string | null = null
    let resolvedClubName: string | null = null
    let isPrivateClub = false
    if (parsed.data.clubId) {
      const club = await database.get<{
        id: string
        name: string
        visibility: string | null
        leader_user_id: string | null
      }>("SELECT id, name, visibility, leader_user_id FROM clubs WHERE id=? AND status='ACTIVE'", [
        parsed.data.clubId,
      ])
      if (club) {
        const isAdminOrHr = auth.roles.includes('ADMIN') || auth.roles.includes('HR')
        const isMember =
          isAdminOrHr ||
          club.leader_user_id === auth.id ||
          Boolean(
            await database.get(
              'SELECT 1 AS found FROM club_memberships WHERE club_id=? AND user_id=?',
              [club.id, auth.id],
            ),
          )
        if ((club.visibility ?? 'PUBLIC') === 'PRIVATE' && !isMember) {
          return response.status(403).json({
            error: 'PRIVATE_CLUB',
            message: 'Bạn không phải thành viên của CLB riêng tư này.',
          })
        }
        resolvedClubId = club.id
        resolvedClubName = club.name
        isPrivateClub = (club.visibility ?? 'PUBLIC') === 'PRIVATE'
      }
    }

    const resolvedKind = parsed.data.kind ?? (resolvedClubId ? 'CLUB' : 'STORY')
    const explicitTitle = parsed.data.title?.trim() ?? ''
    const firstLineHeading = parsed.data.content.trim().match(/^#{1,3}\s+(.+)/)
    const resolvedTitle =
      explicitTitle ||
      firstLineHeading?.[1]?.trim().slice(0, 160) ||
      (resolvedClubName ? `Chia sẻ từ ${resolvedClubName}` : 'Chia sẻ từ đồng nghiệp')

    const id = `post-${randomUUID()}`
    await database.run(
      `INSERT INTO community_posts
       (id,kind,author_name,author_department,author_user_id,title,content,image_url,club_id,club_name,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        id,
        resolvedKind,
        actor.fullName,
        actor.department,
        actor.id,
        resolvedTitle,
        parsed.data.content,
        parsed.data.mediaUrl ?? null,
        resolvedClubId,
        resolvedClubName,
        new Date().toISOString(),
      ],
    )
    const plainSnippet = parsed.data.content.replace(/[#*`]/g, '').replace(/\s+/g, ' ').trim()
    const snippet = plainSnippet.length > 120 ? `${plainSnippet.slice(0, 120).trim()}…` : plainSnippet
    const notifPayload = {
      category: 'COMMUNITY' as const,
      title: resolvedClubName
        ? `${actor.fullName} đăng bài mới trong ${resolvedClubName}`
        : `${actor.fullName} vừa đăng tin mới trên Cộng đồng`,
      description: snippet,
      href: resolvedClubId ? `/clubs/${resolvedClubId}` : '/community',
      actionLabel: 'Xem bài viết',
    }
    if (isPrivateClub && resolvedClubId) {
      const members = await database.all<{ user_id: string }>(
        'SELECT user_id FROM club_memberships WHERE club_id=?',
        [resolvedClubId],
      )
      await notifyUsers(
        database,
        members.map((m) => m.user_id).filter((uid) => uid !== actor.id),
        notifPayload,
      )
    } else {
      await notifyAllActiveUsers(database, actor.id, notifPayload)
    }
    await recordCommunityPostPoints(database, {
      userId: actor.id,
      postId: id,
      title: resolvedTitle,
      clubId: resolvedClubId,
      clubName: resolvedClubName,
    }).catch(() => {})
    return response.status(201).json({ data: { id } })
  })
  app.patch('/api/community/posts/:id', requireAuth, async (request, response) => {
    const parsed = z
      .object({
        title: z.string().trim().max(160).optional(),
        content: z.string().min(1).max(5000),
        kind: z.string().trim().min(2).max(50).optional(),
        clubId: z.string().trim().max(120).nullable().optional(),
        mediaUrl: z
          .string()
          .max(500)
          .regex(/^\/uploads\/[A-Za-z0-9._-]+$/, 'Đường dẫn media không hợp lệ.')
          .nullable()
          .optional(),
      })
      .safeParse(request.body)
    if (!parsed.success) return response.status(400).json({ error: 'VALIDATION_ERROR' })
    const postId = String(request.params.id)
    const auth = getAuth(request)
    const post = await database.get<{ id: string; author_user_id: string | null }>(
      'SELECT id,author_user_id FROM community_posts WHERE id=?',
      [postId],
    )
    if (!post) return response.status(404).json({ error: 'POST_NOT_FOUND' })
    if (post.author_user_id !== auth.id)
      return response.status(403).json({
        error: 'FORBIDDEN',
        message: 'Chỉ tác giả được sửa bài viết.',
      })

    const updates: Array<[string, unknown]> = [['content', parsed.data.content]]
    if (parsed.data.title !== undefined) {
      updates.push(['title', parsed.data.title.trim() || 'Chia sẻ từ đồng nghiệp'])
    }
    if (parsed.data.kind !== undefined) {
      updates.push(['kind', parsed.data.kind])
    }
    if (parsed.data.clubId !== undefined) {
      if (parsed.data.clubId) {
        const club = await database.get<{ id: string; name: string }>(
          "SELECT id, name FROM clubs WHERE id=? AND status='ACTIVE'",
          [parsed.data.clubId],
        )
        updates.push(['club_id', club?.id ?? null])
        updates.push(['club_name', club?.name ?? null])
      } else {
        updates.push(['club_id', null])
        updates.push(['club_name', null])
      }
    }
    if (parsed.data.mediaUrl !== undefined) {
      updates.push(['image_url', parsed.data.mediaUrl])
    }
    await database.run(
      `UPDATE community_posts SET ${updates.map(([col]) => `${col}=?`).join(',')} WHERE id=?`,
      [...updates.map(([, val]) => val), postId],
    )
    return response.json({ data: { id: postId } })
  })
  app.post('/api/community/posts/:id/like', requireAuth, async (request, response) => {
    const postId = String(request.params.id),
      userId = getAuth(request).id
    const body = z
      .object({
        reaction: z.enum(['LIKE', 'LOVE', 'HAHA', 'WOW', 'CLAP', 'FIRE']).optional(),
      })
      .safeParse(request.body ?? {})
    const requestedReaction = body.success ? body.data.reaction : undefined
    const existing = await database.get<{ reaction: string | null }>(
      'SELECT reaction FROM community_likes WHERE post_id=? AND user_id=?',
      [postId, userId],
    )
    let nextReaction: string | null = null
    if (existing) {
      const currentReaction = existing.reaction ?? 'LOVE'
      if (!requestedReaction || requestedReaction === currentReaction) {
        await database.run('DELETE FROM community_likes WHERE post_id=? AND user_id=?', [
          postId,
          userId,
        ])
        nextReaction = null
      } else {
        await database.run(
          'UPDATE community_likes SET reaction=? WHERE post_id=? AND user_id=?',
          [requestedReaction, postId, userId],
        )
        nextReaction = requestedReaction
      }
    } else {
      nextReaction = requestedReaction ?? 'LOVE'
      await database.run(
        'INSERT INTO community_likes (post_id,user_id,reaction) VALUES (?,?,?)',
        [postId, userId, nextReaction],
      )
    }
    if (nextReaction) {
      await recordCommunityPostPopularBonus(database, postId).catch(() => {})
    }
    return response.json({ data: { liked: Boolean(nextReaction), reaction: nextReaction } })
  })
  app.post('/api/community/posts/:id/comments', requireAuth, async (request, response) => {
    const parsed = z.object({ content: z.string().min(1).max(1000) }).safeParse(request.body)
    if (!parsed.success) return response.status(400).json({ error: 'VALIDATION_ERROR' })
    const actor = await currentUserProfile(request, response)
    if (!actor) return
    const id = `comment-${randomUUID()}`
    await database.run(
      'INSERT INTO community_comments (id,post_id,author_name,content,created_at) VALUES (?,?,?,?,?)',
      [
        id,
        String(request.params.id),
        actor.fullName,
        parsed.data.content,
        new Date().toISOString(),
      ],
    )
    return response.status(201).json({ data: { id } })
  })
  app.delete('/api/community/posts/:id', requireAuth, async (request, response) => {
    const postId = String(request.params.id)
    const auth = getAuth(request)
    const post = await database.get<{ id: string; author_user_id: string | null }>(
      'SELECT id,author_user_id FROM community_posts WHERE id=?',
      [postId],
    )
    if (!post) return response.status(404).json({ error: 'POST_NOT_FOUND' })
    const canDelete =
      post.author_user_id === auth.id ||
      auth.roles.some((role) => role === 'ADMIN' || role === 'HR')
    if (!canDelete)
      return response.status(403).json({
        error: 'FORBIDDEN',
        message: 'Chỉ tác giả hoặc ADMIN/HR được xóa bài viết.',
      })
    await database.transaction(async (transaction) => {
      await transaction.run('DELETE FROM community_comments WHERE post_id=?', [postId])
      await transaction.run('DELETE FROM community_likes WHERE post_id=?', [postId])
      await transaction.run('DELETE FROM community_posts WHERE id=?', [postId])
    })
    await revokeGamificationPointsByReference(database, postId, 'Bài viết đã bị xóa').catch(() => {})
    return response.status(204).send()
  })

  app.get('/api/notifications', requireAuth, async (request, response) =>
    response.json({
      data: await database.all(
        'SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100',
        [getAuth(request).id],
      ),
    }),
  )
  app.patch('/api/notifications/:id/read', requireAuth, async (request, response) => {
    await database.run('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?', [
      String(request.params.id),
      getAuth(request).id,
    ])
    return response.status(204).send()
  })
  app.patch('/api/notifications/read-all', requireAuth, async (request, response) => {
    await database.run('UPDATE notifications SET is_read=1 WHERE user_id=?', [getAuth(request).id])
    return response.status(204).send()
  })
  app.get('/api/appreciations/:employeeId', requireAuth, async (request, response) => {
    const targetEmployeeId = String(request.params.employeeId).trim().toUpperCase()
    return response.json({
      data: await database.all(
        'SELECT * FROM appreciations WHERE UPPER(to_employee_id)=? ORDER BY created_at DESC',
        [targetEmployeeId],
      ),
    })
  })
  app.post('/api/appreciations', requireAuth, async (request, response) => {
    const parsed = z
      .object({
        toEmployeeId: z.string().min(2),
        message: z.string().min(3),
        value: z.string().min(2),
      })
      .safeParse(request.body)
    if (!parsed.success) return response.status(400).json({ error: 'VALIDATION_ERROR' })
    const actor = await currentUserProfile(request, response)
    if (!actor) return
    const recipient = await database.get<{ id: string; employee_id: string; full_name: string }>(
      'SELECT id,employee_id,full_name FROM users WHERE employee_id=?',
      [parsed.data.toEmployeeId.trim().toUpperCase()],
    )
    if (!recipient) return response.status(404).json({ error: 'RECIPIENT_NOT_FOUND' })
    const id = `thanks-${randomUUID()}`,
      createdAt = new Date().toISOString()
    await database.run(
      'INSERT INTO appreciations (id,from_name,to_employee_id,to_name,message,value,created_at) VALUES (?,?,?,?,?,?,?)',
      [
        id,
        actor.fullName,
        recipient.employee_id,
        recipient.full_name,
        parsed.data.message,
        parsed.data.value,
        createdAt,
      ],
    )
    if (recipient.id !== actor.id) {
      await recordAppreciationPoints(database, {
        appreciationId: id,
        senderUserId: actor.id,
        senderName: actor.fullName,
        recipientUserId: recipient.id,
        recipientName: recipient.full_name,
        createdAt,
      }).catch(() => {})
      await notifyUsers(database, [recipient.id], {
        category: 'APPRECIATION',
        title: `${actor.fullName} vừa gửi lời cảm ơn đến bạn`,
        description:
          parsed.data.message.length > 120
            ? `${parsed.data.message.slice(0, 120).trim()}…`
            : parsed.data.message,
        href: '/profile',
        actionLabel: 'Xem lời cảm ơn',
      })
    }
    return response.status(201).json({
      data: {
        id,
        fromName: actor.fullName,
        toEmployeeId: recipient.employee_id,
        toName: recipient.full_name,
        message: parsed.data.message,
        value: parsed.data.value,
        createdAt,
      },
    })
  })
  app.get(
    '/api/admin/approvals',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (_request, response) =>
      response.json({
        data: await database.all('SELECT * FROM approvals ORDER BY created_at DESC'),
      }),
  )
  app.patch(
    '/api/admin/approvals/:id',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (request, response) => {
      const approvalId = String(request.params.id)
      const parsed = approvalInput.safeParse(request.body)
      if (!parsed.success) return response.status(400).json({ error: 'VALIDATION_ERROR' })
      const approval = await database.get<ClubApprovalRow>('SELECT * FROM approvals WHERE id=?', [
        approvalId,
      ])
      if (!approval) return response.status(404).json({ error: 'APPROVAL_NOT_FOUND' })
      const updated = await database.transaction(async (transaction) => {
        const result = await transaction.run(
          'UPDATE approvals SET status=?, reviewed_by=?, reviewed_at=?, review_note=? WHERE id=? AND status=?',
          [
            parsed.data.status,
            getAuth(request).id,
            new Date().toISOString(),
            parsed.data.note ?? null,
            approvalId,
            'PENDING',
          ],
        )
        if (result.changes === 0) return false
        if (parsed.data.status === 'APPROVED' && approval.type === 'CLUB')
          await provisionClubFromApproval(transaction, {
            ...approval,
            status: 'APPROVED',
          })
        await transaction.run(
          'INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,detail,created_at) VALUES (?,?,?,?,?,?,?)',
          [
            `audit-${randomUUID()}`,
            getAuth(request).id,
            'REVIEW_APPROVAL',
            'approval',
            approvalId,
            `${parsed.data.status === 'APPROVED' ? 'Duyệt' : 'Từ chối'} yêu cầu "${approval.title}" (${approval.requester})`,
            new Date().toISOString(),
          ],
        )
        return true
      })
      if (!updated) return response.status(409).json({ error: 'NOT_PENDING' })
      try {
        const parsedPayload = approval.payload
          ? (JSON.parse(approval.payload) as { proposerUserId?: string })
          : null
        const proposerUserId = parsedPayload?.proposerUserId
        if (proposerUserId) {
          const isApproved = parsed.data.status === 'APPROVED'
          const noteSuffix = parsed.data.note ? ` Ghi chú: "${parsed.data.note}"` : ''
          await notifyUsers(database, [proposerUserId], {
            category: 'SYSTEM',
            title: isApproved
              ? `Đề xuất "${approval.title}" đã được duyệt`
              : `Đề xuất "${approval.title}" chưa được duyệt`,
            description: isApproved
              ? `Ban quản trị đã phê duyệt yêu cầu của bạn.${noteSuffix}`
              : `Ban quản trị chưa phê duyệt yêu cầu lần này.${noteSuffix}`,
            href: isApproved && approval.type === 'CLUB' ? '/clubs' : '/notifications',
            actionLabel: isApproved && approval.type === 'CLUB' ? 'Xem danh sách CLB' : 'Xem chi tiết',
          })
        }
      } catch {
        // Bỏ qua lỗi parse payload khi gửi thông báo
      }
      return response.json({
        data: await database.get('SELECT * FROM approvals WHERE id=?', [approvalId]),
      })
    },
  )
  app.get(
    '/api/admin/metrics',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (_request, response) => response.json({ data: await computeAdminMetrics(database) }),
  )
  app.get(
    '/api/admin/reports/export',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (request, response) => {
      const range = reportRange(request, response)
      if (!range) return
      const report = await computeAdminReport(database, range)
      response.setHeader('Content-Type', 'text/csv; charset=utf-8')
      response.setHeader('Content-Disposition', 'attachment; filename="my-lan-connect-report.csv"')
      return response.send(buildReportCsv(report))
    },
  )
  app.get(
    '/api/admin/reports',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (request, response) => {
      const range = reportRange(request, response)
      if (!range) return
      return response.json({ data: await computeAdminReport(database, range) })
    },
  )
  app.get(
    '/api/admin/settings',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (_request, response) =>
      response.json({ data: await database.get('SELECT * FROM admin_settings WHERE id=1') }),
  )
  app.put(
    '/api/admin/settings',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (request, response) => {
      const parsed = z
        .object({
          emailNotifications: z.boolean(),
          approvalDigest: z.boolean(),
          automaticCheckin: z.boolean(),
          requireTwoApprovers: z.boolean(),
          portalName: z.string().trim().min(1).max(100).optional(),
          supportEmail: z.string().trim().email().optional(),
          helpdeskPhone: z.string().trim().min(1).max(30).optional(),
          timezone: z.string().trim().min(1).max(50).optional(),
        })
        .safeParse(request.body)
      if (!parsed.success) return response.status(400).json({ error: 'VALIDATION_ERROR' })
      const s = parsed.data
      await database.run(
        `UPDATE admin_settings SET
           email_notifications = ?,
           approval_digest = ?,
           automatic_checkin = ?,
           require_two_approvers = ?,
           portal_name = COALESCE(?, portal_name),
           support_email = COALESCE(?, support_email),
           helpdesk_phone = COALESCE(?, helpdesk_phone),
           timezone = COALESCE(?, timezone)
         WHERE id=1`,
        [
          s.emailNotifications ? 1 : 0,
          s.approvalDigest ? 1 : 0,
          s.automaticCheckin ? 1 : 0,
          s.requireTwoApprovers ? 1 : 0,
          s.portalName ?? null,
          s.supportEmail ?? null,
          s.helpdeskPhone ?? null,
          s.timezone ?? null,
        ],
      )
      await database.run(
        `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          `audit-${randomUUID()}`,
          getAuth(request).id,
          'UPDATE_SETTINGS',
          'settings',
          '1',
          'Cập nhật thông tin tổ chức và cấu hình hệ thống',
          new Date().toISOString(),
        ],
      )
      return response.json({ data: await database.get('SELECT * FROM admin_settings WHERE id=1') })
    },
  )
  app.get(
    '/api/admin/audit-logs',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (_request, response) => {
      const logs = await database.all(`
        SELECT a.id, a.actor_id, a.action, a.entity_type, a.entity_id, a.detail, a.created_at,
               u.full_name as actor_name, u.employee_id as actor_employee_id,
               target.full_name as target_name, target.employee_id as target_employee_id
          FROM audit_logs a
          LEFT JOIN users u ON u.id = a.actor_id
          LEFT JOIN users target ON target.id = a.entity_id
         ORDER BY a.created_at DESC
         LIMIT 100
      `)
      return response.json({ data: logs })
    },
  )
  app.post(
    '/api/admin/audit-logs/record',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (request, response) => {
      const parsed = z
        .object({
          action: z.string().min(1).max(100),
          entityType: z.string().default('system'),
          entityId: z.string().default('1'),
          detail: z.string().min(1).max(1000),
        })
        .safeParse(request.body)
      if (!parsed.success) return response.status(400).json({ error: 'VALIDATION_ERROR' })
      const actor = getAuth(request)
      const id = `audit-${randomUUID()}`
      await database.run(
        'INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
          id,
          actor.id,
          parsed.data.action,
          parsed.data.entityType,
          parsed.data.entityId,
          parsed.data.detail,
          new Date().toISOString(),
        ],
      )
      return response.json({ data: { id, success: true } })
    },
  )
  app.get('/api/admin/users', requireAuth, requireRole('HR', 'ADMIN'), async (_request, response) =>
    response.json({
      data: await database.all(
        'SELECT id,employee_id,full_name,email,department,company,job_title,site,roles,completed_onboarding FROM users ORDER BY full_name',
      ),
    }),
  )
  app.post(
    '/api/admin/members/sync-avatars',
    requireAuth,
    requireRole('HR', 'ADMIN'),
    async (request, response) => {
      try {
        const result = await syncMlgEmployeeAvatars(database, getAuth(request).id, uploadDirectory)
        return response.json({ data: result })
      } catch (err) {
        if (err instanceof MlgApiError) {
          return response.status(err.status).json({ error: err.code, message: err.message })
        }
        return response.status(502).json({
          error: 'AVATAR_SYNC_FAILED',
          message:
            err instanceof Error
              ? err.message
              : 'Không thể đồng bộ ảnh đại diện từ MLG API lúc này.',
        })
      }
    },
  )
  app.patch(
    '/api/admin/users/:id/roles',
    requireAuth,
    requireRole('ADMIN'),
    async (request, response) => {
      const parsed = z
        .object({
          roles: z.array(z.enum(['EMPLOYEE', 'CLUB_LEADER', 'HR', 'ADMIN', 'MHC_MANAGER'])).min(1),
        })
        .safeParse(request.body)
      if (!parsed.success) return response.status(400).json({ error: 'VALIDATION_ERROR' })
      const actor = getAuth(request)
      const userId = String(request.params.id)
      const target = await database.get<{ id: string; roles: string }>(
        'SELECT id,roles FROM users WHERE id=?',
        [userId],
      )
      if (!target) return response.status(404).json({ error: 'USER_NOT_FOUND' })
      const previousRoles = JSON.parse(target.roles) as string[]
      const roles: string[] = [...new Set(parsed.data.roles)]
      const rolesChanged =
        previousRoles.length !== roles.length || previousRoles.some((role) => !roles.includes(role))
      const sensitiveRoleChanged =
        previousRoles.includes('MHC_MANAGER') !== roles.includes('MHC_MANAGER')
      if (target.id === actor.id && sensitiveRoleChanged)
        return response.status(409).json({
          error: 'CANNOT_CHANGE_OWN_SENSITIVE_ROLE',
          message:
            'Bạn không thể tự thay đổi quyền MHC_MANAGER của chính mình. Cần một ADMIN khác thực hiện.',
        })
      const revokesAdmin = previousRoles.includes('ADMIN') && !roles.includes('ADMIN')
      if (revokesAdmin) {
        if (target.id === actor.id)
          return response.status(409).json({
            error: 'CANNOT_REVOKE_OWN_ADMIN',
            message: 'Bạn không thể tự thu hồi quyền ADMIN của chính mình.',
          })
        const admins = (await database.all<{ roles: string }>('SELECT roles FROM users')).filter(
          (user) => (JSON.parse(user.roles) as string[]).includes('ADMIN'),
        )
        if (admins.length <= 1)
          return response.status(409).json({
            error: 'LAST_ADMIN',
            message: 'Không thể thu hồi ADMIN cuối cùng của hệ thống.',
          })
      }
      const privilegedRoles = ['ADMIN', 'HR', 'MHC_MANAGER', 'CLUB_LEADER']
      const lostPrivilegedRole = previousRoles.some(
        (role) => privilegedRoles.includes(role) && !roles.includes(role),
      )
      await database.transaction(async (transaction) => {
        if (rolesChanged) {
          // PATCH là nguồn quyết định cuối cùng: đặt override để env không cộng lại
          // các role đã bị ADMIN thu hồi ở lần đăng nhập kế tiếp.
          await transaction.run(
            'UPDATE users SET roles=?,roles_override=?,env_roles=NULL WHERE id=?',
            [JSON.stringify(roles), true, userId],
          )
        }
        let revokedRefreshSessions = 0
        if (lostPrivilegedRole) {
          const revoked = await transaction.run(
            'UPDATE refresh_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL',
            [new Date().toISOString(), userId],
          )
          revokedRefreshSessions = revoked.changes
        }
        await transaction.run(
          'INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,detail,created_at) VALUES (?,?,?,?,?,?,?)',
          [
            `audit-${randomUUID()}`,
            actor.id,
            'USER_ROLES_UPDATE',
            'user',
            userId,
            JSON.stringify({
              before: previousRoles,
              after: roles,
              sensitiveRoleChanged,
              ...(lostPrivilegedRole ? { revokedRefreshSessions } : {}),
            }),
            new Date().toISOString(),
          ],
        )
      })
      return response.json({ data: { id: userId, roles } })
    },
  )
  app.get('/', (_request, response) => {
    const appBaseUrl = (process.env.APP_BASE_URL ?? 'http://localhost:5180').replace(/\/+$/, '')
    return response.json({
      service: 'mylan-connect-api',
      status: 'ok',
      health: '/api/health',
      ready: '/api/health/ready',
      console: `${appBaseUrl}/admin/api`,
      realApiTest: `${appBaseUrl}/real-api`,
      ...(process.env.NODE_ENV !== 'production' ? { devConsole: `${appBaseUrl}/dev/api` } : {}),
    })
  })
  registerMhcRoutes(app, database)
  void ensureMhcStandaloneClub(database).catch(() => {})
  registerNavigationRoutes(app, database)
  registerClubLeaderRoutes(app, database)
  registerClubChatRoutes(app, database)
  registerDirectChatRoutes(app, database)
  registerSupportChatRoutes(app, database)
  registerIsoComplianceRoutes(app, database)
  void ensureGamificationTables(database)
    .then(() => backfillExistingGamification(database))
    .catch(() => {})
  registerGamificationRoutes(app, database, { requireAuth, requireRole, getAuth })
  registerAiAssistantRoutes(app, database)
  registerClubActivityStatsRoutes(app, database)
  registerTournamentRoutes(app, database)
  // Proxy thử MLG API thật chỉ dành cho công cụ ADMIN ngoài production.
  if (process.env.NODE_ENV !== 'production') registerRealApiRoutes(app)
  app.use((_request, response) => response.status(404).json({ error: 'ROUTE_NOT_FOUND' }))
  app.use(
    (
      error: unknown,
      _request: express.Request,
      response: express.Response,
      _next: express.NextFunction,
    ) => {
      if (error instanceof multer.MulterError) {
        const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400
        return response
          .status(status)
          .json({ error: error.code, message: 'File upload không hợp lệ.' })
      }
      const message = error instanceof Error ? error.message : 'Lỗi máy chủ'
      response.status(500).json({ error: 'INTERNAL_ERROR', message })
    },
  )
  return app
}
