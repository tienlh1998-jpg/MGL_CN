import { CLUBS } from '@/features/clubs/mock-clubs-data'
import { clubService } from '@/features/clubs/club-service'
import { apiRequest, isApiMode } from '@/lib/api-client'
import type {
  MhcAssignment,
  MhcAttendanceStatus,
  MhcAttendanceSummary,
  MhcEligibleClub,
  MhcMe,
  MhcMeeting,
  MhcMemberProfile,
  MhcRecentAttendance,
  MhcSession,
  MhcScreening,
  MhcTrainingLog,
  MhcTrainingLogInput,
  MhcTrainingSummary,
} from './mhc-types'
import {
  MOCK_EXTRA_CLUBS,
  activeMockAssignment,
  findMockUser,
  findMockUserById,
  latestMockScreening,
  loadClubEligibility,
  loadMockAssignments,
  loadMockAttendance,
  loadMockMeetingAttendance,
  loadMockMeetings,
  loadMockMembers,
  loadMockSessions,
  loadMockTrainingLogs,
  saveMockAssignments,
  saveMockAttendance,
  saveMockMeetingAttendance,
  saveMockTrainingLogs,
} from './mhc-mock-data'

function summaryFor(userId: string): MhcAttendanceSummary {
  const result = { present: 0, absent: 0, excused: 0 }
  for (const record of loadMockAttendance()) {
    if (record.userId !== userId) continue
    if (record.status === 'PRESENT') result.present += 1
    if (record.status === 'ABSENT') result.absent += 1
    if (record.status === 'EXCUSED') result.excused += 1
  }
  const total = result.present + result.absent + result.excused
  return {
    ...result,
    total,
    rate: total ? Math.round((result.present / total) * 1000) / 10 : 0,
  }
}

export function getMockEligibleClubs(): MhcEligibleClub[] {
  const overrides = loadClubEligibility()
  const base = CLUBS.map((club) => ({
    id: club.id,
    name: club.name,
    category: club.category,
    description: club.description,
    memberCount: club.memberCount,
    mhcEligible: overrides[club.id] ?? club.mhcEligible,
  }))
  const extras = MOCK_EXTRA_CLUBS.map((club) => ({
    ...club,
    mhcEligible: overrides[club.id] ?? club.mhcEligible,
  }))
  return [...base, ...extras]
    .filter((club) => club.mhcEligible)
    .map(({ mhcEligible: _eligible, ...club }) => club)
}

function mockAssignment(memberId: string): MhcAssignment | null {
  const assignment = activeMockAssignment(memberId)
  if (!assignment) return null
  return {
    id: assignment.id,
    clubId: assignment.clubId,
    clubName: assignment.clubName,
    category: assignment.category,
    startedAt: assignment.startedAt,
    endedAt: assignment.endedAt,
    reason: assignment.reason,
  }
}

function mockScreening(userId: string): MhcScreening | null {
  const screening = latestMockScreening(userId)
  if (!screening) return null
  return {
    id: screening.id,
    year: screening.year,
    riskLevel: screening.riskLevel,
    eligible: screening.eligible,
    reason: screening.reason,
    screenedAt: screening.screenedAt,
  }
}

function toSession(
  session: ReturnType<typeof loadMockSessions>[number],
  userId: string,
): MhcSession {
  const attendance = loadMockAttendance().find(
    (record) => record.sessionId === session.id && record.userId === userId,
  )
  return {
    id: session.id,
    clubId: session.clubId,
    clubName: session.clubName,
    category: session.category,
    title: session.title,
    startsAt: session.startsAt,
    endsAt: session.endsAt,
    location: session.location,
    topic: session.topic,
    coach: session.coach,
    mhcRequired: session.mhcRequired,
    status: session.status,
    attendanceStatus: attendance?.status ?? null,
    attendanceReason: attendance?.reason ?? null,
  }
}

function toMeeting(
  meeting: ReturnType<typeof loadMockMeetings>[number],
  userId: string,
): MhcMeeting {
  const attendance = loadMockMeetingAttendance().find(
    (record) => record.meetingId === meeting.id && record.userId === userId,
  )
  return {
    id: meeting.id,
    title: meeting.title,
    startsAt: meeting.startsAt,
    endsAt: meeting.endsAt,
    location: meeting.location,
    notes: meeting.notes,
    status: meeting.status,
    attendanceStatus: attendance?.status ?? null,
    attendanceReason: attendance?.reason ?? null,
  }
}

