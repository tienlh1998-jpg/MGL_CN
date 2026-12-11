import { randomUUID } from 'node:crypto'
import type { Express, NextFunction, Request, Response } from 'express'
import { z } from 'zod'

import { getAuth, requireAuth, requireRole } from './auth.js'
import type { AppDatabase } from './data-store.js'
import { canViewMhcSensitive, maskMhcReason } from './mhc-privacy.js'
import {
  fetchMlgMhcMembers,
  mlgApiSyncEnabled,
  MlgApiError,
  syncMhcAbsence,
  syncMhcMember,
  syncMhcTrainingLog,
} from './mlg-mhc-api.js'

export const MHC_CLUB_ID = 'club-mhc'
const MHC_MANAGER = 'MHC_MANAGER'

/**
 * Đảm bảo CLB Hội MHC độc lập (`club-mhc`) luôn tồn tại trong danh sách CLB
 * và đồng bộ 100% danh sách hội viên MHC ACTIVE vào `club_memberships` của `club-mhc`.
 */
export async function syncMhcStandaloneClubMembers(database: AppDatabase): Promise<void> {
  const clubExists = await database.get<{ id: string }>('SELECT id FROM clubs WHERE id=?', [
    MHC_CLUB_ID,
  ])
  if (!clubExists) return

  const activeMembers = await database.all<{ user_id: string; joined_at: string }>(
    "SELECT user_id, joined_at FROM mhc_members WHERE status='ACTIVE'",
  )
  const activeSet = new Set(activeMembers.map((m) => m.user_id))

  const existingMemberships = await database.all<{ user_id: string; source: string | null }>(
    'SELECT user_id, source FROM club_memberships WHERE club_id=?',
    [MHC_CLUB_ID],
  )
  const existingSet = new Set(existingMemberships.map((m) => m.user_id))

  for (const m of activeMembers) {
    if (!existingSet.has(m.user_id)) {
      await database.run(
        `INSERT OR IGNORE INTO club_memberships (club_id, user_id, joined_at, source, club_role)
         VALUES (?, ?, ?, 'MHC', 'MEMBER')`,
        [MHC_CLUB_ID, m.user_id, m.joined_at || new Date().toISOString()],
      )
    }
  }

  for (const row of existingMemberships) {
    if (row.source === 'MHC' && !activeSet.has(row.user_id)) {
      await database.run(
        "DELETE FROM club_memberships WHERE club_id=? AND user_id=? AND source='MHC'",
        [MHC_CLUB_ID, row.user_id],
      )
    }
  }

  const countRow = await database.get<{ cnt: number }>(
    'SELECT COUNT(*) AS cnt FROM club_memberships WHERE club_id=?',
    [MHC_CLUB_ID],
  )
  await database.run('UPDATE clubs SET member_count=? WHERE id=?', [
    countRow?.cnt ?? 0,
    MHC_CLUB_ID,
  ])
}

export async function ensureMhcStandaloneClub(database: AppDatabase): Promise<void> {
  const existing = await database.get<{ id: string }>('SELECT id FROM clubs WHERE id=?', [
    MHC_CLUB_ID,
  ])
  if (!existing) {
    await database.run(
      `INSERT INTO clubs
         (id, name, category, description, leader_name, member_count, status, mhc_eligible, leader_user_id, visibility)
       VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', 1, NULL, 'PUBLIC')`,
      [
        MHC_CLUB_ID,
        'CLB Hội MHC — Sức khỏe Mỹ Lan',
        'SPORT',
        'Câu lạc bộ chăm sóc sức khỏe dành riêng cho hội viên Hội MHC sau khám sức khỏe định kỳ hằng năm. Tổ chức họp định kỳ, chia sẻ động viên vận động và điểm danh tự tập luyện mỗi ngày. Thành viên vào/ra do Ban Quản lý MHC xét duyệt.',
        'Ban Quản lý Hội MHC',
        0,
      ],
    )
  }
  await database.run('UPDATE clubs SET is_mhc_club=1 WHERE id=?', [MHC_CLUB_ID])
  await syncMhcStandaloneClubMembers(database)
}
const ADMIN_ROLES = ['HR', 'ADMIN', MHC_MANAGER] as const
const ATTENDANCE_STATUSES = ['PRESENT', 'ABSENT', 'EXCUSED'] as const
const MEMBER_STATUSES = ['ACTIVE', 'LEFT', 'SUSPENDED'] as const
const RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH'] as const
const SESSION_STATUSES = ['SCHEDULED', 'COMPLETED', 'CANCELLED'] as const

type MemberStatus = (typeof MEMBER_STATUSES)[number]
type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number]

type UserRow = {
  id: string
  employee_id: string
  full_name: string
  email: string
  department: string
  company: string
  job_title: string
  site: string
  roles: string
  avatar_url: string | null
  avatar_source: string
}

type MemberRow = {
  id: string
  user_id: string
  status: MemberStatus
  joined_at: string
  left_at: string | null
  reason_in: string | null
  reason_out: string | null
  sport: string | null
  notes: string | null
  screening_year: number | null
  created_by: string | null
  updated_at: string
  employee_id: string
  full_name: string
  email: string
  department: string
  company: string
  job_title: string
  site: string
  roles: string
}

type AssignmentRow = {
  id: string
  member_id: string
  club_id: string
  started_at: string
  ended_at: string | null
  assigned_by: string | null
  reason: string | null
  club_name: string
  category: string
  mhc_eligible: number | boolean
}

type ScreeningRow = {
  id: string
  user_id: string
  year: number
  risk_level: string | null
  eligible: number | boolean
  reason: string | null
  screened_at: string
  created_by: string | null
  created_at: string
}

type ClubRow = {
  id: string
  name: string
  category: string
  description: string
  leader_name: string
  member_count: number
  status: string
  mhc_eligible: number | boolean
}

type SessionRow = {
  id: string
  club_id: string
  club_name: string
  category: string
  title: string
  starts_at: string
  ends_at: string
  location: string
  topic: string | null
  coach: string | null
  mhc_required: number | boolean
  status: string
  attendance_status?: string | null
  attendance_reason?: string | null
}

type AttendanceRow = {
  id: string
  session_id: string
  user_id: string
  status: AttendanceStatus
  reason: string | null
  recorded_by: string | null
  recorded_at: string
  source: string
  session_title?: string
  session_starts_at?: string
  session_ends_at?: string
  club_id?: string
  club_name?: string
  employee_id?: string
  full_name?: string
  department?: string
  company?: string
  recorded_by_name?: string | null
}

type MeetingRow = {
  id: string
  title: string
  starts_at: string
  ends_at: string
  location: string
  notes: string | null
  status: string
  created_by: string | null
  created_at: string
  attendance_status?: string | null
  attendance_reason?: string | null
}

type MeetingAttendanceRow = {
  id: string
  meeting_id: string
  user_id: string
  status: AttendanceStatus
  reason: string | null
  recorded_by: string | null
  recorded_at: string
  employee_id?: string
  full_name?: string
  department?: string
  company?: string
  meeting_title?: string
  meeting_starts_at?: string
  meeting_ends_at?: string
  recorded_by_name?: string | null
}

type TrainingLogRow = {
  id: string
  user_id: string
  training_date: string
  duration_minutes: number
  activity: string
  location: string | null
  notes: string | null
  source: string
  created_at: string
  employee_id?: string
  full_name?: string
  department?: string
  company?: string
}

type CountRow = { user_id: string; status: string; count: number }

class MhcError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code = 'MHC_ERROR',
  ) {
    super(message)
    this.name = 'MhcError'
  }
}

function nowIso() {
  return new Date().toISOString()
}

function truthy(value: unknown) {
  return value === true || value === 1 || value === '1'
}

function canViewSensitive(request: Request) {
  return canViewMhcSensitive(getAuth(request).roles)
}

function route(handler: (request: Request, response: Response) => Promise<unknown>) {
  return async (request: Request, response: Response, next: NextFunction) => {
    try {
      await handler(request, response)
    } catch (error) {
      if (error instanceof MhcError) {
        response.status(error.status).json({ error: error.code, message: error.message })
        return
      }
      next(error)
    }
  }
}

function parseDate(value: unknown): number | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  const timestamp = new Date(value).getTime()
  return Number.isNaN(timestamp) ? undefined : timestamp
}

function inRange(timestamp: string, from?: number, to?: number) {
  const value = new Date(timestamp).getTime()
  if (Number.isNaN(value)) return false
  if (from !== undefined && value < from) return false
  if (to !== undefined && value > to) return false
  return true
}

