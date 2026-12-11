export type ClubCategory = 'SPORT' | 'LEARNING' | 'ART' | 'LIFESTYLE' | 'VOLUNTEER'
export type ClubMemberRole = 'LEADER' | 'DEPUTY' | 'MEMBER'

export interface ClubItem {
  id: string
  name: string
  tagline: string
  description: string
  category: ClubCategory
  memberCount: number
  meetingSchedule: string | null
  location: string | null
  leaderName: string
  leaderUserId?: string | null
  isJoined: boolean
  myClubRole?: ClubMemberRole | null
  joinRequestStatus?: 'PENDING' | null
  joinRequestId?: string | null
  pendingRequestCount?: number
  tags: string[]
  imageUrl: string
  logoUrl?: string | null
  visibility?: 'PUBLIC' | 'PRIVATE'
  /** CLB đủ điều kiện để hội viên MHC chọn làm CLB rèn luyện chính thức. */
  mhcEligible: boolean
}

export interface ClubCommitteePerson {
  userId: string | null
  employeeId: string | null
  name: string
  department: string | null
}

export interface ClubDetailSession {
  id: string
  title: string
  startsAt: string
  endsAt: string
  location: string
  topic: string | null
  coach: string | null
  mhcRequired: boolean
  status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED'
  myAttendanceStatus: 'PRESENT' | 'ABSENT' | 'EXCUSED' | null
}

export interface ClubDetailMember {
  userId: string
  employeeId: string
  name: string
  department: string
  company: string
  clubRole: ClubMemberRole
  source: 'CLUB' | 'MHC'
}

export interface ClubPendingJoinRequest {
  id: string
  userId: string
  employeeId: string
  name: string
  department: string
  company: string
  note: string | null
  status: string
  createdAt: string
}

export interface ClubDetailsData {
  canViewInternal: boolean
  canManage: boolean
  canAppointDeputy: boolean
  isMhcClub?: boolean
  isMhcMandatory?: boolean
  committee: {
    leader: ClubCommitteePerson | null
    deputies: ClubCommitteePerson[]
  }
  sessions: ClubDetailSession[]
  members: ClubDetailMember[]
  pendingRequests: ClubPendingJoinRequest[]
}