function toTrainingLog(log: ReturnType<typeof loadMockTrainingLogs>[number]): MhcTrainingLog {
  const user = findMockUserById(log.userId)
  return {
    id: log.id,
    userId: log.userId,
    employeeId: user?.employeeId ?? '',
    fullName: user?.name ?? '',
    department: user?.department ?? '',
    company: user?.company ?? '',
    trainingDate: log.trainingDate,
    durationMinutes: log.durationMinutes,
    activity: log.activity,
    location: log.location,
    notes: log.notes,
    source: log.source,
    createdAt: log.createdAt,
  }
}

export function getMockMhcMeetings(employeeId: string, from?: string, to?: string): MhcMeeting[] {
  const user = findMockUser(employeeId)
  if (!user) return []
  const member = loadMockMembers().find((item) => item.userId === user.id)
  if (!member || member.status !== 'ACTIVE') return []
  const fromTime = from ? new Date(from).getTime() : undefined
  const toTime = to ? new Date(to).getTime() : undefined
  return loadMockMeetings()
    .filter((meeting) => meeting.status !== 'CANCELLED')
    .filter((meeting) => {
      const value = new Date(meeting.startsAt).getTime()
      if (fromTime !== undefined && value < fromTime) return false
      if (toTime !== undefined && value > toTime) return false
      return true
    })
    .sort((left, right) => left.startsAt.localeCompare(right.startsAt))
    .map((meeting) => toMeeting(meeting, user.id))
}

export function getMockMhcTrainingLogs(
  employeeId: string,
  from?: string,
  to?: string,
): MhcTrainingLog[] {
  const user = findMockUser(employeeId)
  if (!user) return []
  const fromTime = from ? new Date(from).getTime() : undefined
  const toTime = to ? new Date(to).getTime() : undefined
  return loadMockTrainingLogs()
    .filter((log) => log.userId === user.id)
    .filter((log) => {
      const value = new Date(`${log.trainingDate}T00:00:00`).getTime()
      if (fromTime !== undefined && value < fromTime) return false
      if (toTime !== undefined && value > toTime) return false
      return true
    })
    .sort((left, right) => right.trainingDate.localeCompare(left.trainingDate))
    .map(toTrainingLog)
}

function mockTrainingSummary(userId: string): MhcTrainingSummary {
  const since = Date.now() - 7 * 24 * 60 * 60 * 1000
  const sessions = loadMockSessions()
  const clubSessionsAttended = loadMockAttendance().filter((record) => {
    if (record.userId !== userId || record.status !== 'PRESENT') return false
    const session = sessions.find((item) => item.id === record.sessionId)
    return session ? new Date(session.startsAt).getTime() >= since : false
  }).length
  const meetings = loadMockMeetings()
  const meetingsAttended = loadMockMeetingAttendance().filter((record) => {
    if (record.userId !== userId || record.status !== 'PRESENT') return false
    const meeting = meetings.find((item) => item.id === record.meetingId)
    return meeting ? new Date(meeting.startsAt).getTime() >= since : false
  }).length
  const extra = loadMockTrainingLogs().filter(
    (log) => log.userId === userId && new Date(`${log.trainingDate}T00:00:00`).getTime() >= since,
  )
  return {
    clubSessionsAttended,
    meetingsAttended,
    extraSessions: extra.length,
    extraMinutes: extra.reduce((total, log) => total + log.durationMinutes, 0),
  }
}