async function notify(
  database: AppDatabase,
  userId: string,
  title: string,
  description: string,
  href: string,
  actionLabel: string,
) {
  await database.run(
    `INSERT INTO notifications
     (id,user_id,category,title,description,href,action_label,is_read,created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      `notification-mhc-${randomUUID()}`,
      userId,
      'MHC',
      title,
      description,
      href,
      actionLabel,
      false,
      nowIso(),
    ],
  )
}

const SENSITIVE_AUDIT_ACTIONS = new Set(['MHC_REPORT_ABSENCE', 'MHC_MEETING_ABSENCE'])

/**
 * Ẩn lý do sức khỏe trong audit khi người xem không có MHC_MANAGER.
 * Không sửa dữ liệu gốc đã ghi; chỉ che ở lớp đọc và fail closed nếu JSON hỏng.
 */
function maskAuditDetail(action: string, detail: string | null, sensitive: boolean) {
  if (sensitive || !detail || !SENSITIVE_AUDIT_ACTIONS.has(action)) return detail
  try {
    const parsed = JSON.parse(detail) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const record = parsed as Record<string, unknown>
    return JSON.stringify({
      ...record,
      reason: maskMhcReason(
        typeof record.reason === 'string' ? record.reason : null,
        false,
        'Đã ẩn lý do',
      ),
      reasonMasked: true,
    })
  } catch {
    return null
  }
}

async function audit(
  database: AppDatabase,
  actorId: string,
  action: string,
  entityType: string,
  entityId: string | null,
  detail: Record<string, unknown>,
) {
  await database.run(
    'INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,detail,created_at) VALUES (?,?,?,?,?,?,?)',
    [
      `audit-${randomUUID()}`,
      actorId,
      action,
      entityType,
      entityId,
      JSON.stringify(detail),
      nowIso(),
    ],
  )
}

function mapAssignment(row: AssignmentRow | undefined | null) {
  if (!row) return null
  return {
    id: row.id,
    clubId: row.club_id,
    clubName: row.club_name,
    category: row.category,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    reason: row.reason,
  }
}

function mapScreening(row: ScreeningRow | undefined, sensitive: boolean) {
  if (!row) return null
  return {
    id: row.id,
    year: row.year,
    riskLevel: sensitive ? row.risk_level : null,
    eligible: truthy(row.eligible),
    reason: sensitive ? row.reason : null,
    screenedAt: row.screened_at,
  }
}

function mapSession(row: SessionRow) {
  return {
    id: row.id,
    clubId: row.club_id,
    clubName: row.club_name,
    category: row.category,
    title: row.title,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    location: row.location,
    topic: row.topic,
    coach: row.coach,
    mhcRequired: truthy(row.mhc_required),
    status: row.status,
    attendanceStatus: row.attendance_status ?? null,
    attendanceReason: row.attendance_reason ?? null,
  }
}

function mapMeeting(row: MeetingRow) {
  return {
    id: row.id,
    title: row.title,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    location: row.location,
    notes: row.notes,
    status: row.status,
    attendanceStatus: row.attendance_status ?? null,
    attendanceReason: row.attendance_reason ?? null,
  }
}

function mapTrainingLog(row: TrainingLogRow) {
  return {
    id: row.id,
    userId: row.user_id,
    employeeId: row.employee_id ?? '',
    fullName: row.full_name ?? '',
    department: row.department ?? '',
    company: row.company ?? '',
    trainingDate: row.training_date.slice(0, 10),
    durationMinutes: row.duration_minutes,
    activity: row.activity,
    location: row.location,
    notes: row.notes,
    source: row.source,
    createdAt: row.created_at,
  }
}

function countsFor(counts: CountRow[], userId?: string) {
  const result = { present: 0, absent: 0, excused: 0 }
  for (const row of counts) {
    if (userId && row.user_id !== userId) continue
    const value = Number(row.count)
    if (row.status === 'PRESENT') result.present += value
    if (row.status === 'ABSENT') result.absent += value
    if (row.status === 'EXCUSED') result.excused += value
  }
  const total = result.present + result.absent + result.excused
  return {
    ...result,
    total,
    rate: total ? Math.round((result.present / total) * 1000) / 10 : 0,
  }
}

function mapMember(
  row: MemberRow,
  assignment: AssignmentRow | undefined,
  screening: ScreeningRow | undefined,
  counts: CountRow[],
  sensitive: boolean,
) {
  return {
    id: row.id,
    userId: row.user_id,
    employeeId: row.employee_id,
    name: row.full_name,
    email: row.email,
    department: row.department,
    company: row.company,
    jobTitle: row.job_title,
    site: row.site,
    status: row.status,
    joinedAt: row.joined_at,
    leftAt: row.left_at,
    sport: row.sport,
    notes: row.notes,
    reasonIn: sensitive ? row.reason_in : null,
    reasonOut: sensitive ? row.reason_out : null,
    sensitiveMasked: !sensitive && Boolean(row.reason_in),
    screening: mapScreening(screening, sensitive),
    assignment: mapAssignment(assignment),
    attendance: countsFor(counts, row.user_id),
  }
}

async function latestScreenings(database: AppDatabase) {
  const rows = await database.all<ScreeningRow>(
    'SELECT * FROM mhc_screening_records ORDER BY year DESC, created_at DESC',
  )
  const map = new Map<string, ScreeningRow>()
  for (const row of rows) if (!map.has(row.user_id)) map.set(row.user_id, row)
  return map
}

async function activeAssignments(database: AppDatabase) {
  const rows = await database.all<AssignmentRow>(
    `SELECT a.*, c.name AS club_name, c.category, c.mhc_eligible
       FROM mhc_club_assignments a
       JOIN clubs c ON c.id=a.club_id
      WHERE a.ended_at IS NULL`,
  )
  const map = new Map<string, AssignmentRow>()
  for (const row of rows) map.set(row.member_id, row)
  return map
}

async function attendanceCounts(database: AppDatabase) {
  // Gộp điểm danh buổi tập CLB và điểm danh họp Hội để hồ sơ hội viên phản ánh cả hai nguồn.
  return database.all<CountRow>(
    `SELECT user_id,status,COUNT(*) AS count FROM session_attendance GROUP BY user_id,status
     UNION ALL
     SELECT user_id,status,COUNT(*) AS count FROM mhc_meeting_attendance GROUP BY user_id,status`,
  )
}

async function findMember(database: AppDatabase, memberId: string) {
  return database.get<MemberRow>(
    `SELECT m.*, u.employee_id,u.full_name,u.email,u.department,u.company,
            u.job_title,u.site,u.roles
       FROM mhc_members m JOIN users u ON u.id=m.user_id
      WHERE m.id=?`,
    [memberId],
  )
}

async function findAssignment(database: AppDatabase, memberId: string) {
  return database.get<AssignmentRow>(
    `SELECT a.*, c.name AS club_name, c.category, c.mhc_eligible
       FROM mhc_club_assignments a JOIN clubs c ON c.id=a.club_id
      WHERE a.member_id=? AND a.ended_at IS NULL
      ORDER BY a.started_at DESC LIMIT 1`,
    [memberId],
  )
}

async function ensureMhcMembership(
  database: AppDatabase,
  clubId: string,
  userId: string,
  joinedAt: string,
): Promise<void> {
  const membership = await database.get(
    'SELECT club_id FROM club_memberships WHERE club_id=? AND user_id=?',
    [clubId, userId],
  )
  if (membership) return
  await database.run(
    'INSERT INTO club_memberships (club_id,user_id,joined_at,source) VALUES (?,?,?,?)',
    [clubId, userId, joinedAt, 'MHC'],
  )
  await database.run('UPDATE clubs SET member_count=member_count+1 WHERE id=?', [clubId])
}

async function assignClubToMember(
  database: AppDatabase,
  memberId: string,
  userId: string,
  club: ClubRow,
  actorId: string,
  reason?: string,
) {
  const now = nowIso()
  const previous = await database.get<{ id: string; club_id: string }>(
    `SELECT id,club_id FROM mhc_club_assignments
      WHERE member_id=? AND ended_at IS NULL
      ORDER BY started_at DESC LIMIT 1`,
    [memberId],
  )
  // Đã gán đúng CLB này: giữ nguyên assignment để không reset started_at/lịch sử,
  // chỉ bổ sung membership nếu đang thiếu.
  if (previous?.club_id === club.id) {
    await ensureMhcMembership(database, club.id, userId, now)
    return previous.id
  }
  await database.run(
    'UPDATE mhc_club_assignments SET ended_at=? WHERE member_id=? AND ended_at IS NULL',
    [now, memberId],
  )
  // Rời CLB cũ thì chỉ dọn membership MHC tự tạo, giữ membership người dùng tự tham gia.
  if (previous) await removeMhcMembership(database, previous.club_id, userId)
  const assignmentId = `mhc-assignment-${randomUUID()}`
  await database.run(
    `INSERT INTO mhc_club_assignments
     (id,member_id,club_id,started_at,ended_at,assigned_by,reason)
     VALUES (?,?,?,?,?,?,?)`,
    [assignmentId, memberId, club.id, now, null, actorId, reason ?? null],
  )
  await ensureMhcMembership(database, club.id, userId, now)
  return assignmentId
}

// Chỉ xóa membership do MHC gán (source='MHC'). Membership source='SELF' do người dùng
// tự tham gia phải được giữ nguyên khi đổi CLB hoặc ra Hội, tránh xóa oan dữ liệu.
async function removeMhcMembership(
  database: AppDatabase,
  clubId: string | null | undefined,
  userId: string,
): Promise<void> {
  if (!clubId) return
  const membership = await database.get<{ source: string }>(
    'SELECT source FROM club_memberships WHERE club_id=? AND user_id=?',
    [clubId, userId],
  )
  if (!membership || membership.source !== 'MHC') return
  await database.run('DELETE FROM club_memberships WHERE club_id=? AND user_id=?', [clubId, userId])
  await database.run('UPDATE clubs SET member_count=MAX(member_count-1,0) WHERE id=?', [clubId])
}

// Kết thúc mọi assignment đang mở của hội viên và dọn membership MHC của CLB đang gán.
async function releaseMhcClub(
  database: AppDatabase,
  memberId: string,
  userId: string,
  endedAt: string,
): Promise<void> {
  const activeAssignment = await database.get<{ club_id: string }>(
    `SELECT club_id FROM mhc_club_assignments
      WHERE member_id=? AND ended_at IS NULL
      ORDER BY started_at DESC LIMIT 1`,
    [memberId],
  )
  if (!activeAssignment) return
  await removeMhcMembership(database, activeAssignment.club_id, userId)
  await database.run(
    'UPDATE mhc_club_assignments SET ended_at=? WHERE member_id=? AND ended_at IS NULL',
    [endedAt, memberId],
  )
}

async function insertScreening(
  database: AppDatabase,
  userId: string,
  actorId: string,
  input: {
    year?: number
    riskLevel?: string
    eligible?: boolean
    reason?: string
    screenedAt?: string
  },
) {
  if (!input.year && !input.riskLevel && !input.reason) return
  const year = input.year ?? new Date().getFullYear()
  await database.run(
    `INSERT INTO mhc_screening_records
     (id,user_id,year,risk_level,eligible,reason,screened_at,created_by,created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      `mhc-screening-${randomUUID()}`,
      userId,
      year,
      input.riskLevel ?? null,
      input.eligible ?? true,
      input.reason ?? null,
      input.screenedAt ?? nowIso(),
      actorId,
      nowIso(),
    ],
  )
}

async function memberClubSessions(database: AppDatabase, userId: string, clubId: string) {
  const rows = await database.all<SessionRow>(
    `SELECT s.*, c.name AS club_name, c.category,
            a.status AS attendance_status, a.reason AS attendance_reason
       FROM club_sessions s
       JOIN clubs c ON c.id=s.club_id
       LEFT JOIN session_attendance a ON a.session_id=s.id AND a.user_id=?
      WHERE s.club_id=? AND s.status='SCHEDULED'
      ORDER BY s.starts_at ASC`,
    [userId, clubId],
  )
  const now = Date.now()
  return rows
    .filter((row) => new Date(row.starts_at).getTime() >= now - 24 * 60 * 60 * 1000)
    .slice(0, 12)
}

async function findActiveMember(database: AppDatabase, userId: string) {
  return database.get<MemberRow>(
    `SELECT m.*, u.employee_id,u.full_name,u.email,u.department,u.company,
            u.job_title,u.site,u.roles
       FROM mhc_members m JOIN users u ON u.id=m.user_id
      WHERE m.user_id=? AND m.status='ACTIVE'`,
    [userId],
  )
}

async function syncMemberSnapshot(
  database: AppDatabase,
  actorId: string,
  memberId: string,
): Promise<void> {
  if (!mlgApiSyncEnabled()) return
  const member = await database.get<MemberRow>(
    `SELECT m.*, u.employee_id,u.full_name,u.email,u.department,u.company,
            u.job_title,u.site,u.roles
       FROM mhc_members m JOIN users u ON u.id=m.user_id WHERE m.id=?`,
    [memberId],
  )
  if (!member) return
  const assignment = await findAssignment(database, member.id)
  await syncMhcMember(
    database,
    actorId,
    member.employee_id,
    {
      id: member.id,
      joinedAt: member.joined_at,
      leftAt: member.left_at,
      reasonIn: member.reason_in,
      reasonOut: member.reason_out,
      sport: member.sport,
      notes: member.notes,
    },
    assignment?.club_name ?? null,
  ).catch(() => undefined)
}

async function memberMeetings(database: AppDatabase, userId: string, from?: number, to?: number) {
  const rows = await database.all<MeetingRow>(
    `SELECT m.*, a.status AS attendance_status, a.reason AS attendance_reason
       FROM mhc_meetings m
       LEFT JOIN mhc_meeting_attendance a ON a.meeting_id=m.id AND a.user_id=?
      WHERE m.status <> 'CANCELLED'
      ORDER BY m.starts_at ASC`,
    [userId],
  )
  return rows.filter((row) => inRange(row.starts_at, from, to))
}

async function memberTrainingLogs(
  database: AppDatabase,
  userId: string,
  from?: number,
  to?: number,
) {
  const rows = await database.all<TrainingLogRow>(
    `SELECT l.*, u.employee_id, u.full_name, u.department, u.company
       FROM mhc_training_logs l JOIN users u ON u.id=l.user_id
      WHERE l.user_id=? ORDER BY l.training_date DESC, l.created_at DESC LIMIT 200`,
    [userId],
  )
  return rows.filter((row) => {
    const value = new Date(`${row.training_date.slice(0, 10)}T00:00:00+07:00`).getTime()
    return (
      !Number.isNaN(value) &&
      (from === undefined || value >= from) &&
      (to === undefined || value <= to)
    )
  })
}

async function trainingSummary(database: AppDatabase, userId: string) {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  const sinceDate = since.slice(0, 10)
  const [clubSessions, meetings, extra] = await Promise.all([
    database.get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM session_attendance a
         JOIN club_sessions s ON s.id=a.session_id
        WHERE a.user_id=? AND a.status='PRESENT' AND s.starts_at>=?`,
      [userId, since],
    ),
    database.get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM mhc_meeting_attendance a
         JOIN mhc_meetings m ON m.id=a.meeting_id
        WHERE a.user_id=? AND a.status='PRESENT' AND m.starts_at>=?`,
      [userId, since],
    ),
    database.get<{ count: number; minutes: number }>(
      `SELECT COUNT(*) AS count, COALESCE(SUM(duration_minutes),0) AS minutes
         FROM mhc_training_logs WHERE user_id=? AND training_date>=?`,
      [userId, sinceDate],
    ),
  ])
  return {
    clubSessionsAttended: Number(clubSessions?.count ?? 0),
    meetingsAttended: Number(meetings?.count ?? 0),
    extraSessions: Number(extra?.count ?? 0),
    extraMinutes: Number(extra?.minutes ?? 0),
  }
}

async function sessionAttendanceDetail(
  database: AppDatabase,
  sessionId: string,
  sensitive: boolean,
) {
  const session = await database.get<SessionRow>(
    `SELECT s.*, c.name AS club_name, c.category
       FROM club_sessions s JOIN clubs c ON c.id=s.club_id WHERE s.id=?`,
    [sessionId],
  )
  if (!session) return null
  const members = await database.all<MemberRow>(
    `SELECT m.*, u.employee_id,u.full_name,u.email,u.department,u.company,
            u.job_title,u.site,u.roles
       FROM mhc_members m
       JOIN users u ON u.id=m.user_id
       JOIN mhc_club_assignments a ON a.member_id=m.id AND a.ended_at IS NULL
      WHERE m.status='ACTIVE' AND a.club_id=?
      ORDER BY u.full_name`,
    [session.club_id],
  )
  const attendance = await database.all<AttendanceRow>(
    'SELECT * FROM session_attendance WHERE session_id=?',
    [sessionId],
  )
  const byUser = new Map(attendance.map((row) => [row.user_id, row]))
  return {
    session: mapSession(session),
    data: members.map((member) => {
      const record = byUser.get(member.user_id)
      return {
        userId: member.user_id,
        employeeId: member.employee_id,
        name: member.full_name,
        department: member.department,
        company: member.company,
        status: record?.status ?? null,
        reason: maskMhcReason(record?.reason, sensitive),
        attendanceId: record?.id ?? null,
        recordedAt: record?.recorded_at ?? null,
      }
    }),
  }
}