export function getMockMhcMe(employeeId: string): MhcMe {
  const user = findMockUser(employeeId)
  if (!user) return emptyMe()
  const member = loadMockMembers().find((item) => item.userId === user.id)
  if (!member) return emptyMe()
  const assignment = mockAssignment(member.id)
  const attendance = loadMockAttendance()
  const recent = attendance
    .filter((record) => record.userId === user.id)
    .map((record) => {
      const session = loadMockSessions().find((item) => item.id === record.sessionId)
      return {
        id: record.id,
        sessionId: record.sessionId,
        sessionTitle: session?.title ?? '',
        clubName: session?.clubName ?? '',
        startsAt: session?.startsAt ?? record.recordedAt,
        endsAt: session?.endsAt ?? record.recordedAt,
        status: record.status,
        reason: record.reason,
        source: record.source,
      } satisfies MhcRecentAttendance
    })
    .sort((left, right) => right.startsAt.localeCompare(left.startsAt))
    .slice(0, 12)
  const now = Date.now()
  const upcomingSessions = assignment
    ? loadMockSessions()
        .filter(
          (session) =>
            session.clubId === assignment.clubId &&
            session.status === 'SCHEDULED' &&
            new Date(session.startsAt).getTime() >= now - 24 * 60 * 60 * 1000,
        )
        .sort((left, right) => left.startsAt.localeCompare(right.startsAt))
        .slice(0, 12)
        .map((session) => toSession(session, user.id))
    : []
  const upcomingMeetings = loadMockMeetings()
    .filter(
      (meeting) =>
        meeting.status !== 'CANCELLED' &&
        new Date(meeting.startsAt).getTime() >= now - 24 * 60 * 60 * 1000,
    )
    .sort((left, right) => left.startsAt.localeCompare(right.startsAt))
    .slice(0, 12)
    .map((meeting) => toMeeting(meeting, user.id))
  const recentTrainingLogs = getMockMhcTrainingLogs(user.employeeId).slice(0, 12)
  const summary = summaryFor(user.id)
  const profile: MhcMemberProfile = {
    id: member.id,
    userId: user.id,
    employeeId: user.employeeId,
    name: user.name,
    email: user.email,
    department: user.department,
    company: user.company,
    jobTitle: user.jobTitle,
    status: member.status,
    joinedAt: member.joinedAt,
    leftAt: member.leftAt,
    reasonIn: member.reasonIn,
    reasonOut: member.reasonOut,
    sport: member.sport,
    notes: member.notes,
    screeningYear: member.screeningYear,
    sensitiveMasked: false,
  }
  return {
    isMember: member.status === 'ACTIVE',
    member: profile,
    screening: mockScreening(user.id),
    assignment,
    requiredSelection: member.status === 'ACTIVE' && !assignment,
    eligibleClubs: getMockEligibleClubs(),
    upcomingSessions,
    upcomingMeetings,
    recentAttendance: recent,
    recentTrainingLogs,
    attendanceSummary: summary,
    trainingSummary: mockTrainingSummary(user.id),
    points: summary.present * 10,
  }
}

function emptyMe(): MhcMe {
  return {
    isMember: false,
    member: null,
    screening: null,
    assignment: null,
    requiredSelection: false,
    eligibleClubs: getMockEligibleClubs(),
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
  }
}

export function getMockClubSessions(employeeId: string, from?: string, to?: string): MhcSession[] {
  const user = findMockUser(employeeId)
  if (!user) return []
  const member = loadMockMembers().find((item) => item.userId === user.id)
  const assignment = member ? activeMockAssignment(member.id) : undefined
  const joinedClubIds = new Set(CLUBS.filter((club) => club.isJoined).map((club) => club.id))
  if (assignment) joinedClubIds.add(assignment.clubId)
  const fromTime = from ? new Date(from).getTime() : undefined
  const toTime = to ? new Date(to).getTime() : undefined
  return loadMockSessions()
    .filter((session) => joinedClubIds.has(session.clubId))
    .filter((session) => {
      const value = new Date(session.startsAt).getTime()
      if (fromTime !== undefined && value < fromTime) return false
      if (toTime !== undefined && value > toTime) return false
      return true
    })
    .sort((left, right) => left.startsAt.localeCompare(right.startsAt))
    .map((session) => toSession(session, user.id))
}

export async function getMhcMe(employeeId: string): Promise<MhcMe> {
  if (!isApiMode()) return getMockMhcMe(employeeId)
  const response = await apiRequest<{ data: MhcMe }>('/mhc/me')
  return response.data
}

export async function assignMhcClub(
  employeeId: string,
  clubId: string,
  reason?: string,
): Promise<MhcAssignment> {
  if (isApiMode()) {
    const response = await apiRequest<{ data: MhcAssignment }>('/mhc/assign-club', {
      method: 'POST',
      body: JSON.stringify({ clubId, reason }),
    })
    return response.data
  }
  const user = findMockUser(employeeId)
  if (!user) throw new Error('Không tìm thấy hồ sơ nhân viên.')
  const members = loadMockMembers()
  const member = members.find((item) => item.userId === user.id)
  if (!member || member.status !== 'ACTIVE')
    throw new Error('Chỉ hội viên MHC đang hoạt động mới cần chọn CLB.')
  const club = getMockEligibleClubs().find((item) => item.id === clubId)
  if (!club) throw new Error('CLB này không nằm trong danh sách rèn luyện MHC.')
  const assignments = loadMockAssignments()
  const current = assignments.find(
    (assignment) => assignment.memberId === member.id && !assignment.endedAt,
  )
  if (current?.clubId === clubId) {
    return {
      id: current.id,
      clubId: current.clubId,
      clubName: current.clubName,
      category: current.category,
      startedAt: current.startedAt,
      endedAt: current.endedAt,
      reason: current.reason,
    }
  }
  const now = new Date().toISOString()
  const next = assignments.map((assignment) =>
    assignment.memberId === member.id && !assignment.endedAt
      ? { ...assignment, endedAt: now }
      : assignment,
  )
  const created = {
    id: `mhc-assignment-${Date.now()}`,
    memberId: member.id,
    clubId: club.id,
    clubName: club.name,
    category: club.category,
    startedAt: now,
    endedAt: null,
    reason: reason ?? null,
  }
  saveMockAssignments([...next, created])
  const clubItem = await clubService.getClub(clubId)
  if (clubItem && !clubItem.isJoined) await clubService.requestJoin(clubId)
  return {
    id: created.id,
    clubId: created.clubId,
    clubName: created.clubName,
    category: created.category,
    startedAt: created.startedAt,
    endedAt: created.endedAt,
    reason: created.reason,
  }
}

export async function reportMhcAbsence(
  employeeId: string,
  sessionId: string,
  reason: string,
): Promise<void> {
  if (isApiMode()) {
    await apiRequest(`/mhc/sessions/${sessionId}/absence`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    })
    return
  }
  const user = findMockUser(employeeId)
  if (!user) throw new Error('Không tìm thấy hồ sơ nhân viên.')
  const member = loadMockMembers().find((item) => item.userId === user.id)
  if (!member || member.status !== 'ACTIVE')
    throw new Error('Bạn không phải hội viên MHC đang hoạt động.')
  const assignment = activeMockAssignment(member.id)
  const session = loadMockSessions().find((item) => item.id === sessionId)
  if (!session) throw new Error('Không tìm thấy buổi tập.')
  if (!assignment || assignment.clubId !== session.clubId)
    throw new Error('Buổi tập này không thuộc CLB rèn luyện của bạn.')
  if (session.status === 'CANCELLED') throw new Error('Buổi tập đã bị hủy.')
  const records = loadMockAttendance()
  const existing = records.find(
    (record) => record.sessionId === sessionId && record.userId === user.id,
  )
  if (existing?.status === 'PRESENT')
    throw new Error('Bạn đã được điểm danh có mặt, không thể báo vắng.')
  const next = existing
    ? records.map((record) =>
        record.id === existing.id
          ? {
              ...record,
              status: 'EXCUSED' as const,
              reason,
              recordedAt: new Date().toISOString(),
              source: 'SELF',
            }
          : record,
      )
    : [
        ...records,
        {
          id: `attendance-${Date.now()}`,
          sessionId,
          userId: user.id,
          status: 'EXCUSED' as const,
          reason,
          recordedAt: new Date().toISOString(),
          source: 'SELF',
          recordedBy: user.id,
        },
      ]
  saveMockAttendance(next)
}

export async function getMhcMeetings(
  employeeId: string,
  from?: string,
  to?: string,
): Promise<MhcMeeting[]> {
  if (!isApiMode()) return getMockMhcMeetings(employeeId, from, to)
  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  const suffix = params.toString() ? `?${params.toString()}` : ''
  const response = await apiRequest<{ data: MhcMeeting[] }>(`/mhc/meetings${suffix}`)
  return response.data
}