async function assertSessionRosterMember(database: AppDatabase, clubId: string, userId: string) {
  const member = await database.get<{ user_id: string }>(
    `SELECT m.user_id
       FROM mhc_members m
       JOIN mhc_club_assignments a ON a.member_id=m.id AND a.ended_at IS NULL
      WHERE m.status='ACTIVE' AND a.club_id=? AND m.user_id=?`,
    [clubId, userId],
  )
  if (!member)
    throw new MhcError(
      400,
      'Nhân viên không thuộc CLB của buổi tập hoặc không phải hội viên MHC đang hoạt động.',
      'MEMBER_NOT_IN_CLUB',
    )
}

async function clinicReport(database: AppDatabase, year: number, sensitive: boolean) {
  const [members, assignments, screenings, counts, sessions, attendance, meetingAttendance] =
    await Promise.all([
      database.all<MemberRow>(
        `SELECT m.*, u.employee_id,u.full_name,u.email,u.department,u.company,
              u.job_title,u.site,u.roles
         FROM mhc_members m JOIN users u ON u.id=m.user_id`,
      ),
      database.all<AssignmentRow>(
        `SELECT a.*, c.name AS club_name, c.category, c.mhc_eligible
         FROM mhc_club_assignments a JOIN clubs c ON c.id=a.club_id
        WHERE a.ended_at IS NULL`,
      ),
      latestScreenings(database),
      attendanceCounts(database),
      database.all<SessionRow>(
        `SELECT s.*, c.name AS club_name, c.category
         FROM club_sessions s JOIN clubs c ON c.id=s.club_id`,
      ),
      database.all<AttendanceRow>(
        `SELECT a.*, s.title AS session_title, s.starts_at AS session_starts_at,
              s.club_id AS club_id, c.name AS club_name
         FROM session_attendance a
         JOIN club_sessions s ON s.id=a.session_id
         JOIN clubs c ON c.id=s.club_id`,
      ),
      database.all<MeetingAttendanceRow>(
        `SELECT a.*, m.title AS meeting_title, m.starts_at AS meeting_starts_at,
              m.ends_at AS meeting_ends_at
         FROM mhc_meeting_attendance a
         JOIN mhc_meetings m ON m.id=a.meeting_id`,
      ),
    ])
  const assignmentByMember = new Map(assignments.map((row) => [row.member_id, row]))
  const start = new Date(Date.UTC(year, 0, 1)).getTime()
  const end = new Date(Date.UTC(year + 1, 0, 1)).getTime()
  const sessionsInYear = sessions.filter((row) => inRange(row.starts_at, start, end))
  const sessionIds = new Set(sessionsInYear.map((row) => row.id))
  // Gộp điểm danh buổi tập CLB và họp Hội vào cùng một nguồn báo cáo.
  const attendanceInYear = [
    ...attendance
      .filter((row) => sessionIds.has(row.session_id))
      .map((row) => ({
        user_id: row.user_id,
        status: row.status,
        reason: row.reason,
        recorded_at: row.recorded_at,
        session_title: row.session_title ?? '',
        starts_at: row.session_starts_at ?? row.recorded_at,
        club_name: row.club_name ?? '',
        kind: 'SESSION' as const,
      })),
    ...meetingAttendance
      .filter((row) => inRange(row.meeting_starts_at ?? row.recorded_at, start, end))
      .map((row) => ({
        user_id: row.user_id,
        status: row.status,
        reason: row.reason,
        recorded_at: row.recorded_at,
        session_title: row.meeting_title ?? '',
        starts_at: row.meeting_starts_at ?? row.recorded_at,
        club_name: 'Hội MHC',
        kind: 'MEETING' as const,
      })),
  ]
  const memberByUser = new Map(members.map((row) => [row.user_id, row]))

  const active = members.filter((row) => row.status === 'ACTIVE')
  const leftThisYear = members.filter(
    (row) => row.status === 'LEFT' && row.left_at && inRange(row.left_at, start, end),
  )
  const newThisYear = members.filter((row) => inRange(row.joined_at, start, end))
  const absences = attendanceInYear.filter(
    (row) => row.status === 'ABSENT' || row.status === 'EXCUSED',
  )

  const companies = new Map<
    string,
    { company: string; active: number; left: number; members: number; absences: number }
  >()
  const ensureCompany = (company: string) => {
    const current = companies.get(company) ?? {
      company,
      active: 0,
      left: 0,
      members: 0,
      absences: 0,
    }
    companies.set(company, current)
    return current
  }
  for (const member of members) {
    const entry = ensureCompany(member.company)
    entry.members += 1
    if (member.status === 'ACTIVE') entry.active += 1
    if (member.status === 'LEFT' && member.left_at && inRange(member.left_at, start, end))
      entry.left += 1
  }
  for (const absence of absences) {
    const member = memberByUser.get(absence.user_id)
    if (!member) continue
    ensureCompany(member.company).absences += 1
  }

  const clubs = new Map<string, { clubId: string; clubName: string; members: number }>()
  for (const assignment of assignments) {
    const current = clubs.get(assignment.club_id) ?? {
      clubId: assignment.club_id,
      clubName: assignment.club_name,
      members: 0,
    }
    current.members += 1
    clubs.set(assignment.club_id, current)
  }

  const monthly = Array.from({ length: 12 }, (_value, index) => ({
    month: index + 1,
    present: 0,
    absent: 0,
    excused: 0,
  }))
  for (const record of attendanceInYear) {
    const date = new Date(record.starts_at)
    if (Number.isNaN(date.getTime())) continue
    const bucket = monthly[date.getMonth()]
    if (!bucket) continue
    if (record.status === 'PRESENT') bucket.present += 1
    if (record.status === 'ABSENT') bucket.absent += 1
    if (record.status === 'EXCUSED') bucket.excused += 1
  }

  const present = attendanceInYear.filter((row) => row.status === 'PRESENT').length
  const absent = attendanceInYear.filter((row) => row.status === 'ABSENT').length
  const excused = attendanceInYear.filter((row) => row.status === 'EXCUSED').length
  const totalAttendance = present + absent + excused

  return {
    year,
    generatedAt: nowIso(),
    canViewSensitive: sensitive,
    summary: {
      activeMembers: active.length,
      leftThisYear: leftThisYear.length,
      newThisYear: newThisYear.length,
      totalMembers: members.length,
      absences: absences.length,
      present,
      absent,
      excused,
      attendanceRate: totalAttendance ? Math.round((present / totalAttendance) * 1000) / 10 : 0,
      participatingCompanies: companies.size,
      participatingClubs: clubs.size,
    },
    companies: [...companies.values()].sort((a, b) => b.active - a.active),
    clubs: [...clubs.values()].sort((a, b) => b.members - a.members),
    monthly,
    attendance: attendanceInYear.map((row) => {
      const member = memberByUser.get(row.user_id)
      return {
        userId: row.user_id,
        employeeId: member?.employee_id ?? '',
        name: member?.full_name ?? '',
        department: member?.department ?? '',
        company: member?.company ?? '',
        clubName: row.club_name,
        sessionTitle: row.session_title,
        startsAt: row.starts_at,
        status: row.status,
        reason: sensitive ? row.reason : null,
        kind: row.kind,
      }
    }),
    members: members.map((member) =>
      mapMember(
        member,
        assignmentByMember.get(member.id),
        screenings.get(member.user_id),
        counts,
        sensitive,
      ),
    ),
  }
}

function csvCell(value: string | number | null | undefined) {
  const text = String(value ?? '')
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

const memberInput = z.object({
  employeeId: z.string().trim().min(1).max(30),
  joinedAt: z.string().datetime({ offset: true }).optional(),
  reasonIn: z.string().trim().max(500).optional(),
  sport: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(1000).optional(),
  screeningYear: z.number().int().min(2000).max(2100).optional(),
  riskLevel: z.enum(RISK_LEVELS).optional(),
  screeningReason: z.string().trim().max(500).optional(),
  clubId: z.string().trim().max(80).optional(),
})

const memberUpdate = z.object({
  status: z.enum(MEMBER_STATUSES).optional(),
  leftAt: z.string().datetime({ offset: true }).optional(),
  reasonOut: z.string().trim().max(500).optional(),
  sport: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(1000).optional(),
  screeningYear: z.number().int().min(2000).max(2100).optional(),
  riskLevel: z.enum(RISK_LEVELS).optional(),
  screeningReason: z.string().trim().max(500).optional(),
  clubId: z.string().trim().max(80).optional(),
})

const sessionInput = z.object({
  clubId: z.string().trim().min(1).max(80),
  title: z.string().trim().min(3).max(160),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  location: z.string().trim().min(2).max(200),
  topic: z.string().trim().max(200).optional(),
  coach: z.string().trim().max(120).optional(),
  mhcRequired: z.boolean().optional().default(false),
})

const sessionUpdate = z.object({
  title: z.string().trim().min(3).max(160).optional(),
  startsAt: z.string().datetime({ offset: true }).optional(),
  endsAt: z.string().datetime({ offset: true }).optional(),
  location: z.string().trim().min(2).max(200).optional(),
  topic: z.string().trim().max(200).optional(),
  coach: z.string().trim().max(120).optional(),
  mhcRequired: z.boolean().optional(),
  status: z.enum(SESSION_STATUSES).optional(),
})

const attendanceInput = z.object({
  employeeId: z.string().trim().min(1).max(30),
  status: z.enum(ATTENDANCE_STATUSES),
  reason: z.string().trim().max(500).optional(),
})

const absenceInput = z.object({
  reason: z.string().trim().min(3).max(500),
})

const meetingInput = z.object({
  title: z.string().trim().min(3).max(160),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  location: z.string().trim().min(2).max(200),
  notes: z.string().trim().max(2000).optional(),
  status: z.enum(SESSION_STATUSES).optional().default('SCHEDULED'),
})

const meetingUpdate = z.object({
  title: z.string().trim().min(3).max(160).optional(),
  startsAt: z.string().datetime({ offset: true }).optional(),
  endsAt: z.string().datetime({ offset: true }).optional(),
  location: z.string().trim().min(2).max(200).optional(),
  notes: z.string().trim().max(2000).optional(),
  status: z.enum(SESSION_STATUSES).optional(),
})

const meetingAttendanceInput = z.object({
  employeeId: z.string().trim().min(1).max(30),
  status: z.enum(ATTENDANCE_STATUSES),
  reason: z.string().trim().max(500).optional(),
})

const trainingLogInput = z.object({
  trainingDate: z.string().trim().min(10).max(40),
  durationMinutes: z.number().int().min(1).max(600),
  activity: z.string().trim().min(1).max(120),
  location: z.string().trim().max(160).optional(),
  notes: z.string().trim().max(1000).optional(),
})

const importInput = z.object({
  rows: z.array(memberInput).min(1).max(500),
})

const attendanceUpdate = z.object({
  status: z.enum(ATTENDANCE_STATUSES),
  reason: z.string().trim().max(500).optional(),
})

export function registerMhcRoutes(app: Express, database: AppDatabase) {
  app.get(
    '/api/mhc/me',
    requireAuth,
    route(async (request, response) => {
      const auth = getAuth(request)
      const member = await database.get<MemberRow>(
        `SELECT m.*, u.employee_id,u.full_name,u.email,u.department,u.company,
                u.job_title,u.site,u.roles
           FROM mhc_members m JOIN users u ON u.id=m.user_id
          WHERE m.user_id=?`,
        [auth.id],
      )
      if (!member) {
        response.json({
          data: {
            isMember: false,
            member: null,
            screening: null,
            assignment: null,
            requiredSelection: false,
            eligibleClubs: [],
            upcomingSessions: [],
            upcomingMeetings: [],
            recentAttendance: [],
            recentTrainingLogs: [],
            attendanceSummary: { present: 0, absent: 0, excused: 0, total: 0, rate: 0 },
            trainingSummary: {
              clubSessionsAttended: 0,
              meetingsAttended: 0,
              extraSessions: 0,
              extraMinutes: 0,
            },
            points: 0,
          },
        })
        return
      }
      const [assignment, screening, counts, eligibleClubs] = await Promise.all([
        findAssignment(database, member.id),
        database.get<ScreeningRow>(
          `SELECT * FROM mhc_screening_records
            WHERE user_id=? ORDER BY year DESC, created_at DESC LIMIT 1`,
          [auth.id],
        ),
        attendanceCounts(database),
        database.all<ClubRow>(
          `SELECT * FROM clubs WHERE mhc_eligible=TRUE AND status='ACTIVE'
            ORDER BY member_count DESC`,
        ),
      ])
      const upcomingSessions = assignment
        ? await memberClubSessions(database, auth.id, assignment.club_id)
        : []
      const recentAttendance = await database.all<AttendanceRow>(
        `SELECT a.*, s.title AS session_title, s.starts_at AS session_starts_at,
                s.ends_at AS session_ends_at, s.club_id AS club_id, c.name AS club_name
           FROM session_attendance a
           JOIN club_sessions s ON s.id=a.session_id
           JOIN clubs c ON c.id=s.club_id
          WHERE a.user_id=?
          ORDER BY s.starts_at DESC LIMIT 12`,
        [auth.id],
      )
      const [meetings, trainingLogs, trainingSummaryData] = await Promise.all([
        memberMeetings(database, auth.id),
        memberTrainingLogs(database, auth.id),
        trainingSummary(database, auth.id),
      ])
      const upcomingMeetings = meetings
        .filter((row) => new Date(row.starts_at).getTime() >= Date.now() - 24 * 60 * 60 * 1000)
        .slice(0, 12)
      const clinic = await clinicReport(database, new Date().getFullYear(), false)
      const overallRate = clinic.summary.attendanceRate
      const summary = countsFor(counts, auth.id)
      const attendanceSummary = {
        ...summary,
        overallRate,
        rate: overallRate || summary.rate,
      }
      response.json({
        data: {
          isMember: member.status === 'ACTIVE',
          member: {
            id: member.id,
            userId: member.user_id,
            employeeId: member.employee_id,
            name: member.full_name,
            email: member.email,
            department: member.department,
            company: member.company,
            jobTitle: member.job_title,
            status: member.status,
            joinedAt: member.joined_at,
            leftAt: member.left_at,
            reasonIn: member.reason_in,
            reasonOut: member.reason_out,
            sport: member.sport,
            notes: member.notes,
            screeningYear: member.screening_year,
            sensitiveMasked: false,
          },
          screening: mapScreening(screening, true),
          assignment: mapAssignment(assignment),
          requiredSelection: false,
          eligibleClubs: eligibleClubs.map((club) => ({
            id: club.id,
            name: club.name,
            category: club.category,
            description: club.description,
            memberCount: club.member_count,
          })),
          upcomingSessions: upcomingSessions.map(mapSession),
          upcomingMeetings: upcomingMeetings.map(mapMeeting),
          recentAttendance: recentAttendance.map((row) => ({
            id: row.id,
            sessionId: row.session_id,
            sessionTitle: row.session_title ?? '',
            clubName: row.club_name ?? '',
            startsAt: row.session_starts_at ?? row.recorded_at,
            endsAt: row.session_ends_at ?? row.recorded_at,
            status: row.status,
            reason: row.reason,
            source: row.source,
          })),
          recentTrainingLogs: trainingLogs.slice(0, 12).map(mapTrainingLog),
          attendanceSummary,
          trainingSummary: trainingSummaryData,
          points: summary.present * 10,
        },
      })
    }),
  )

  app.post(
    '/api/mhc/assign-club',
    requireAuth,
    route(async (request, response) => {
      const auth = getAuth(request)
      const parsed = z
        .object({
          clubId: z.string().trim().min(1).max(80),
          reason: z.string().trim().max(500).optional(),
        })
        .safeParse(request.body)
      if (!parsed.success)
        throw new MhcError(400, 'Dữ liệu chọn CLB không hợp lệ.', 'VALIDATION_ERROR')
      const member = await database.get<MemberRow>(
        `SELECT m.*, u.employee_id,u.full_name,u.email,u.department,u.company,
                u.job_title,u.site,u.roles
           FROM mhc_members m JOIN users u ON u.id=m.user_id
          WHERE m.user_id=?`,
        [auth.id],
      )
      if (!member || member.status !== 'ACTIVE')
        throw new MhcError(
          403,
          'Chỉ hội viên MHC đang hoạt động mới cần chọn CLB.',
          'MHC_MEMBER_REQUIRED',
        )
      const club = await database.get<ClubRow>('SELECT * FROM clubs WHERE id=? AND status=?', [
        parsed.data.clubId,
        'ACTIVE',
      ])
      if (!club || !truthy(club.mhc_eligible))
        throw new MhcError(
          400,
          'CLB này không nằm trong danh sách rèn luyện MHC.',
          'CLUB_NOT_ELIGIBLE',
        )
      const current = await findAssignment(database, member.id)
      if (current?.club_id === club.id) {
        response.json({ data: mapAssignment(current) })
        return
      }
      const assignmentId = await database.transaction(async (transaction) => {
        const id = await assignClubToMember(
          transaction,
          member.id,
          member.user_id,
          club,
          auth.id,
          parsed.data.reason,
        )
        await audit(transaction, auth.id, 'MHC_ASSIGN_CLUB', 'mhc_club_assignment', id, {
          clubId: club.id,
        })
        return id
      })
      await notify(
        database,
        member.user_id,
        'Đã ghi nhận CLB rèn luyện',
        `CLB ${club.name} là CLB rèn luyện MHC chính thức của bạn.`,
        '/mhc',
        'Xem lịch rèn luyện',
      )
      const assignment = await database.get<AssignmentRow>(
        `SELECT a.*, c.name AS club_name, c.category, c.mhc_eligible
           FROM mhc_club_assignments a JOIN clubs c ON c.id=a.club_id
          WHERE a.id=?`,
        [assignmentId],
      )
      await syncMemberSnapshot(database, auth.id, member.id)
      response.json({ data: mapAssignment(assignment) })
    }),
  )

  app.get(
    '/api/clubs/sessions',
    requireAuth,
    route(async (request, response) => {
      const auth = getAuth(request)
      const from = parseDate(request.query.from)
      const to = parseDate(request.query.to)
      const clubId =
        typeof request.query.clubId === 'string' && request.query.clubId.trim()
          ? request.query.clubId.trim()
          : undefined
      const rows = await database.all<SessionRow>(
        `SELECT s.*, c.name AS club_name, c.category,
                a.status AS attendance_status, a.reason AS attendance_reason
           FROM club_sessions s
           JOIN clubs c ON c.id=s.club_id
           LEFT JOIN session_attendance a ON a.session_id=s.id AND a.user_id=?
          WHERE s.club_id IN (SELECT club_id FROM club_memberships WHERE user_id=?)
             OR s.club_id = (
               SELECT x.club_id FROM mhc_club_assignments x
               JOIN mhc_members m ON m.id=x.member_id
               WHERE m.user_id=? AND x.ended_at IS NULL
               ORDER BY x.started_at DESC LIMIT 1
             )
          ORDER BY s.starts_at ASC`,
        [auth.id, auth.id, auth.id],
      )
      const data = rows
        .filter((row) => inRange(row.starts_at, from, to))
        .filter((row) => !clubId || row.club_id === clubId)
        .slice(0, 250)
        .map(mapSession)
      response.json({ data })
    }),
  )

  app.post(
    '/api/mhc/sessions/:id/absence',
    requireAuth,
    route(async (request, response) => {
      const auth = getAuth(request)
      const parsed = absenceInput.safeParse(request.body)
      if (!parsed.success) throw new MhcError(400, 'Lý do vắng không hợp lệ.', 'VALIDATION_ERROR')
      const sessionId = String(request.params.id)
      const member = await database.get<MemberRow>(
        `SELECT m.*, u.employee_id,u.full_name,u.email,u.department,u.company,
                u.job_title,u.site,u.roles
           FROM mhc_members m JOIN users u ON u.id=m.user_id
          WHERE m.user_id=?`,
        [auth.id],
      )
      if (!member || member.status !== 'ACTIVE')
        throw new MhcError(
          403,
          'Bạn không phải hội viên MHC đang hoạt động.',
          'MHC_MEMBER_REQUIRED',
        )
      const assignment = await findAssignment(database, member.id)
      const session = await database.get<SessionRow>(
        `SELECT s.*, c.name AS club_name, c.category
           FROM club_sessions s JOIN clubs c ON c.id=s.club_id WHERE s.id=?`,
        [sessionId],
      )
      if (!session) throw new MhcError(404, 'Không tìm thấy buổi tập.', 'SESSION_NOT_FOUND')
      if (!assignment || assignment.club_id !== session.club_id)
        throw new MhcError(
          403,
          'Buổi tập này không thuộc CLB rèn luyện của bạn.',
          'SESSION_NOT_ASSIGNED',
        )
      if (session.status === 'CANCELLED')
        throw new MhcError(409, 'Buổi tập đã bị hủy.', 'SESSION_CANCELLED')
      const existing = await database.get<AttendanceRow>(
        'SELECT * FROM session_attendance WHERE session_id=? AND user_id=?',
        [sessionId, auth.id],
      )
      if (existing?.status === 'PRESENT')
        throw new MhcError(
          409,
          'Bạn đã được điểm danh có mặt, không thể báo vắng.',
          'ALREADY_PRESENT',
        )
      const now = nowIso()
      await database.run(
        `INSERT INTO session_attendance
         (id,session_id,user_id,status,reason,recorded_by,recorded_at,source)
         VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(session_id,user_id) DO UPDATE SET
           status='EXCUSED',reason=?,recorded_by=?,recorded_at=?,source='SELF'`,
        [
          `attendance-${randomUUID()}`,
          sessionId,
          auth.id,
          'EXCUSED',
          parsed.data.reason,
          auth.id,
          now,
          'SELF',
          parsed.data.reason,
          auth.id,
          now,
        ],
      )
      await audit(database, auth.id, 'MHC_REPORT_ABSENCE', 'club_session', sessionId, {
        reason: parsed.data.reason,
      })
      const attendance = await database.get<AttendanceRow>(
        'SELECT * FROM session_attendance WHERE session_id=? AND user_id=?',
        [sessionId, auth.id],
      )
      await syncMhcAbsence(database, auth.id, member.employee_id, {
        localType: 'session_absence',
        localId: attendance?.id ?? `${sessionId}:${auth.id}`,
        date: session.starts_at,
        reason: parsed.data.reason,
      }).catch(() => undefined)
      response.json({
        data: {
          id: attendance?.id,
          sessionId,
          status: 'EXCUSED',
          reason: parsed.data.reason,
          recordedAt: now,
        },
      })
    }),
  )

  app.get(
    '/api/mhc/meetings',
    requireAuth,
    route(async (request, response) => {
      const auth = getAuth(request)
      const member = await findActiveMember(database, auth.id)
      if (!member) {
        response.json({ data: [] })
        return
      }
      const rows = await memberMeetings(
        database,
        auth.id,
        parseDate(request.query.from),
        parseDate(request.query.to),
      )
      response.json({ data: rows.map(mapMeeting) })
    }),
  )

  app.post(
    '/api/mhc/meetings/:id/absence',
    requireAuth,
    route(async (request, response) => {
      const auth = getAuth(request)
      const parsed = absenceInput.safeParse(request.body)
      if (!parsed.success) throw new MhcError(400, 'Lý do vắng không hợp lệ.', 'VALIDATION_ERROR')
      const member = await findActiveMember(database, auth.id)
      if (!member)
        throw new MhcError(
          403,
          'Bạn không phải hội viên MHC đang hoạt động.',
          'MHC_MEMBER_REQUIRED',
        )
      const meetingId = String(request.params.id)
      const meeting = await database.get<MeetingRow>('SELECT * FROM mhc_meetings WHERE id=?', [
        meetingId,
      ])
      if (!meeting) throw new MhcError(404, 'Không tìm thấy buổi họp.', 'MEETING_NOT_FOUND')
      if (meeting.status === 'CANCELLED')
        throw new MhcError(409, 'Buổi họp đã bị hủy.', 'MEETING_CANCELLED')
      const existing = await database.get<MeetingAttendanceRow>(
        'SELECT * FROM mhc_meeting_attendance WHERE meeting_id=? AND user_id=?',
        [meetingId, auth.id],
      )
      if (existing?.status === 'PRESENT')
        throw new MhcError(
          409,
          'Bạn đã được điểm danh có mặt, không thể báo vắng.',
          'ALREADY_PRESENT',
        )
      const now = nowIso()
      await database.run(
        `INSERT INTO mhc_meeting_attendance
         (id,meeting_id,user_id,status,reason,recorded_by,recorded_at)
         VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(meeting_id,user_id) DO UPDATE SET
           status='EXCUSED',reason=excluded.reason,recorded_by=excluded.recorded_by,
           recorded_at=excluded.recorded_at`,
        [
          `meeting-attendance-${randomUUID()}`,
          meetingId,
          auth.id,
          'EXCUSED',
          parsed.data.reason,
          auth.id,
          now,
        ],
      )
      await audit(database, auth.id, 'MHC_MEETING_ABSENCE', 'mhc_meeting', meetingId, {
        reason: parsed.data.reason,
      })
      await syncMhcAbsence(database, auth.id, member.employee_id, {
        localType: 'meeting_absence',
        localId: `${meetingId}:${auth.id}`,
        date: meeting.starts_at,
        reason: parsed.data.reason,
      }).catch(() => undefined)
      response.json({
        data: {
          meetingId,
          status: 'EXCUSED',
          reason: parsed.data.reason,
          recordedAt: now,
        },
      })
    }),
  )

  app.get(
    '/api/mhc/training-logs',
    requireAuth,
    route(async (request, response) => {
      const auth = getAuth(request)
      const rows = await memberTrainingLogs(
        database,
        auth.id,
        parseDate(request.query.from),
        parseDate(request.query.to),
      )
      response.json({ data: rows.map(mapTrainingLog) })
    }),
  )

  app.post(
    '/api/mhc/training-logs',
    requireAuth,
    route(async (request, response) => {
      const auth = getAuth(request)
      const parsed = trainingLogInput.safeParse(request.body)
      if (!parsed.success)
        throw new MhcError(400, 'Thông tin buổi tập không hợp lệ.', 'VALIDATION_ERROR')
      const member = await findActiveMember(database, auth.id)
      if (!member)
        throw new MhcError(
          403,
          'Chỉ hội viên MHC đang hoạt động mới ghi nhận tập ngoài CLB.',
          'MHC_MEMBER_REQUIRED',
        )
      const date = new Date(parsed.data.trainingDate)
      if (Number.isNaN(date.getTime()))
        throw new MhcError(400, 'Ngày tập không hợp lệ.', 'INVALID_TRAINING_DATE')
      const trainingDate = parsed.data.trainingDate.slice(0, 10)
      const id = `training-log-${randomUUID()}`
      const now = nowIso()
      await database.run(
        `INSERT INTO mhc_training_logs
         (id,user_id,training_date,duration_minutes,activity,location,notes,source,created_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          id,
          auth.id,
          trainingDate,
          parsed.data.durationMinutes,
          parsed.data.activity,
          parsed.data.location ?? null,
          parsed.data.notes ?? null,
          'SELF',
          now,
        ],
      )
      await audit(database, auth.id, 'MHC_TRAINING_LOG_CREATE', 'mhc_training_log', id, {
        trainingDate,
        durationMinutes: parsed.data.durationMinutes,
        activity: parsed.data.activity,
      })
      const row = await database.get<TrainingLogRow>(
        `SELECT l.*, u.employee_id, u.full_name, u.department, u.company
           FROM mhc_training_logs l JOIN users u ON u.id=l.user_id WHERE l.id=?`,
        [id],
      )
      await syncMhcTrainingLog(database, auth.id, member.employee_id, {
        id,
        trainingDate,
        durationMinutes: parsed.data.durationMinutes,
        activity: parsed.data.activity,
        location: parsed.data.location ?? null,
        notes: parsed.data.notes ?? null,
      }).catch(() => undefined)
      response.status(201).json({ data: mapTrainingLog(row!) })
    }),
  )

  app.delete(
    '/api/mhc/training-logs/:id',
    requireAuth,
    route(async (request, response) => {
      const auth = getAuth(request)
      const id = String(request.params.id)
      const log = await database.get<TrainingLogRow>(
        'SELECT * FROM mhc_training_logs WHERE id=? AND user_id=?',
        [id, auth.id],
      )
      if (!log) throw new MhcError(404, 'Không tìm thấy buổi tập.', 'TRAINING_LOG_NOT_FOUND')
      await database.run('DELETE FROM mhc_training_logs WHERE id=?', [id])
      await audit(database, auth.id, 'MHC_TRAINING_LOG_DELETE', 'mhc_training_log', id, {})
      response.status(204).send()
    }),
  )

  app.get(
    '/api/admin/mhc/members',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const sensitive = canViewSensitive(request)
      const q =
        typeof request.query.q === 'string' ? request.query.q.trim().toLocaleLowerCase('vi') : ''
      const status =
        typeof request.query.status === 'string' && request.query.status
          ? request.query.status
          : undefined
      const clubId =
        typeof request.query.clubId === 'string' && request.query.clubId
          ? request.query.clubId
          : undefined
      const [members, assignments, screenings, counts] = await Promise.all([
        database.all<MemberRow>(
          `SELECT m.*, u.employee_id,u.full_name,u.email,u.department,u.company,
                  u.job_title,u.site,u.roles
             FROM mhc_members m JOIN users u ON u.id=m.user_id
            ORDER BY CASE m.status WHEN 'ACTIVE' THEN 0 WHEN 'SUSPENDED' THEN 1 ELSE 2 END,
                     u.full_name`,
        ),
        activeAssignments(database),
        latestScreenings(database),
        attendanceCounts(database),
      ])
      const data = members
        .filter((member) => !status || member.status === status)
        .filter(
          (member) =>
            !q ||
            `${member.full_name} ${member.employee_id} ${member.department} ${member.company}`
              .toLocaleLowerCase('vi')
              .includes(q),
        )
        .filter((member) => {
          if (!clubId) return true
          return assignments.get(member.id)?.club_id === clubId
        })
        .map((member) =>
          mapMember(
            member,
            assignments.get(member.id),
            screenings.get(member.user_id),
            counts,
            sensitive,
          ),
        )
      response.json({
        data,
        meta: {
          canViewSensitive: sensitive,
          total: data.length,
          active: data.filter((member) => member.status === 'ACTIVE').length,
        },
      })
    }),
  )

  app.post(
    '/api/admin/mhc/members',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const auth = getAuth(request)
      const sensitive = canViewSensitive(request)
      const parsed = memberInput.safeParse(request.body)
      if (!parsed.success)
        throw new MhcError(400, 'Dữ liệu hội viên không hợp lệ.', 'VALIDATION_ERROR')
      if (
        !sensitive &&
        (parsed.data.reasonIn ||
          parsed.data.screeningReason ||
          parsed.data.riskLevel ||
          parsed.data.screeningYear)
      )
        throw new MhcError(
          403,
          'Bạn không có quyền nhập dữ liệu sức khỏe nhạy cảm.',
          'SENSITIVE_DATA_FORBIDDEN',
        )
      const user = await database.get<UserRow>('SELECT * FROM users WHERE employee_id=?', [
        parsed.data.employeeId.toUpperCase(),
      ])
      if (!user) throw new MhcError(404, 'Không tìm thấy nhân viên.', 'USER_NOT_FOUND')
      const existing = await database.get('SELECT id FROM mhc_members WHERE user_id=?', [user.id])
      if (existing) throw new MhcError(409, 'Nhân viên đã là hội viên MHC.', 'ALREADY_MEMBER')
      const club = parsed.data.clubId
        ? await database.get<ClubRow>('SELECT * FROM clubs WHERE id=? AND status=?', [
            parsed.data.clubId,
            'ACTIVE',
          ])
        : undefined
      if (parsed.data.clubId && (!club || !truthy(club.mhc_eligible)))
        throw new MhcError(
          400,
          'CLB không hợp lệ hoặc không đủ điều kiện MHC.',
          'CLUB_NOT_ELIGIBLE',
        )

      const memberId = `mhc-${randomUUID()}`
      await database.transaction(async (transaction) => {
        await transaction.run(
          `INSERT INTO mhc_members
           (id,user_id,status,joined_at,left_at,reason_in,reason_out,sport,notes,
            screening_year,created_by,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            memberId,
            user.id,
            'ACTIVE',
            parsed.data.joinedAt ?? nowIso(),
            null,
            parsed.data.reasonIn ?? null,
            null,
            parsed.data.sport ?? null,
            parsed.data.notes ?? null,
            parsed.data.screeningYear ?? null,
            auth.id,
            nowIso(),
          ],
        )
        await insertScreening(transaction, user.id, auth.id, {
          year: parsed.data.screeningYear,
          riskLevel: parsed.data.riskLevel,
          reason: parsed.data.screeningReason,
        })
        if (club)
          await assignClubToMember(
            transaction,
            memberId,
            user.id,
            club,
            auth.id,
            'Thêm từ quản trị',
          )
        await audit(transaction, auth.id, 'MHC_CREATE_MEMBER', 'mhc_member', memberId, {
          employeeId: user.employee_id,
          clubId: club?.id ?? null,
        })
      })
      await syncMhcStandaloneClubMembers(database)
      await notify(
        database,
        user.id,
        'Bạn đã được ghi danh vào Hội MHC',
        club
          ? `Bạn đã được thêm vào CLB Hội MHC và CLB rèn luyện ${club.name}.`
          : 'Bạn đã được thêm vào CLB Hội MHC. Hãy vào CLB để điểm danh rèn luyện sức khỏe mỗi ngày.',
        '/clubs/club-mhc?tab=mhc',
        'Vào CLB Hội MHC',
      )
      const member = await findMember(database, memberId)
      const assignment = await findAssignment(database, memberId)
      const screening = await database.get<ScreeningRow>(
        `SELECT * FROM mhc_screening_records WHERE user_id=?
          ORDER BY year DESC, created_at DESC LIMIT 1`,
        [user.id],
      )
      await syncMemberSnapshot(database, auth.id, memberId)
      response.status(201).json({
        data: mapMember(member as MemberRow, assignment, screening, [], sensitive),
      })
    }),
  )

  app.patch(
    '/api/admin/mhc/members/:id',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const auth = getAuth(request)
      const sensitive = canViewSensitive(request)
      const parsed = memberUpdate.safeParse(request.body)
      if (!parsed.success)
        throw new MhcError(400, 'Dữ liệu cập nhật không hợp lệ.', 'VALIDATION_ERROR')
      if (
        !sensitive &&
        (parsed.data.reasonOut !== undefined ||
          parsed.data.screeningReason ||
          parsed.data.riskLevel ||
          parsed.data.screeningYear)
      )
        throw new MhcError(
          403,
          'Bạn không có quyền nhập dữ liệu sức khỏe nhạy cảm.',
          'SENSITIVE_DATA_FORBIDDEN',
        )
      const memberId = String(request.params.id)
      const member = await findMember(database, memberId)
      if (!member) throw new MhcError(404, 'Không tìm thấy hội viên.', 'MEMBER_NOT_FOUND')
      const club = parsed.data.clubId
        ? await database.get<ClubRow>('SELECT * FROM clubs WHERE id=? AND status=?', [
            parsed.data.clubId,
            'ACTIVE',
          ])
        : undefined
      if (parsed.data.clubId && (!club || !truthy(club.mhc_eligible)))
        throw new MhcError(
          400,
          'CLB không hợp lệ hoặc không đủ điều kiện MHC.',
          'CLUB_NOT_ELIGIBLE',
        )
      const effectiveStatus = parsed.data.status ?? member.status
      if (club && effectiveStatus !== 'ACTIVE')
        throw new MhcError(
          409,
          'Chỉ có thể phân CLB cho hội viên đang hoạt động.',
          'MEMBER_NOT_ACTIVE',
        )

      await database.transaction(async (transaction) => {
        const updates: string[] = ['updated_at=?']
        const params: unknown[] = [nowIso()]
        if (parsed.data.status) {
          updates.push('status=?')
          params.push(parsed.data.status)
          if (parsed.data.status === 'LEFT') {
            updates.push('left_at=?')
            params.push(parsed.data.leftAt ?? nowIso())
          }
          if (parsed.data.status === 'ACTIVE') updates.push('left_at=NULL')
        }
        if (parsed.data.reasonOut !== undefined) {
          updates.push('reason_out=?')
          params.push(parsed.data.reasonOut)
        }
        if (parsed.data.sport !== undefined) {
          updates.push('sport=?')
          params.push(parsed.data.sport)
        }
        if (parsed.data.notes !== undefined) {
          updates.push('notes=?')
          params.push(parsed.data.notes)
        }
        if (parsed.data.screeningYear !== undefined) {
          updates.push('screening_year=?')
          params.push(parsed.data.screeningYear)
        }
        await transaction.run(`UPDATE mhc_members SET ${updates.join(',')} WHERE id=?`, [
          ...params,
          memberId,
        ])
        if (parsed.data.status === 'LEFT')
          await releaseMhcClub(
            transaction,
            memberId,
            member.user_id,
            parsed.data.leftAt ?? nowIso(),
          )
        if (club)
          await assignClubToMember(
            transaction,
            memberId,
            member.user_id,
            club,
            auth.id,
            'Cập nhật từ quản trị',
          )
        await insertScreening(transaction, member.user_id, auth.id, {
          year: parsed.data.screeningYear,
          riskLevel: parsed.data.riskLevel,
          reason: parsed.data.screeningReason,
        })
        await audit(transaction, auth.id, 'MHC_UPDATE_MEMBER', 'mhc_member', memberId, {
          status: parsed.data.status ?? member.status,
          clubId: club?.id ?? null,
        })
      })
      await syncMhcStandaloneClubMembers(database)
      if (parsed.data.status === 'LEFT')
        await notify(
          database,
          member.user_id,
          'Cập nhật trạng thái Hội MHC',
          'Bạn đã được ghi nhận ra khỏi Hội MHC.',
          '/clubs/club-mhc?tab=mhc',
          'Xem thông tin',
        )
      const updated = await findMember(database, memberId)
      const assignment = await findAssignment(database, memberId)
      const screening = await database.get<ScreeningRow>(
        `SELECT * FROM mhc_screening_records WHERE user_id=?
          ORDER BY year DESC, created_at DESC LIMIT 1`,
        [member.user_id],
      )
      await syncMemberSnapshot(database, auth.id, memberId)
      response.json({
        data: mapMember(
          updated as MemberRow,
          assignment,
          screening,
          await attendanceCounts(database),
          sensitive,
        ),
      })
    }),
  )

  app.get(
    '/api/admin/mhc/sessions',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const from = parseDate(request.query.from)
      const to = parseDate(request.query.to)
      const clubId =
        typeof request.query.clubId === 'string' && request.query.clubId
          ? request.query.clubId
          : undefined
      const [sessions, counts] = await Promise.all([
        database.all<SessionRow>(
          `SELECT s.*, c.name AS club_name, c.category
             FROM club_sessions s JOIN clubs c ON c.id=s.club_id
            ORDER BY s.starts_at DESC`,
        ),
        database.all<{ session_id: string; status: string; count: number }>(
          'SELECT session_id,status,COUNT(*) AS count FROM session_attendance GROUP BY session_id,status',
        ),
      ])
      const countBySession = new Map<string, { present: number; absent: number; excused: number }>()
      for (const row of counts) {
        const current = countBySession.get(row.session_id) ?? {
          present: 0,
          absent: 0,
          excused: 0,
        }
        const value = Number(row.count)
        if (row.status === 'PRESENT') current.present += value
        if (row.status === 'ABSENT') current.absent += value
        if (row.status === 'EXCUSED') current.excused += value
        countBySession.set(row.session_id, current)
      }
      const data = sessions
        .filter((session) => inRange(session.starts_at, from, to))
        .filter((session) => !clubId || session.club_id === clubId)
        .map((session) => ({
          ...mapSession(session),
          counts: countBySession.get(session.id) ?? { present: 0, absent: 0, excused: 0 },
        }))
      response.json({ data })
    }),
  )

  app.post(
    '/api/admin/mhc/sessions',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const auth = getAuth(request)
      const parsed = sessionInput.safeParse(request.body)
      if (!parsed.success)
        throw new MhcError(400, 'Dữ liệu buổi tập không hợp lệ.', 'VALIDATION_ERROR')
      if (new Date(parsed.data.endsAt).getTime() <= new Date(parsed.data.startsAt).getTime())
        throw new MhcError(400, 'Thời gian kết thúc phải sau thời gian bắt đầu.', 'INVALID_RANGE')
      const club = await database.get<ClubRow>('SELECT * FROM clubs WHERE id=? AND status=?', [
        parsed.data.clubId,
        'ACTIVE',
      ])
      if (!club) throw new MhcError(404, 'Không tìm thấy CLB.', 'CLUB_NOT_FOUND')
      if (parsed.data.mhcRequired && !truthy(club.mhc_eligible))
        throw new MhcError(400, 'CLB này không đủ điều kiện rèn luyện MHC.', 'CLUB_NOT_ELIGIBLE')
      const sessionId = `club-session-${randomUUID()}`
      await database.run(
        `INSERT INTO club_sessions
         (id,club_id,title,starts_at,ends_at,location,topic,coach,mhc_required,status,created_by,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          sessionId,
          club.id,
          parsed.data.title,
          parsed.data.startsAt,
          parsed.data.endsAt,
          parsed.data.location,
          parsed.data.topic ?? null,
          parsed.data.coach ?? null,
          parsed.data.mhcRequired,
          'SCHEDULED',
          auth.id,
          nowIso(),
        ],
      )
      const assigned = await database.all<{ user_id: string }>(
        `SELECT m.user_id FROM mhc_members m
           JOIN mhc_club_assignments a ON a.member_id=m.id AND a.ended_at IS NULL
          WHERE m.status='ACTIVE' AND a.club_id=?`,
        [club.id],
      )
      for (const row of assigned)
        await notify(
          database,
          row.user_id,
          'Buổi rèn luyện mới',
          `${club.name} · ${new Date(parsed.data.startsAt).toLocaleString('vi-VN')} tại ${parsed.data.location}.`,
          '/mhc',
          'Xem lịch rèn luyện',
        )
      await audit(database, auth.id, 'MHC_CREATE_SESSION', 'club_session', sessionId, {
        clubId: club.id,
      })
      const session = await database.get<SessionRow>(
        `SELECT s.*, c.name AS club_name, c.category
           FROM club_sessions s JOIN clubs c ON c.id=s.club_id WHERE s.id=?`,
        [sessionId],
      )
      response.status(201).json({ data: mapSession(session as SessionRow) })
    }),
  )

  app.patch(
    '/api/admin/mhc/sessions/:id',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const auth = getAuth(request)
      const parsed = sessionUpdate.safeParse(request.body)
      if (!parsed.success)
        throw new MhcError(400, 'Dữ liệu cập nhật không hợp lệ.', 'VALIDATION_ERROR')
      const sessionId = String(request.params.id)
      const session = await database.get<SessionRow>(
        `SELECT s.*, c.name AS club_name, c.category
           FROM club_sessions s JOIN clubs c ON c.id=s.club_id WHERE s.id=?`,
        [sessionId],
      )
      if (!session) throw new MhcError(404, 'Không tìm thấy buổi tập.', 'SESSION_NOT_FOUND')
      const updates: string[] = []
      const params: unknown[] = []
      for (const key of [
        'title',
        'startsAt',
        'endsAt',
        'location',
        'topic',
        'coach',
        'mhcRequired',
        'status',
      ] as const) {
        if (parsed.data[key] === undefined) continue
        const column = {
          title: 'title',
          startsAt: 'starts_at',
          endsAt: 'ends_at',
          location: 'location',
          topic: 'topic',
          coach: 'coach',
          mhcRequired: 'mhc_required',
          status: 'status',
        }[key]
        updates.push(`${column}=?`)
        params.push(parsed.data[key])
      }
      if (updates.length > 0)
        await database.run(`UPDATE club_sessions SET ${updates.join(',')} WHERE id=?`, [
          ...params,
          sessionId,
        ])
      await audit(database, auth.id, 'MHC_UPDATE_SESSION', 'club_session', sessionId, {
        changes: Object.keys(parsed.data),
      })
      const updated = await database.get<SessionRow>(
        `SELECT s.*, c.name AS club_name, c.category
           FROM club_sessions s JOIN clubs c ON c.id=s.club_id WHERE s.id=?`,
        [sessionId],
      )
      response.json({ data: mapSession(updated as SessionRow) })
    }),
  )

  app.get(
    '/api/admin/mhc/sessions/:id/attendance',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const detail = await sessionAttendanceDetail(
        database,
        String(request.params.id),
        canViewSensitive(request),
      )
      if (!detail) throw new MhcError(404, 'Không tìm thấy buổi tập.', 'SESSION_NOT_FOUND')
      response.json({ data: detail })
    }),
  )

  app.post(
    '/api/admin/mhc/sessions/:id/attendance',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const auth = getAuth(request)
      const sensitive = canViewSensitive(request)
      const parsed = attendanceInput.safeParse(request.body)
      if (!parsed.success)
        throw new MhcError(400, 'Dữ liệu điểm danh không hợp lệ.', 'VALIDATION_ERROR')
      if (parsed.data.reason !== undefined && !sensitive)
        throw new MhcError(
          403,
          'Bạn không có quyền nhập lý do sức khỏe nhạy cảm.',
          'SENSITIVE_DATA_FORBIDDEN',
        )
      const sessionId = String(request.params.id)
      const session = await database.get<SessionRow>('SELECT * FROM club_sessions WHERE id=?', [
        sessionId,
      ])
      if (!session) throw new MhcError(404, 'Không tìm thấy buổi tập.', 'SESSION_NOT_FOUND')
      const user = await database.get<UserRow>('SELECT * FROM users WHERE employee_id=?', [
        parsed.data.employeeId.toUpperCase(),
      ])
      if (!user) throw new MhcError(404, 'Không tìm thấy nhân viên.', 'USER_NOT_FOUND')
      // Chỉ được điểm danh hội viên ACTIVE thuộc đúng CLB của buổi tập.
      await assertSessionRosterMember(database, session.club_id, user.id)
      const now = nowIso()
      // source do server quyết định; QR cần endpoint riêng có ký/audit.
      const source = 'MANUAL'
      await database.run(
        `INSERT INTO session_attendance
         (id,session_id,user_id,status,reason,recorded_by,recorded_at,source)
         VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(session_id,user_id) DO UPDATE SET
           status=?,reason=COALESCE(?,reason),recorded_by=?,recorded_at=?,source=?`,
        [
          `attendance-${randomUUID()}`,
          sessionId,
          user.id,
          parsed.data.status,
          parsed.data.reason ?? null,
          auth.id,
          now,
          source,
          parsed.data.status,
          parsed.data.reason ?? null,
          auth.id,
          now,
          source,
        ],
      )
      if (parsed.data.status !== 'PRESENT')
        await notify(
          database,
          user.id,
          'Ghi nhận điểm danh buổi rèn luyện',
          `Bạn được ghi nhận ${parsed.data.status === 'ABSENT' ? 'vắng' : 'vắng có phép'} buổi tập.`,
          '/mhc',
          'Xem lịch sử',
        )
      await audit(database, auth.id, 'MHC_ATTENDANCE', 'club_session', sessionId, {
        employeeId: user.employee_id,
        status: parsed.data.status,
      })
      const attendance = await database.get<AttendanceRow>(
        'SELECT * FROM session_attendance WHERE session_id=? AND user_id=?',
        [sessionId, user.id],
      )
      response.json({
        data: attendance
          ? { ...attendance, reason: maskMhcReason(attendance.reason, sensitive) }
          : attendance,
      })
    }),
  )

  app.patch(
    '/api/admin/mhc/attendance/:id',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const auth = getAuth(request)
      const sensitive = canViewSensitive(request)
      const parsed = attendanceUpdate.safeParse(request.body)
      if (!parsed.success)
        throw new MhcError(400, 'Dữ liệu cập nhật không hợp lệ.', 'VALIDATION_ERROR')
      if (parsed.data.reason !== undefined && !sensitive)
        throw new MhcError(
          403,
          'Bạn không có quyền nhập lý do sức khỏe nhạy cảm.',
          'SENSITIVE_DATA_FORBIDDEN',
        )
      const attendanceId = String(request.params.id)
      const record = await database.get<AttendanceRow>(
        'SELECT * FROM session_attendance WHERE id=?',
        [attendanceId],
      )
      if (!record) throw new MhcError(404, 'Không tìm thấy bản ghi điểm danh.', 'NOT_FOUND')
      // Field reason vắng mặt nghĩa là giữ nguyên; chuỗi rỗng mới xóa lý do.
      const updates = ['status=?']
      const params: unknown[] = [parsed.data.status]
      if (parsed.data.reason !== undefined) {
        updates.push('reason=?')
        params.push(parsed.data.reason)
      }
      updates.push('recorded_by=?', 'recorded_at=?')
      params.push(auth.id, nowIso(), attendanceId)
      await database.run(`UPDATE session_attendance SET ${updates.join(',')} WHERE id=?`, params)
      await audit(database, auth.id, 'MHC_UPDATE_ATTENDANCE', 'session_attendance', attendanceId, {
        status: parsed.data.status,
      })
      const updated = await database.get<AttendanceRow>(
        'SELECT * FROM session_attendance WHERE id=?',
        [attendanceId],
      )
      response.json({
        data: updated ? { ...updated, reason: maskMhcReason(updated.reason, sensitive) } : updated,
      })
    }),
  )

  app.get(
    '/api/admin/mhc/absences',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const from = parseDate(request.query.from)
      const to = parseDate(request.query.to)
      const status =
        typeof request.query.status === 'string' && request.query.status
          ? request.query.status
          : undefined
      const [sessionRows, meetingRows] = await Promise.all([
        database.all<AttendanceRow>(
          `SELECT a.*, s.title AS session_title, s.starts_at AS session_starts_at,
                s.ends_at AS session_ends_at, s.club_id AS club_id, c.name AS club_name,
                u.employee_id, u.full_name, u.department, u.company,
                recorder.full_name AS recorded_by_name
           FROM session_attendance a
           JOIN club_sessions s ON s.id=a.session_id
           JOIN clubs c ON c.id=s.club_id
           JOIN users u ON u.id=a.user_id
           LEFT JOIN users recorder ON recorder.id=a.recorded_by
          WHERE a.status IN ('ABSENT','EXCUSED')`,
        ),
        database.all<MeetingAttendanceRow>(
          `SELECT a.*, m.title AS meeting_title, m.starts_at AS meeting_starts_at,
                m.ends_at AS meeting_ends_at,
                u.employee_id, u.full_name, u.department, u.company,
                recorder.full_name AS recorded_by_name
           FROM mhc_meeting_attendance a
           JOIN mhc_meetings m ON m.id=a.meeting_id
           JOIN users u ON u.id=a.user_id
           LEFT JOIN users recorder ON recorder.id=a.recorded_by
          WHERE a.status IN ('ABSENT','EXCUSED')`,
        ),
      ])
      const sensitive = canViewSensitive(request)
      const data = [
        ...sessionRows.map((row) => ({
          id: row.id,
          sessionId: row.session_id,
          sessionTitle: row.session_title ?? '',
          clubId: row.club_id ?? '',
          clubName: row.club_name ?? '',
          startsAt: row.session_starts_at ?? row.recorded_at,
          endsAt: row.session_ends_at ?? row.recorded_at,
          employeeId: row.employee_id ?? '',
          name: row.full_name ?? '',
          department: row.department ?? '',
          company: row.company ?? '',
          status: row.status,
          reason: maskMhcReason(row.reason, sensitive, 'Đã ẩn lý do'),
          recordedAt: row.recorded_at,
          recordedBy: row.recorded_by_name ?? null,
          source: row.source,
          kind: 'SESSION' as const,
        })),
        ...meetingRows.map((row) => ({
          id: row.id,
          sessionId: row.meeting_id,
          sessionTitle: row.meeting_title ?? '',
          clubId: '',
          clubName: 'Hội MHC',
          startsAt: row.meeting_starts_at ?? row.recorded_at,
          endsAt: row.meeting_ends_at ?? row.recorded_at,
          employeeId: row.employee_id ?? '',
          name: row.full_name ?? '',
          department: row.department ?? '',
          company: row.company ?? '',
          status: row.status,
          reason: maskMhcReason(row.reason, sensitive, 'Đã ẩn lý do'),
          recordedAt: row.recorded_at,
          recordedBy: row.recorded_by_name ?? null,
          source: 'MEETING',
          kind: 'MEETING' as const,
          meetingId: row.meeting_id,
        })),
      ]
        .filter((row) => inRange(row.startsAt, from, to))
        .filter((row) => !status || row.status === status)
        .sort(
          (left, right) => new Date(right.startsAt).getTime() - new Date(left.startsAt).getTime(),
        )
      response.json({ data, meta: { canViewSensitive: sensitive } })
    }),
  )

  app.get(
    '/api/admin/mhc/reports',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const year = Number(request.query.year) || new Date().getFullYear()
      const report = await clinicReport(database, year, canViewSensitive(request))
      response.json({ data: report })
    }),
  )

  app.get(
    '/api/admin/mhc/export',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const auth = getAuth(request)
      const sensitive = canViewSensitive(request)
      const year = Number(request.query.year) || new Date().getFullYear()
      const report = await clinicReport(database, year, sensitive)
      const header = [
        'Mã nhân viên',
        'Họ tên',
        'Phòng ban',
        'Công ty',
        'Trạng thái',
        'Ngày gia nhập',
        'Ngày ra hội',
        'Môn thể thao',
        'CLB rèn luyện',
        'Đã tham gia',
        'Vắng',
        'Có phép',
        ...(sensitive ? ['Lý do gia nhập', 'Năm sàng lọc', 'Mức rủi ro', 'Lý do sàng lọc'] : []),
      ]
      const rows = report.members.map((member) => [
        member.employeeId,
        member.name,
        member.department,
        member.company,
        member.status,
        member.joinedAt,
        member.leftAt ?? '',
        member.sport ?? '',
        member.assignment?.clubName ?? '',
        member.attendance.present,
        member.attendance.absent,
        member.attendance.excused,
        ...(sensitive
          ? [
              member.reasonIn ?? '',
              member.screening?.year ?? '',
              member.screening?.riskLevel ?? '',
              member.screening?.reason ?? '',
            ]
          : []),
      ])
      const csv = `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\n')}\n`
      await audit(database, auth.id, 'MHC_EXPORT', 'mhc_report', null, { year, sensitive })
      response.setHeader('Content-Type', 'text/csv; charset=utf-8')
      response.setHeader('Content-Disposition', 'attachment; filename="mhc-report.csv"')
      response.send(csv)
    }),
  )

  app.post(
    '/api/admin/mhc/import',
    requireAuth,
    requireRole(MHC_MANAGER),
    route(async (request, response) => {
      const auth = getAuth(request)
      const parsed = importInput.safeParse(request.body)
      if (!parsed.success)
        throw new MhcError(400, 'Dữ liệu import không hợp lệ.', 'VALIDATION_ERROR')
      const errors: Array<{ row: number; employeeId: string; message: string }> = []
      let imported = 0
      let skipped = 0
      for (const [index, row] of parsed.data.rows.entries()) {
        const user = await database.get<UserRow>('SELECT * FROM users WHERE employee_id=?', [
          row.employeeId.toUpperCase(),
        ])
        if (!user) {
          errors.push({
            row: index + 1,
            employeeId: row.employeeId,
            message: 'Không tìm thấy nhân viên.',
          })
          continue
        }
        const existing = await database.get('SELECT id FROM mhc_members WHERE user_id=?', [user.id])
        if (existing) {
          skipped += 1
          continue
        }
        const club = row.clubId
          ? await database.get<ClubRow>('SELECT * FROM clubs WHERE id=? AND status=?', [
              row.clubId,
              'ACTIVE',
            ])
          : undefined
        if (row.clubId && (!club || !truthy(club.mhc_eligible))) {
          errors.push({ row: index + 1, employeeId: row.employeeId, message: 'CLB không hợp lệ.' })
          continue
        }
        const memberId = `mhc-${randomUUID()}`
        await database.transaction(async (transaction) => {
          await transaction.run(
            `INSERT INTO mhc_members
             (id,user_id,status,joined_at,left_at,reason_in,reason_out,sport,notes,
              screening_year,created_by,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
            [
              memberId,
              user.id,
              'ACTIVE',
              row.joinedAt ?? nowIso(),
              null,
              row.reasonIn ?? null,
              null,
              row.sport ?? null,
              row.notes ?? null,
              row.screeningYear ?? null,
              auth.id,
              nowIso(),
            ],
          )
          await insertScreening(transaction, user.id, auth.id, {
            year: row.screeningYear,
            riskLevel: row.riskLevel,
            reason: row.screeningReason,
          })
          if (club)
            await assignClubToMember(transaction, memberId, user.id, club, auth.id, 'Import CSV')
          await audit(transaction, auth.id, 'MHC_IMPORT_MEMBER', 'mhc_member', memberId, {
            employeeId: user.employee_id,
          })
        })
        imported += 1
      }
      if (imported > 0) await syncMhcStandaloneClubMembers(database)
      response.json({ data: { imported, skipped, errors } })
    }),
  )

  app.get(
    '/api/admin/mhc/audit',
    requireAuth,
    requireRole('ADMIN', MHC_MANAGER),
    route(async (request, response) => {
      const limit = Math.min(Number(request.query.limit) || 50, 200)
      const sensitive = canViewSensitive(request)
      const rows = await database.all<{
        id: string
        action: string
        entity_type: string
        entity_id: string | null
        detail: string | null
        created_at: string
        actor_name: string | null
      }>(
        `SELECT l.*, u.full_name AS actor_name
           FROM audit_logs l LEFT JOIN users u ON u.id=l.actor_id
          WHERE l.action LIKE 'MHC_%'
          ORDER BY l.created_at DESC LIMIT ?`,
        [limit],
      )
      response.json({
        data: rows.map((row) => ({
          ...row,
          detail: maskAuditDetail(row.action, row.detail, sensitive),
        })),
      })
    }),
  )

  app.patch(
    '/api/admin/mhc/clubs/:id',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const auth = getAuth(request)
      const parsed = z.object({ mhcEligible: z.boolean() }).safeParse(request.body)
      if (!parsed.success) throw new MhcError(400, 'Dữ liệu không hợp lệ.', 'VALIDATION_ERROR')
      const clubId = String(request.params.id)
      const club = await database.get<ClubRow>('SELECT * FROM clubs WHERE id=?', [clubId])
      if (!club) throw new MhcError(404, 'Không tìm thấy CLB.', 'CLUB_NOT_FOUND')
      await database.run('UPDATE clubs SET mhc_eligible=? WHERE id=?', [
        parsed.data.mhcEligible,
        clubId,
      ])
      await audit(database, auth.id, 'MHC_UPDATE_CLUB', 'club', clubId, {
        mhcEligible: parsed.data.mhcEligible,
      })
      response.json({ data: { id: clubId, mhcEligible: parsed.data.mhcEligible } })
    }),
  )

  app.get(
    '/api/admin/mhc/meetings',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const from = parseDate(request.query.from)
      const to = parseDate(request.query.to)
      const [meetings, memberCount] = await Promise.all([
        database.all<
          MeetingRow & {
            present_count: number
            absent_count: number
            excused_count: number
          }
        >(
          `SELECT m.*,
                  (SELECT COUNT(*) FROM mhc_meeting_attendance a
                    WHERE a.meeting_id=m.id AND a.status='PRESENT') AS present_count,
                  (SELECT COUNT(*) FROM mhc_meeting_attendance a
                    WHERE a.meeting_id=m.id AND a.status='ABSENT') AS absent_count,
                  (SELECT COUNT(*) FROM mhc_meeting_attendance a
                    WHERE a.meeting_id=m.id AND a.status='EXCUSED') AS excused_count
             FROM mhc_meetings m ORDER BY m.starts_at DESC`,
        ),
        database.get<{ count: number }>(
          "SELECT COUNT(*) AS count FROM mhc_members WHERE status='ACTIVE'",
        ),
      ])
      response.json({
        data: meetings
          .filter((row) => inRange(row.starts_at, from, to))
          .map((row) => ({
            ...mapMeeting(row),
            presentCount: Number(row.present_count ?? 0),
            absentCount: Number(row.absent_count ?? 0),
            excusedCount: Number(row.excused_count ?? 0),
            totalMembers: Number(memberCount?.count ?? 0),
          })),
      })
    }),
  )

  app.post(
    '/api/admin/mhc/meetings',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const auth = getAuth(request)
      const parsed = meetingInput.safeParse(request.body)
      if (!parsed.success)
        throw new MhcError(400, 'Thông tin buổi họp không hợp lệ.', 'VALIDATION_ERROR')
      if (new Date(parsed.data.endsAt) <= new Date(parsed.data.startsAt))
        throw new MhcError(400, 'Giờ kết thúc phải sau giờ bắt đầu.', 'INVALID_DATE_RANGE')
      const id = `meeting-${randomUUID()}`
      await database.run(
        `INSERT INTO mhc_meetings
         (id,title,starts_at,ends_at,location,notes,status,created_by,created_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          id,
          parsed.data.title,
          parsed.data.startsAt,
          parsed.data.endsAt,
          parsed.data.location,
          parsed.data.notes ?? null,
          parsed.data.status,
          auth.id,
          nowIso(),
        ],
      )
      await audit(database, auth.id, 'MHC_MEETING_CREATE', 'mhc_meeting', id, {
        title: parsed.data.title,
        startsAt: parsed.data.startsAt,
      })
      const row = await database.get<MeetingRow>('SELECT * FROM mhc_meetings WHERE id=?', [id])
      response.status(201).json({ data: mapMeeting(row!) })
    }),
  )

  app.patch(
    '/api/admin/mhc/meetings/:id',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const auth = getAuth(request)
      const id = String(request.params.id)
      const meeting = await database.get<MeetingRow>('SELECT * FROM mhc_meetings WHERE id=?', [id])
      if (!meeting) throw new MhcError(404, 'Không tìm thấy buổi họp.', 'MEETING_NOT_FOUND')
      const parsed = meetingUpdate.safeParse(request.body)
      if (!parsed.success)
        throw new MhcError(400, 'Thông tin buổi họp không hợp lệ.', 'VALIDATION_ERROR')
      const startsAt = parsed.data.startsAt ?? meeting.starts_at
      const endsAt = parsed.data.endsAt ?? meeting.ends_at
      if (new Date(endsAt) <= new Date(startsAt))
        throw new MhcError(400, 'Giờ kết thúc phải sau giờ bắt đầu.', 'INVALID_DATE_RANGE')
      const updates: string[] = []
      const params: unknown[] = []
      if (parsed.data.title !== undefined) {
        updates.push('title=?')
        params.push(parsed.data.title)
      }
      if (parsed.data.startsAt !== undefined) {
        updates.push('starts_at=?')
        params.push(parsed.data.startsAt)
      }
      if (parsed.data.endsAt !== undefined) {
        updates.push('ends_at=?')
        params.push(parsed.data.endsAt)
      }
      if (parsed.data.location !== undefined) {
        updates.push('location=?')
        params.push(parsed.data.location)
      }
      if (parsed.data.notes !== undefined) {
        updates.push('notes=?')
        params.push(parsed.data.notes)
      }
      if (parsed.data.status !== undefined) {
        updates.push('status=?')
        params.push(parsed.data.status)
      }
      if (updates.length > 0) {
        params.push(id)
        await database.run(`UPDATE mhc_meetings SET ${updates.join(',')} WHERE id=?`, params)
        await audit(database, auth.id, 'MHC_MEETING_UPDATE', 'mhc_meeting', id, {
          fields: Object.keys(parsed.data),
        })
      }
      const row = await database.get<MeetingRow>('SELECT * FROM mhc_meetings WHERE id=?', [id])
      response.json({ data: mapMeeting(row!) })
    }),
  )

  app.delete(
    '/api/admin/mhc/meetings/:id',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const auth = getAuth(request)
      const id = String(request.params.id)
      const meeting = await database.get<MeetingRow>('SELECT * FROM mhc_meetings WHERE id=?', [id])
      if (!meeting) throw new MhcError(404, 'Không tìm thấy buổi họp.', 'MEETING_NOT_FOUND')
      await database.transaction(async (transaction) => {
        await transaction.run('DELETE FROM mhc_meeting_attendance WHERE meeting_id=?', [id])
        await transaction.run('DELETE FROM mhc_meetings WHERE id=?', [id])
        await audit(transaction, auth.id, 'MHC_MEETING_DELETE', 'mhc_meeting', id, {
          title: meeting.title,
        })
      })
      response.status(204).send()
    }),
  )

  app.get(
    '/api/admin/mhc/meetings/:id/attendance',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const id = String(request.params.id)
      const meeting = await database.get<MeetingRow>('SELECT * FROM mhc_meetings WHERE id=?', [id])
      if (!meeting) throw new MhcError(404, 'Không tìm thấy buổi họp.', 'MEETING_NOT_FOUND')
      const members = await database.all<MemberRow>(
        `SELECT m.*, u.employee_id,u.full_name,u.email,u.department,u.company,
                u.job_title,u.site,u.roles
           FROM mhc_members m JOIN users u ON u.id=m.user_id
          WHERE m.status='ACTIVE' ORDER BY u.full_name`,
      )
      const attendance = await database.all<MeetingAttendanceRow>(
        'SELECT * FROM mhc_meeting_attendance WHERE meeting_id=?',
        [id],
      )
      const byUser = new Map(attendance.map((row) => [row.user_id, row]))
      const sensitive = canViewSensitive(request)
      response.json({
        data: {
          meeting: mapMeeting(meeting),
          data: members.map((member) => {
            const record = byUser.get(member.user_id)
            return {
              userId: member.user_id,
              employeeId: member.employee_id,
              name: member.full_name,
              department: member.department,
              company: member.company,
              status: record?.status ?? null,
              reason: maskMhcReason(record?.reason, sensitive),
              attendanceId: record?.id ?? null,
              recordedAt: record?.recorded_at ?? null,
            }
          }),
        },
      })
    }),
  )

  app.post(
    '/api/admin/mhc/meetings/:id/attendance',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const auth = getAuth(request)
      const sensitive = canViewSensitive(request)
      const id = String(request.params.id)
      const meeting = await database.get<MeetingRow>('SELECT * FROM mhc_meetings WHERE id=?', [id])
      if (!meeting) throw new MhcError(404, 'Không tìm thấy buổi họp.', 'MEETING_NOT_FOUND')
      const parsed = meetingAttendanceInput.safeParse(request.body)
      if (!parsed.success)
        throw new MhcError(400, 'Dữ liệu điểm danh không hợp lệ.', 'VALIDATION_ERROR')
      if (parsed.data.reason !== undefined && !sensitive)
        throw new MhcError(
          403,
          'Bạn không có quyền nhập lý do sức khỏe nhạy cảm.',
          'SENSITIVE_DATA_FORBIDDEN',
        )
      const user = await database.get<UserRow>('SELECT * FROM users WHERE employee_id=?', [
        parsed.data.employeeId,
      ])
      if (!user) throw new MhcError(404, 'Không tìm thấy nhân viên.', 'USER_NOT_FOUND')
      const member = await findActiveMember(database, user.id)
      if (!member)
        throw new MhcError(400, 'Nhân viên không phải hội viên MHC.', 'MHC_MEMBER_REQUIRED')
      const now = nowIso()
      await database.run(
        `INSERT INTO mhc_meeting_attendance
         (id,meeting_id,user_id,status,reason,recorded_by,recorded_at)
         VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(meeting_id,user_id) DO UPDATE SET
           status=excluded.status,reason=COALESCE(excluded.reason,reason),
           recorded_by=excluded.recorded_by,recorded_at=excluded.recorded_at`,
        [
          `meeting-attendance-${randomUUID()}`,
          id,
          user.id,
          parsed.data.status,
          parsed.data.reason ?? null,
          auth.id,
          now,
        ],
      )
      await audit(database, auth.id, 'MHC_MEETING_ATTENDANCE', 'mhc_meeting', id, {
        employeeId: parsed.data.employeeId,
        status: parsed.data.status,
      })
      const record = await database.get<MeetingAttendanceRow>(
        'SELECT * FROM mhc_meeting_attendance WHERE meeting_id=? AND user_id=?',
        [id, user.id],
      )
      response.json({
        data: {
          id: record?.id,
          meetingId: id,
          userId: user.id,
          employeeId: user.employee_id,
          name: user.full_name,
          status: record?.status,
          reason: maskMhcReason(record?.reason, sensitive),
          recordedAt: record?.recorded_at,
        },
      })
    }),
  )

  app.get(
    '/api/admin/mhc/training-logs',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const from = parseDate(request.query.from)
      const to = parseDate(request.query.to)
      const userId =
        typeof request.query.userId === 'string' && request.query.userId
          ? request.query.userId
          : undefined
      const rows = await database.all<TrainingLogRow>(
        `SELECT l.*, u.employee_id, u.full_name, u.department, u.company
           FROM mhc_training_logs l JOIN users u ON u.id=l.user_id
          ORDER BY l.training_date DESC, l.created_at DESC LIMIT 500`,
      )
      response.json({
        data: rows
          .filter((row) => !userId || row.user_id === userId)
          .filter((row) => {
            const value = new Date(`${row.training_date.slice(0, 10)}T00:00:00+07:00`).getTime()
            return inRange(new Date(value).toISOString(), from, to)
          })
          .map(mapTrainingLog),
      })
    }),
  )

  app.post(
    '/api/admin/mhc/sync-mlg',
    requireAuth,
    requireRole(...ADMIN_ROLES),
    route(async (request, response) => {
      const auth = getAuth(request)
      let records: Awaited<ReturnType<typeof fetchMlgMhcMembers>>
      try {
        records = await fetchMlgMhcMembers(database, auth.id)
      } catch (error) {
        if (error instanceof MlgApiError)
          throw new MhcError(error.status, error.message, error.code)
        throw error
      }

      let createdUsers = 0
      let updatedUsers = 0
      let createdMembers = 0
      let updatedMembers = 0
      for (const record of records) {
        const employeeCode = record.employeeCode.toUpperCase()
        let user = await database.get<UserRow>('SELECT * FROM users WHERE employee_id=?', [
          employeeCode,
        ])
        if (!user) {
          const id = `mlg-${employeeCode.toLowerCase()}`
          const fallbackEmail = `${employeeCode.toLowerCase()}@mylan.local`
          const emailOwner = await database.get(
            'SELECT id FROM users WHERE LOWER(email)=LOWER(?)',
            [fallbackEmail],
          )
          const email = emailOwner
            ? `${employeeCode.toLowerCase()}-${Date.now()}@mylan.local`
            : fallbackEmail
          await database.run(
            `INSERT INTO users
             (id,employee_id,full_name,email,department,job_title,site,company,roles,password_hash,
              completed_onboarding,avatar_url,avatar_source)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [
              id,
              employeeCode,
              record.fullName,
              email,
              record.department || 'Chưa cập nhật',
              record.jobTitle || 'Nhân viên',
              'MLG',
              record.company || 'Mỹ Lan Group',
              JSON.stringify(['EMPLOYEE']),
              'external:mlgauth',
              1,
              record.avatarUrl ?? null,
              'MLG',
            ],
          )
          user = await database.get<UserRow>('SELECT * FROM users WHERE id=?', [id])
          createdUsers += 1
        } else {
          const avatarSource = user.avatar_source === 'CUSTOM' ? 'CUSTOM' : 'MLG'
          const avatarUrl =
            avatarSource === 'CUSTOM' ? user.avatar_url : (record.avatarUrl ?? user.avatar_url)
          await database.run(
            `UPDATE users SET full_name=?,department=?,job_title=?,company=?,
                    avatar_url=?,avatar_source=? WHERE id=?`,
            [
              record.fullName,
              record.department || user.department,
              record.jobTitle || user.job_title,
              record.company || user.company,
              avatarUrl,
              avatarSource,
              user.id,
            ],
          )
          updatedUsers += 1
        }
        if (!user) continue

        const status = record.leftAt ? 'LEFT' : 'ACTIVE'
        const existing = await database.get<MemberRow>(
          'SELECT * FROM mhc_members WHERE user_id=?',
          [user.id],
        )
        if (existing) {
          await database.run(
            `UPDATE mhc_members SET status=?,joined_at=?,left_at=?,reason_in=?,reason_out=?,
                    sport=?,notes=?,updated_at=? WHERE id=?`,
            [
              status,
              record.joinedAt ?? existing.joined_at,
              record.leftAt ?? null,
              record.reasonIn ?? existing.reason_in,
              record.reasonOut ?? existing.reason_out,
              record.sport ?? existing.sport,
              record.notes ?? existing.notes,
              nowIso(),
              existing.id,
            ],
          )
          updatedMembers += 1
        } else {
          await database.run(
            `INSERT INTO mhc_members
             (id,user_id,status,joined_at,left_at,reason_in,reason_out,sport,notes,
              screening_year,created_by,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
            [
              `mhc-${randomUUID()}`,
              user.id,
              status,
              record.joinedAt ?? nowIso(),
              record.leftAt ?? null,
              record.reasonIn ?? null,
              record.reasonOut ?? null,
              record.sport ?? null,
              record.notes ?? null,
              new Date().getFullYear(),
              auth.id,
              nowIso(),
            ],
          )
          createdMembers += 1
        }
        // MLG báo đã ra hội: kết thúc assignment và dọn membership MHC như PATCH LEFT.
        if (status === 'LEFT') {
          const memberRow =
            existing ??
            (await database.get<{ id: string }>('SELECT id FROM mhc_members WHERE user_id=?', [
              user.id,
            ]))
          if (memberRow)
            await releaseMhcClub(database, memberRow.id, user.id, record.leftAt ?? nowIso())
        }
      }

      const realCodes = new Set(records.map((record) => record.employeeCode.toUpperCase()))
      const localMembers = await database.all<MemberRow>(
        `SELECT m.*, u.employee_id,u.full_name,u.email,u.department,u.company,
                u.job_title,u.site,u.roles
           FROM mhc_members m JOIN users u ON u.id=m.user_id`,
      )
      const notInMlg = localMembers
        .filter((member) => !realCodes.has(member.employee_id.toUpperCase()))
        .map((member) => member.employee_id)
        .sort()
      await syncMhcStandaloneClubMembers(database)
      await audit(database, auth.id, 'MHC_SYNC_MLG', 'mhc_member', null, {
        fetched: records.length,
        createdUsers,
        updatedUsers,
        createdMembers,
        updatedMembers,
        notInMlg,
      })
      response.json({
        data: {
          fetched: records.length,
          createdUsers,
          updatedUsers,
          createdMembers,
          updatedMembers,
          notInMlg,
        },
      })
    }),
  )
}