export async function reportMhcMeetingAbsence(
  employeeId: string,
  meetingId: string,
  reason: string,
): Promise<void> {
  if (isApiMode()) {
    await apiRequest(`/mhc/meetings/${meetingId}/absence`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    })
    return
  }
  const user = findMockUser(employeeId)
  if (!user) throw new Error('Không tìm thấy hồ sơ nhân viên.')
  const member = loadMockMembers().find((item) => item.userId === user.id)
  if (!member || member.status !== 'ACTIVE')
    throw new Error('Bạn không phải hội viên MHC đang hoạt động.')
  const meeting = loadMockMeetings().find((item) => item.id === meetingId)
  if (!meeting) throw new Error('Không tìm thấy buổi họp.')
  if (meeting.status === 'CANCELLED') throw new Error('Buổi họp đã bị hủy.')
  const records = loadMockMeetingAttendance()
  const existing = records.find(
    (record) => record.meetingId === meetingId && record.userId === user.id,
  )
  if (existing?.status === 'PRESENT')
    throw new Error('Bạn đã được điểm danh có mặt, không thể báo vắng.')
  const next = existing
    ? records.map((record) =>
        record.id === existing.id
          ? {
              ...record,
              status: 'EXCUSED' as const,
              reason,
              recordedAt: new Date().toISOString(),
              recordedBy: user.id,
            }
          : record,
      )
    : [
        ...records,
        {
          id: `meeting-attendance-${Date.now()}`,
          meetingId,
          userId: user.id,
          status: 'EXCUSED' as const,
          reason,
          recordedAt: new Date().toISOString(),
          recordedBy: user.id,
        },
      ]
  saveMockMeetingAttendance(next)
}

export async function getMhcTrainingLogs(
  employeeId: string,
  from?: string,
  to?: string,
): Promise<MhcTrainingLog[]> {
  if (!isApiMode()) return getMockMhcTrainingLogs(employeeId, from, to)
  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  const suffix = params.toString() ? `?${params.toString()}` : ''
  const response = await apiRequest<{ data: MhcTrainingLog[] }>(`/mhc/training-logs${suffix}`)
  return response.data
}

export async function createMhcTrainingLog(
  employeeId: string,
  input: MhcTrainingLogInput,
): Promise<MhcTrainingLog> {
  if (isApiMode()) {
    const response = await apiRequest<{ data: MhcTrainingLog }>('/mhc/training-logs', {
      method: 'POST',
      body: JSON.stringify(input),
    })
    return response.data
  }
  const user = findMockUser(employeeId)
  if (!user) throw new Error('Không tìm thấy hồ sơ nhân viên.')
  const member = loadMockMembers().find((item) => item.userId === user.id)
  if (!member || member.status !== 'ACTIVE')
    throw new Error('Chỉ hội viên MHC đang hoạt động mới ghi nhận tập ngoài CLB.')
  const log = {
    id: `training-log-${Date.now()}`,
    userId: user.id,
    trainingDate: input.trainingDate.slice(0, 10),
    durationMinutes: input.durationMinutes,
    activity: input.activity,
    location: input.location ?? null,
    notes: input.notes ?? null,
    source: 'SELF',
    createdAt: new Date().toISOString(),
  }
  saveMockTrainingLogs([...loadMockTrainingLogs(), log])
  return toTrainingLog(log)
}

export async function deleteMhcTrainingLog(employeeId: string, id: string): Promise<void> {
  if (isApiMode()) {
    await apiRequest(`/mhc/training-logs/${id}`, { method: 'DELETE' })
    return
  }
  const user = findMockUser(employeeId)
  if (!user) throw new Error('Không tìm thấy hồ sơ nhân viên.')
  const logs = loadMockTrainingLogs()
  const existing = logs.find((log) => log.id === id && log.userId === user.id)
  if (!existing) throw new Error('Không tìm thấy buổi tập.')
  saveMockTrainingLogs(logs.filter((log) => log.id !== id))
}

export async function getClubSessions(
  employeeId: string,
  from?: string,
  to?: string,
): Promise<MhcSession[]> {
  if (!isApiMode()) return getMockClubSessions(employeeId, from, to)
  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  const suffix = params.toString() ? `?${params.toString()}` : ''
  const response = await apiRequest<{ data: MhcSession[] }>(`/clubs/sessions${suffix}`)
  return response.data
}

export function attendanceStatusLabel(status: MhcAttendanceStatus) {
  if (status === 'PRESENT') return 'Có mặt'
  if (status === 'ABSENT') return 'Vắng'
  return 'Vắng có phép'
}
