import { useState } from 'react'
import {
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronLeft,
  ClipboardCheck,
  Clock,
  Copy,
  Globe,
  HeartPulse,
  Image as ImageIcon,
  Link2,
  Lock,
  MapPin,
  MessageSquare,
  Newspaper,
  Pencil,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
  ZoomIn,
} from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { ErrorState } from '@/components/ui/ErrorState'
import { ImageLightbox, type LightboxImage } from '@/components/ui/ImageLightbox'
import { ImageUploadField } from '@/components/ui/ImageUploadField'
import { Skeleton } from '@/components/ui/Skeleton'
import { useToast } from '@/components/ui/toast-context'
import { useAuth } from '@/features/auth/AuthContext'
import { useDirectChatUsers, useStartDirectThread } from '@/features/chat/chat-query'
import { ClubLeaderAttendanceDialog } from '@/features/club-leader/ClubLeaderAttendanceDialog'
import { ClubLeaderSessionDialog } from '@/features/club-leader/ClubLeaderSessionDialog'
import {
  useAddMyClubMember,
  useDeleteMyClubSession,
  useGenerateMyClubInviteLink,
  useReviewClubJoinRequest,
  useUpdateClubMemberRole,
  useUpdateMyClubBranding,
  useUpdateMyClubVisibility,
} from '@/features/club-leader/club-leader-query'
import type { LeaderSession } from '@/features/club-leader/club-leader-types'
import {
  useCancelClubJoinRequest,
  useClub,
  useClubDetails,
  useJoinClub,
  useLeaveClub,
} from '@/features/clubs/club-query'
import type { ClubCategory } from '@/features/clubs/club-types'
import { CLUB_CATEGORY_LABELS } from '@/features/clubs/mock-clubs-data'
import { CommunityPostCard } from '@/features/community/CommunityPostCard'
import { useCommunityActions, useCommunityPosts } from '@/features/community/community-query'
import { formatFullDate, formatTimeRange } from '@/features/events/event-format'
import { MhcPage } from '@/features/mhc/MhcPage'
import { cn } from '@/lib/cn'

type ClubDetailTab = 'feed' | 'mhc' | 'sessions' | 'members' | 'settings'

const CLUB_HIGHLIGHTS_BY_CATEGORY: Record<ClubCategory, [string, string, string]> = {
  SPORT: ['Rèn luyện thể lực', 'Tinh thần đồng đội', 'Giao lưu & Thi đấu'],
  LEARNING: ['Chia sẻ tri thức', 'Phát triển kỹ năng', 'Kết nối chuyên môn'],
  ART: ['Sáng tạo nghệ thuật', 'Lưu giữ khoảnh khắc', 'Cộng đồng đam mê'],
  LIFESTYLE: ['Cân bằng cuộc sống', 'Chia sẻ cởi mở', 'Gắn kết đồng nghiệp'],
  VOLUNTEER: ['Lan tỏa yêu thương', 'Chung tay vì cộng đồng', 'Hành động bền vững'],
}

export function ClubDetailPage() {
  const { clubId } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user } = useAuth()
  const { toast } = useToast()

  const rawTab = searchParams.get('tab')
  const activeTab: ClubDetailTab =
    rawTab === 'mhc' || rawTab === 'sessions' || rawTab === 'members' || rawTab === 'settings'
      ? rawTab
      : 'feed'

  const setActiveTab = (next: ClubDetailTab) => {
    const params = new URLSearchParams(searchParams)
    if (next === 'feed') params.delete('tab')
    else params.set('tab', next)
    setSearchParams(params, { replace: true })
  }

  const startDirectMutation = useStartDirectThread()
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null)
  const [showJoinForm, setShowJoinForm] = useState(false)
  const [joinNote, setJoinNote] = useState('')
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({})

  // Management dialogs (for Trưởng / Phó CLB & Admin)
  const [sessionDialogOpen, setSessionDialogOpen] = useState(false)
  const [editingSession, setEditingSession] = useState<LeaderSession | null>(null)
  const [attendanceSession, setAttendanceSession] = useState<LeaderSession | null>(null)
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false)
  const [inviteSearch, setInviteSearch] = useState('')
  const [inviteUrl, setInviteUrl] = useState('')
  const [draftImageUrl, setDraftImageUrl] = useState<string | null | undefined>(undefined)
  const [draftLogoUrl, setDraftLogoUrl] = useState<string | null | undefined>(undefined)

  const clubQuery = useClub(clubId)
  const detailsQuery = useClubDetails(clubId)
  const joinClub = useJoinClub()
  const cancelJoinRequest = useCancelClubJoinRequest()
  const leaveClub = useLeaveClub()
  const isMembershipPending =
    joinClub.isPending || cancelJoinRequest.isPending || leaveClub.isPending
  const reviewMutation = useReviewClubJoinRequest(clubId ?? '')
  const roleMutation = useUpdateClubMemberRole(clubId ?? '')
  const deleteSessionMutation = useDeleteMyClubSession(clubId ?? '')
  const updateVisibilityMutation = useUpdateMyClubVisibility(clubId ?? '')
  const updateBrandingMutation = useUpdateMyClubBranding(clubId ?? '')
  const addMemberMutation = useAddMyClubMember(clubId ?? '')
  const generateInviteLinkMutation = useGenerateMyClubInviteLink(clubId ?? '')
  const inviteUsersQuery = useDirectChatUsers(inviteSearch, inviteDialogOpen)
  const postsQuery = useCommunityPosts()
  const communityActions = useCommunityActions()

  if (clubQuery.isLoading)
    return (
      <div role="status" aria-label="Đang tải chi tiết câu lạc bộ" className="space-y-5">
        <Skeleton className="h-72 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    )
  if (clubQuery.isError)
    return (
      <ErrorState
        title="Không tải được câu lạc bộ"
        description="Vui lòng thử lại sau."
        onRetry={() => void clubQuery.refetch()}
      />
    )
  if (!clubQuery.data)
    return (
      <ErrorState
        title="Không tìm thấy câu lạc bộ"
        description="Câu lạc bộ có thể đã ngừng hoạt động hoặc đường dẫn không đúng."
        action={
          <Link
            to="/clubs"
            className="inline-flex min-h-11 items-center rounded-lg bg-primary px-5 text-sm font-bold text-white"
          >
            Quay lại danh sách CLB
          </Link>
        }
      />
    )
  if (!user) return null

  const club = clubQuery.data
  const details = detailsQuery.data
  const isMhcClub = club.id === 'club-mhc' || Boolean(details?.isMhcClub)
  const clubPosts = postsQuery.data?.filter((post) => post.clubId === club.id) ?? []
  const isLeader = club.myClubRole === 'LEADER' || club.leaderUserId === user.id
  const isDeputy = club.myClubRole === 'DEPUTY'
  const isAdmin = user.roles.includes('ADMIN')
  const canViewInternal = Boolean(details?.canViewInternal || club.isJoined || isLeader)
  const canManage = Boolean(details?.canManage || isLeader || isDeputy || isAdmin)
  const canEditBranding = isLeader || isDeputy || isAdmin
  const canAppointDeputy = Boolean(details?.canAppointDeputy)
  const pendingCount = details?.pendingRequests.length ?? club.pendingRequestCount ?? 0
  const highlights =
    CLUB_HIGHLIGHTS_BY_CATEGORY[club.category] ?? CLUB_HIGHLIGHTS_BY_CATEGORY.LIFESTYLE
  const isPendingRequest = !club.isJoined && club.joinRequestStatus === 'PENDING'
  const effectiveTab: ClubDetailTab =
    (activeTab === 'settings' && !canManage) || (activeTab === 'mhc' && !isMhcClub)
      ? 'feed'
      : activeTab

  const currentCoverValue = draftImageUrl !== undefined ? draftImageUrl : club.imageUrl
  const currentLogoValue = draftLogoUrl !== undefined ? draftLogoUrl : (club.logoUrl ?? null)
  const memberUserIds = new Set((details?.members ?? []).map((m) => m.userId))

  const handleSubmitJoinRequest = () => {
    joinClub.mutate(
      { id: club.id, note: joinNote.trim() || undefined },
      {
        onSuccess: (updated) => {
          setShowJoinForm(false)
          setJoinNote('')
          toast(
            updated.isJoined
              ? `Đã tham gia ${updated.name}.`
              : `Đã gửi yêu cầu tham gia ${updated.name}. Ban chủ nhiệm CLB sẽ xem xét và duyệt sớm.`,
            { variant: 'success' },
          )
        },
        onError: (err) =>
          toast(err instanceof Error ? err.message : 'Không thể gửi yêu cầu tham gia.', {
            variant: 'error',
          }),
      },
    )
  }

  const handleLeaveClub = () => {
    if (!window.confirm(`Bạn chắc chắn muốn rời ${club.name}? Bạn sẽ mất quyền xem bảng tin nội bộ của CLB.`))
      return
    leaveClub.mutate(club.id, {
      onSuccess: (updated) => toast(`Đã rời ${updated.name}.`, { variant: 'info' }),
      onError: (err) =>
        toast(err instanceof Error ? err.message : 'Không thể rời câu lạc bộ.', {
          variant: 'error',
        }),
    })
  }

  const handleCancelJoinRequest = () => {
    cancelJoinRequest.mutate(club.id, {
      onSuccess: (updated) => toast(`Đã hủy yêu cầu xin gia nhập ${updated.name}.`, { variant: 'info' }),
      onError: (err) =>
        toast(err instanceof Error ? err.message : 'Không thể hủy yêu cầu.', {
          variant: 'error',
        }),
    })
  }

  const handleToggleVisibility = () => {
    const next: 'PUBLIC' | 'PRIVATE' = club.visibility === 'PRIVATE' ? 'PUBLIC' : 'PRIVATE'
    updateVisibilityMutation.mutate(next, {
      onSuccess: () => {
        toast(
          next === 'PRIVATE'
            ? `Đã chuyển ${club.name} sang chế độ Riêng tư (chỉ thành viên trong nhóm thấy).`
            : `Đã chuyển ${club.name} sang chế độ Công khai (hiển thị với toàn thể nhân viên).`,
          { variant: 'success' },
        )
      },
      onError: (err) =>
        toast(err instanceof Error ? err.message : 'Không thể đổi chế độ hiển thị.', {
          variant: 'error',
        }),
    })
  }

  const handleGenerateInviteLink = () => {
    generateInviteLinkMutation.mutate(undefined, {
      onSuccess: (res) => {
        const fullUrl = `${window.location.origin}/clubs/invite/${res.inviteCode}`
        setInviteUrl(fullUrl)
        toast('Đã tạo / làm mới link mời tham gia CLB.', { variant: 'success' })
      },
      onError: (err) =>
        toast(err instanceof Error ? err.message : 'Không thể tạo link mời.', {
          variant: 'error',
        }),
    })
  }

  const handleCopyInviteLink = () => {
    if (!inviteUrl) return
    void navigator.clipboard.writeText(inviteUrl).then(() => {
      toast('Đã sao chép link mời CLB!', { variant: 'success' })
    })
  }

  const handleSaveBranding = () => {
    updateBrandingMutation.mutate(
      {
        imageUrl: currentCoverValue,
        logoUrl: currentLogoValue,
      },
      {
        onSuccess: () => {
          setDraftImageUrl(undefined)
          setDraftLogoUrl(undefined)
          toast('Đã cập nhật ảnh bìa và logo CLB.', { variant: 'success' })
        },
        onError: (err) =>
          toast(err instanceof Error ? err.message : 'Không thể lưu ảnh bìa / logo.', {
            variant: 'error',
          }),
      },
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <Link
        to="/clubs"
        className="inline-flex w-fit items-center gap-1 text-sm font-semibold text-text-muted hover:text-primary-strong"
      >
        <ChevronLeft aria-hidden="true" className="size-4" /> Câu lạc bộ
      </Link>

      {/* Hero Cover + Thanh hành động + Thanh 4 Tab chuẩn Nhóm Facebook */}
      <section className="overflow-hidden rounded-xl border border-border bg-surface shadow-card">
        <div
          onClick={() =>
            setLightboxImage({
              src: club.imageUrl,
              title: `Ảnh bìa CLB ${club.name}`,
              subtitle: CLUB_CATEGORY_LABELS[club.category] ?? club.category,
            })
          }
          className="group relative h-52 cursor-pointer bg-background sm:h-68"
          title="Bấm để xem ảnh bìa CLB phóng to"
        >
          <img
            src={club.imageUrl}
            alt={`Ảnh bìa ${club.name}`}
            className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.01]"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-navy/85 via-navy/30 to-transparent"
          />
          <div className="absolute right-4 top-4 flex items-center gap-2">
            {club.visibility === 'PRIVATE' ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-navy/85 px-3 py-1.5 text-xs font-bold text-white shadow-xs backdrop-blur-xs">
                <Lock aria-hidden="true" className="size-3.5" /> Nhóm riêng tư
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-navy/65 px-3 py-1.5 text-xs font-bold text-white shadow-xs backdrop-blur-xs">
                <Globe aria-hidden="true" className="size-3.5" /> Công khai
              </span>
            )}
            {isMhcClub ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/95 px-3 py-1.5 text-xs font-bold text-white shadow-xs backdrop-blur-xs">
                <HeartPulse aria-hidden="true" className="size-4" /> Hội sức khỏe MHC (Bắt buộc)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-surface/95 px-3 py-1.5 text-xs font-bold text-teal shadow-xs backdrop-blur-xs">
                <ShieldCheck aria-hidden="true" className="size-4" /> CLB chính thức
              </span>
            )}
          </div>
          <div className="absolute inset-x-0 bottom-0 p-5 text-white sm:p-6">
            <div className="flex items-center gap-4">
              {club.logoUrl && (
                <div
                  onClick={(e) => {
                    e.stopPropagation()
                    setLightboxImage({
                      src: club.logoUrl!,
                      title: `Logo CLB ${club.name}`,
                      subtitle: CLUB_CATEGORY_LABELS[club.category] ?? club.category,
                    })
                  }}
                  className="group/logo relative shrink-0 cursor-pointer"
                  title="Bấm để xem logo CLB"
                >
                  <img
                    src={club.logoUrl}
                    alt={`Logo ${club.name}`}
                    className="size-16 shrink-0 rounded-xl border-2 border-white/90 bg-white object-cover shadow-md transition-transform duration-200 group-hover/logo:scale-105 sm:size-20"
                  />
                  <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-navy/30 opacity-0 transition-opacity group-hover/logo:opacity-100">
                    <ZoomIn className="size-5 text-white" />
                  </span>
                </div>
              )}
              <div className="min-w-0 flex-1">
                <span className="inline-block rounded-full bg-navy/65 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-white/95 backdrop-blur-xs">
                  {CLUB_CATEGORY_LABELS[club.category] ?? club.category}
                </span>
                <h1 className="mt-1.5 font-heading text-2xl font-bold text-white drop-shadow-sm sm:text-3xl">
                  {club.name}
                </h1>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-text-muted">
            <span className="inline-flex items-center gap-1.5">
              <Users aria-hidden="true" className="size-4 text-teal" /> {club.memberCount} thành
              viên
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays aria-hidden="true" className="size-4 text-primary" />{' '}
              {club.meetingSchedule ?? 'Chưa cập nhật lịch sinh hoạt'}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MapPin aria-hidden="true" className="size-4 text-navy" />{' '}
              {club.location ?? 'Chưa cập nhật địa điểm'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canViewInternal && (
              <Link
                to={`/chat?club=${club.id}`}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-navy px-4 text-sm font-bold text-white transition-colors hover:bg-navy/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy"
              >
                <MessageSquare aria-hidden="true" className="size-4" />
                Nhóm chat CLB
              </Link>
            )}
            {isLeader ? (
              <Badge variant="primary" className="px-3 py-2 text-xs">
                <Shield aria-hidden="true" className="mr-1 size-3.5" />
                Trưởng CLB
              </Badge>
            ) : club.isJoined ? (
              <div className="flex flex-wrap items-center gap-2">
                {isDeputy && (
                  <Badge variant="info" className="px-3 py-2 text-xs">
                    <Shield aria-hidden="true" className="mr-1 size-3.5" />
                    Phó CLB
                  </Badge>
                )}
                {details?.isMhcMandatory ? (
                  <Badge
                    variant="info"
                    className="px-3 py-2 text-xs"
                    title="CLB rèn luyện bắt buộc của Hội MHC — chỉ Quản lý MHC mới có thể thay đổi hoặc xóa bạn khỏi hội."
                  >
                    <Lock aria-hidden="true" className="mr-1 size-3.5" />
                    Hội viên MHC (Bắt buộc)
                  </Badge>
                ) : (
                  <Button
                    size="sm"
                    loading={isMembershipPending}
                    variant="secondary"
                    onClick={handleLeaveClub}
                    title="Bấm để rời khỏi câu lạc bộ"
                  >
                    <Check aria-hidden="true" className="size-4 text-teal" />
                    Đang tham gia (Rời CLB)
                  </Button>
                )}
              </div>
            ) : isPendingRequest ? (
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="warning" className="px-3 py-2 text-xs">
                  <Clock aria-hidden="true" className="mr-1 size-3.5" />
                  Đang chờ Ban chủ nhiệm duyệt
                </Badge>
                <Button
                  loading={isMembershipPending}
                  variant="secondary"
                  size="sm"
                  onClick={handleCancelJoinRequest}
                >
                  Hủy yêu cầu
                </Button>
              </div>
            ) : isMhcClub ? (
              <Badge
                variant="neutral"
                className="px-3 py-2 text-xs"
                title="Hội MHC chỉ nhận nhân viên theo danh sách khám sức khỏe định kỳ do Ban Quản lý MHC xét duyệt."
              >
                <Lock aria-hidden="true" className="mr-1 size-3.5" />
                Chỉ nhận hội viên do Ban Quản lý MHC duyệt
              </Badge>
            ) : (
              <Button
                loading={isMembershipPending}
                variant="primary"
                onClick={() => setShowJoinForm((prev) => !prev)}
              >
                Đăng ký tham gia CLB
              </Button>
            )}
          </div>
        </div>

        {/* Thanh 4 Tab ngay dưới ảnh bìa */}
        <nav
          aria-label="Các mục trong câu lạc bộ"
          className="flex gap-1 overflow-x-auto border-t border-border px-4 sm:px-6"
        >
          {[
            { key: 'feed' as const, label: 'Bảng tin & Giới thiệu', icon: Newspaper },
            ...(isMhcClub
              ? [{ key: 'mhc' as const, label: 'Điểm danh & Sức khỏe', icon: HeartPulse }]
              : []),
            {
              key: 'sessions' as const,
              label: 'Lịch sinh hoạt',
              icon: CalendarDays,
              badge: details?.sessions.length ? String(details.sessions.length) : undefined,
              badgeTone: 'neutral' as const,
            },
            {
              key: 'members' as const,
              label: 'Thành viên',
              icon: Users,
              badge:
                canManage && pendingCount > 0
                  ? `${pendingCount} chờ duyệt`
                  : String(details?.members.length ?? club.memberCount),
              badgeTone: canManage && pendingCount > 0 ? ('warning' as const) : ('neutral' as const),
            },
            ...(canManage
              ? [{ key: 'settings' as const, label: 'Cài đặt CLB', icon: Settings }]
              : []),
          ].map((tab) => {
            const Icon = tab.icon
            const isActive = effectiveTab === tab.key
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={cn(
                  'relative inline-flex min-h-12 shrink-0 items-center gap-2 border-b-2 px-3.5 text-sm font-bold transition-colors',
                  isActive
                    ? 'border-primary text-primary-strong'
                    : 'border-transparent text-text-muted hover:text-navy',
                )}
              >
                <Icon aria-hidden="true" className="size-4" />
                <span>{tab.label}</span>
                {tab.badge && (
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[11px] font-bold',
                      tab.badgeTone === 'warning'
                        ? 'bg-primary text-white'
                        : isActive
                          ? 'bg-primary/10 text-primary-strong'
                          : 'bg-background text-text-muted',
                    )}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        {showJoinForm && !club.isJoined && !isPendingRequest && (
          <div className="border-t border-border bg-background/70 px-5 py-4 sm:px-6">
            <p className="text-sm font-bold text-navy">Gửi yêu cầu xin gia nhập {club.name}</p>
            <p className="mt-1 text-xs text-text-muted">
              Yêu cầu của bạn sẽ được gửi tới Trưởng CLB và Phó CLB (Ban chủ nhiệm) để xét duyệt.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                maxLength={300}
                value={joinNote}
                onChange={(e) => setJoinNote(e.target.value)}
                placeholder="Giới thiệu ngắn về bạn hoặc lịch rảnh có thể tham gia (không bắt buộc)…"
                className="h-11 flex-1 rounded-lg border border-border bg-surface px-3.5 text-sm outline-none focus:border-primary"
              />
              <div className="flex gap-2">
                <Button loading={isMembershipPending} onClick={handleSubmitJoinRequest}>
                  Gửi yêu cầu
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setShowJoinForm(false)
                    setJoinNote('')
                  }}
                >
                  Hủy
                </Button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* TAB ĐẶC BIỆT: ĐIỂM DANH & SỨC KHỎE (CLB HỘI MHC) */}
      {effectiveTab === 'mhc' && isMhcClub && <MhcPage embedded />}

      {/* TAB 1: BẢNG TIN & GIỚI THIỆU */}
      {effectiveTab === 'feed' && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex flex-col gap-5">
            <section className="rounded-xl border border-border bg-surface p-5 shadow-card sm:p-6">
              <h2 className="font-heading text-lg font-bold text-navy">
                Về chúng tôi &amp; Tinh thần CLB
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-text-muted">{club.description}</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {highlights.map((value) => (
                  <div key={value} className="rounded-lg bg-background p-3.5">
                    <Check aria-hidden="true" className="size-4 text-teal" />
                    <p className="mt-1.5 text-sm font-bold text-navy">{value}</p>
                  </div>
                ))}
              </div>
            </section>

            <section aria-labelledby="club-posts-title" className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="club-posts-title" className="font-heading text-lg font-bold text-navy">
                  Bài viết trong CLB ({clubPosts.length})
                </h2>
                {canViewInternal && (
                  <Link
                    to="/community?compose=1"
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary/10 px-3.5 text-xs font-bold text-primary-strong transition-colors hover:bg-primary/15"
                  >
                    + Đăng bài mới
                  </Link>
                )}
              </div>
              {clubPosts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border bg-surface p-8 text-center text-sm text-text-muted">
                  CLB chưa có bài viết nào.
                </div>
              ) : (
                clubPosts.map((post) => (
                  <CommunityPostCard
                    key={post.id}
                    post={post}
                    currentUserName={user.fullName}
                    likePending={communityActions.toggleLike.isPending}
                    commentPending={communityActions.addComment.isPending}
                    onToggleLike={(postId, reaction) =>
                      communityActions.toggleLike.mutate({ postId, reaction })
                    }
                    onAddComment={(postId, content) =>
                      communityActions.addComment.mutate({
                        postId,
                        authorName: user.fullName,
                        content,
                      })
                    }
                  />
                ))
              )}
            </section>
          </div>

          <aside className="flex flex-col gap-4 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:pr-0.5">
            <section className="rounded-xl border border-border bg-surface p-5 shadow-card">
              <h2 className="font-heading text-base font-bold text-navy">Lịch sinh hoạt định kỳ</h2>
              <p className="mt-2.5 text-sm font-semibold text-text">
                {club.meetingSchedule ?? 'Chưa cập nhật — trưởng CLB sẽ bổ sung sau'}
              </p>
              <p className="mt-1 text-sm text-text-muted">
                {club.location ?? 'Chưa xác định địa điểm sinh hoạt'}
              </p>
              {canViewInternal && (
                <button
                  type="button"
                  onClick={() => setActiveTab('sessions')}
                  className="mt-3 text-xs font-bold text-primary-strong hover:underline"
                >
                  Xem tất cả buổi tập →
                </button>
              )}
            </section>
            <section className="rounded-xl border border-border bg-surface p-5 shadow-card">
              <h2 className="font-heading text-base font-bold text-navy">Ban chủ nhiệm CLB</h2>
              <div className="mt-3 space-y-3">
                <div>
                  <p className="text-sm font-bold text-text">
                    {details?.committee.leader?.name || club.leaderName}
                  </p>
                  <p className="text-xs text-text-muted">
                    Trưởng câu lạc bộ
                    {details?.committee.leader?.department
                      ? ` · ${details.committee.leader.department}`
                      : ''}
                  </p>
                </div>
                {details && details.committee.deputies.length > 0 && (
                  <div className="space-y-2 border-t border-border pt-3">
                    {details.committee.deputies.map((deputy) => (
                      <div key={deputy.userId ?? deputy.name}>
                        <p className="text-sm font-semibold text-navy">{deputy.name}</p>
                        <p className="text-xs text-text-muted">
                          Phó CLB{deputy.department ? ` · ${deputy.department}` : ''}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
            <section className="rounded-xl border border-primary/20 bg-primary/5 p-5">
              <h2 className="font-heading text-base font-bold text-navy">Quyền lợi &amp; Gia nhập</h2>
              <p className="mt-2 text-sm leading-relaxed text-text-muted">
                Đăng ký tham gia miễn phí; Ban chủ nhiệm CLB (Trưởng / Phó CLB) sẽ xét duyệt yêu cầu
                để bạn tham gia sinh hoạt định kỳ, nhận thông báo lịch tập và đóng góp ý tưởng.
              </p>
            </section>
          </aside>
        </div>
      )}

      {/* TAB 2: LỊCH SINH HOẠT & ĐIỂM DANH */}
      {effectiveTab === 'sessions' && (
        <>
          {canViewInternal ? (
            <section className="rounded-xl border border-border bg-surface p-5 shadow-card sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-heading text-xl font-bold text-navy">
                    Lịch sinh hoạt &amp; Buổi tập CLB
                  </h2>
                  <p className="mt-0.5 text-xs text-text-muted">
                    {canManage
                      ? 'Ban chủ nhiệm có thể tạo lịch mới, chỉnh sửa, xóa buổi tập và điểm danh thành viên trực tiếp tại đây.'
                      : 'Thông tin lịch sinh hoạt dành riêng cho thành viên CLB.'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="info">{details?.sessions.length ?? 0} buổi</Badge>
                  {canManage && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setEditingSession(null)
                        setSessionDialogOpen(true)
                      }}
                    >
                      <CalendarPlus aria-hidden="true" className="size-4" />
                      Tạo lịch sinh hoạt
                    </Button>
                  )}
                </div>
              </div>

              {detailsQuery.isLoading ? (
                <Skeleton className="mt-4 h-24 rounded-lg" />
              ) : !details || details.sessions.length === 0 ? (
                <div className="mt-4 rounded-lg border border-dashed border-border p-8 text-center text-sm text-text-muted">
                  CLB chưa có lịch buổi tập nào được tạo.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {details.sessions.map((session) => {
                    const asLeaderSession: LeaderSession = { ...session, clubId: club.id }
                    return (
                      <div
                        key={session.id}
                        className="flex flex-col gap-3 rounded-lg border border-border bg-background/50 p-4 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-bold text-navy">{session.title}</p>
                            {session.mhcRequired && <Badge variant="primary">MHC</Badge>}
                            <Badge
                              variant={
                                session.status === 'CANCELLED'
                                  ? 'error'
                                  : session.status === 'COMPLETED'
                                    ? 'neutral'
                                    : 'success'
                              }
                            >
                              {session.status === 'CANCELLED'
                                ? 'Đã hủy'
                                : session.status === 'COMPLETED'
                                  ? 'Đã kết thúc'
                                  : 'Sắp diễn ra'}
                            </Badge>
                          </div>
                          <p className="text-xs text-text-muted">
                            {formatFullDate(session.startsAt)} ·{' '}
                            {formatTimeRange(session.startsAt, session.endsAt)} · {session.location}
                          </p>
                          {session.topic && (
                            <p className="text-xs text-text-muted">Chủ đề: {session.topic}</p>
                          )}
                          {session.coach && (
                            <p className="text-xs text-text-muted">Phụ trách / HLV: {session.coach}</p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {session.myAttendanceStatus && (
                            <Badge
                              variant={
                                session.myAttendanceStatus === 'PRESENT'
                                  ? 'success'
                                  : session.myAttendanceStatus === 'EXCUSED'
                                    ? 'warning'
                                    : 'error'
                              }
                            >
                              {session.myAttendanceStatus === 'PRESENT'
                                ? 'Bạn đã có mặt'
                                : session.myAttendanceStatus === 'EXCUSED'
                                  ? 'Nghỉ có phép'
                                  : 'Vắng'}
                            </Badge>
                          )}
                          {canManage && (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setAttendanceSession(asLeaderSession)}
                              >
                                <ClipboardCheck aria-hidden="true" className="size-4" />
                                Điểm danh
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setEditingSession(asLeaderSession)
                                  setSessionDialogOpen(true)
                                }}
                              >
                                <Pencil aria-hidden="true" className="size-4" />
                                Sửa
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-error hover:bg-error/10 hover:text-error"
                                loading={deleteSessionMutation.isPending}
                                onClick={() => {
                                  if (
                                    !window.confirm(
                                      `Xóa buổi tập "${session.title}" khỏi lịch sinh hoạt CLB?`,
                                    )
                                  )
                                    return
                                  deleteSessionMutation.mutate(session.id, {
                                    onSuccess: () =>
                                      toast('Đã xóa buổi sinh hoạt.', { variant: 'success' }),
                                    onError: (err) =>
                                      toast(
                                        err instanceof Error
                                          ? err.message
                                          : 'Không thể xóa buổi sinh hoạt.',
                                        { variant: 'error' },
                                      ),
                                  })
                                }}
                              >
                                <Trash2 aria-hidden="true" className="size-4" />
                                Xóa
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          ) : (
            <LockedClubNotice isPendingRequest={isPendingRequest} />
          )}
        </>
      )}

      {/* TAB 3: THÀNH VIÊN & DUYỆT GIA NHẬP */}
      {effectiveTab === 'members' && (
        <div className="flex flex-col gap-5">
          {canManage && (details?.pendingRequests.length ?? 0) > 0 && (
            <section className="rounded-xl border border-warning/40 bg-surface p-5 shadow-card sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-heading text-xl font-bold text-navy">
                    Yêu cầu xin gia nhập chờ duyệt
                  </h2>
                  <p className="mt-0.5 text-xs text-text-muted">
                    Ban chủ nhiệm (Trưởng CLB / Phó CLB) và Quản trị viên có thể duyệt trực tiếp tại
                    đây.
                  </p>
                </div>
                <Badge variant="warning">{details!.pendingRequests.length} chờ duyệt</Badge>
              </div>
              <div className="mt-4 space-y-3">
                {details!.pendingRequests.map((req) => (
                  <div
                    key={req.id}
                    className="flex flex-col gap-3 rounded-lg border border-border bg-background/60 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-navy">{req.name}</span>
                        <Badge variant="neutral">{req.employeeId}</Badge>
                        <span className="text-xs text-text-muted">
                          {req.department} · {req.company}
                        </span>
                      </div>
                      <span className="text-xs text-text-muted">
                        {formatFullDate(req.createdAt)}
                      </span>
                    </div>
                    {req.note && (
                      <p className="text-sm text-text">
                        <span className="font-semibold text-text-muted">Lời nhắn:</span> {req.note}
                      </p>
                    )}
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        value={reviewNotes[req.id] ?? ''}
                        onChange={(e) =>
                          setReviewNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                        }
                        placeholder="Ghi chú duyệt / lý do từ chối (tùy chọn)…"
                        className="h-9 flex-1 rounded-lg border border-border bg-surface px-3 text-xs outline-none focus:border-primary"
                      />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          loading={reviewMutation.isPending}
                          onClick={() =>
                            reviewMutation.mutate(
                              {
                                requestId: req.id,
                                decision: 'APPROVE',
                                reviewNote: reviewNotes[req.id],
                              },
                              {
                                onSuccess: () =>
                                  toast(`Đã duyệt ${req.name} gia nhập ${club.name}.`, {
                                    variant: 'success',
                                  }),
                                onError: (err) =>
                                  toast(
                                    err instanceof Error ? err.message : 'Không thể duyệt yêu cầu.',
                                    { variant: 'error' },
                                  ),
                              },
                            )
                          }
                        >
                          <Check aria-hidden="true" className="size-4" />
                          Chấp nhận
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={reviewMutation.isPending}
                          onClick={() =>
                            reviewMutation.mutate(
                              {
                                requestId: req.id,
                                decision: 'REJECT',
                                reviewNote: reviewNotes[req.id],
                              },
                              {
                                onSuccess: () =>
                                  toast(`Đã từ chối yêu cầu của ${req.name}.`, {
                                    variant: 'info',
                                  }),
                                onError: (err) =>
                                  toast(
                                    err instanceof Error
                                      ? err.message
                                      : 'Không thể từ chối yêu cầu.',
                                    { variant: 'error' },
                                  ),
                              },
                            )
                          }
                        >
                          <X aria-hidden="true" className="size-4" />
                          Từ chối
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {canViewInternal ? (
            <section className="rounded-xl border border-border bg-surface p-5 shadow-card sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-heading text-xl font-bold text-navy">
                    Danh sách thành viên CLB
                  </h2>
                  <p className="mt-0.5 text-xs text-text-muted">
                    {canAppointDeputy
                      ? 'Bạn có thể mời thêm thành viên hoặc bổ nhiệm Phó CLB để chia sẻ quyền quản lý.'
                      : 'Các đồng nghiệp đang cùng sinh hoạt trong CLB.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="success">
                    {details?.members.length ?? club.memberCount} thành viên
                  </Badge>
                  {canManage && (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setInviteDialogOpen(true)}
                      >
                        <UserPlus aria-hidden="true" className="size-4" />
                        Mời thành viên
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setActiveTab('settings')}
                      >
                        <Link2 aria-hidden="true" className="size-4" />
                        Link mời
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {detailsQuery.isLoading ? (
                <Skeleton className="mt-4 h-32 rounded-lg" />
              ) : !details || details.members.length === 0 ? (
                <p className="mt-4 rounded-lg border border-dashed border-border p-6 text-center text-sm text-text-muted">
                  Chưa có dữ liệu thành viên.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-border rounded-lg border border-border">
                  {details.members.map((member) => (
                    <div
                      key={`${member.userId}-${member.source}`}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-navy">{member.name}</span>
                          <span className="text-xs text-text-muted">({member.employeeId})</span>
                          <Badge
                            variant={
                              member.clubRole === 'LEADER'
                                ? 'primary'
                                : member.clubRole === 'DEPUTY'
                                  ? 'info'
                                  : 'neutral'
                            }
                          >
                            {member.clubRole === 'LEADER'
                              ? 'Trưởng CLB'
                              : member.clubRole === 'DEPUTY'
                                ? 'Phó CLB'
                                : 'Thành viên'}
                          </Badge>
                        </div>
                        <p className="text-xs text-text-muted">
                          {member.department} · {member.company}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {member.userId !== user.id && (
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={startDirectMutation.isPending}
                            onClick={() =>
                              startDirectMutation.mutate(member.userId, {
                                onSuccess: (thread) => void navigate(`/chat?dm=${thread.id}`),
                                onError: (err) =>
                                  toast(
                                    err instanceof Error
                                      ? err.message
                                      : 'Không thể mở cuộc trò chuyện.',
                                    { variant: 'error' },
                                  ),
                              })
                            }
                          >
                            <MessageSquare aria-hidden="true" className="size-4" />
                            Nhắn riêng
                          </Button>
                        )}
                        {canAppointDeputy && member.clubRole !== 'LEADER' && (
                          <div>
                            {member.clubRole === 'DEPUTY' ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                loading={roleMutation.isPending}
                                onClick={() =>
                                  roleMutation.mutate(
                                    { userId: member.userId, clubRole: 'MEMBER' },
                                    {
                                      onSuccess: () =>
                                        toast(`Đã gỡ quyền Phó CLB của ${member.name}.`, {
                                          variant: 'info',
                                        }),
                                    },
                                  )
                                }
                              >
                                <UserMinus aria-hidden="true" className="size-4" />
                                Gỡ Phó CLB
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="secondary"
                                loading={roleMutation.isPending}
                                onClick={() =>
                                  roleMutation.mutate(
                                    { userId: member.userId, clubRole: 'DEPUTY' },
                                    {
                                      onSuccess: () =>
                                        toast(
                                          `Đã bổ nhiệm ${member.name} làm Phó CLB (Ban chủ nhiệm).`,
                                          { variant: 'success' },
                                        ),
                                    },
                                  )
                                }
                              >
                                <UserCheck aria-hidden="true" className="size-4" />
                                Bổ nhiệm Phó CLB
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : (
            <LockedClubNotice isPendingRequest={isPendingRequest} />
          )}
        </div>
      )}

      {/* TAB 4: CÀI ĐẶT CLB (CHỈ TRƯỞNG / PHÓ CLB & ADMIN) */}
      {effectiveTab === 'settings' && canManage && (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Quyền riêng tư */}
          <section className="rounded-xl border border-border bg-surface p-5 shadow-card sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-heading text-lg font-bold text-navy">
                  Chế độ hiển thị (Công khai / Riêng tư)
                </h2>
                <p className="mt-1 text-sm text-text-muted">
                  {club.visibility === 'PRIVATE'
                    ? 'CLB đang ở chế độ Riêng tư: chỉ thành viên trong CLB mới thấy bài viết, lịch sinh hoạt, giải đấu và nhóm chat.'
                    : 'CLB đang ở chế độ Công khai: toàn thể nhân viên có thể tìm thấy và gửi yêu cầu xin gia nhập.'}
                </p>
              </div>
              <Badge variant={club.visibility === 'PRIVATE' ? 'warning' : 'success'}>
                {club.visibility === 'PRIVATE' ? 'Riêng tư' : 'Công khai'}
              </Badge>
            </div>
            <div className="mt-4">
              <Button
                variant="secondary"
                loading={updateVisibilityMutation.isPending}
                onClick={handleToggleVisibility}
              >
                {club.visibility === 'PRIVATE' ? (
                  <>
                    <Globe aria-hidden="true" className="size-4" />
                    Chuyển sang Công khai
                  </>
                ) : (
                  <>
                    <Lock aria-hidden="true" className="size-4" />
                    Chuyển sang Riêng tư
                  </>
                )}
              </Button>
            </div>
          </section>

          {/* Link mời tham gia */}
          <section className="rounded-xl border border-border bg-surface p-5 shadow-card sm:p-6">
            <h2 className="font-heading text-lg font-bold text-navy">Link mời tham gia CLB</h2>
            <p className="mt-1 text-sm text-text-muted">
              Gửi đường dẫn này cho đồng nghiệp để vào thẳng CLB (rất tiện khi CLB ở chế độ Riêng
              tư).
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                size="sm"
                loading={generateInviteLinkMutation.isPending}
                onClick={handleGenerateInviteLink}
              >
                <RefreshCw aria-hidden="true" className="size-4" />
                {inviteUrl ? 'Đổi link mới' : 'Tạo link mời'}
              </Button>
              {inviteUrl && (
                <Button size="sm" variant="secondary" onClick={handleCopyInviteLink}>
                  <Copy aria-hidden="true" className="size-4" />
                  Sao chép link
                </Button>
              )}
            </div>
            {inviteUrl && (
              <input
                type="text"
                readOnly
                value={inviteUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="mt-3 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-xs text-navy"
              />
            )}
          </section>

          {/* Đổi ảnh bìa / Logo */}
          {canEditBranding && (
            <section className="rounded-xl border border-border bg-surface p-5 shadow-card sm:p-6 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-2 font-heading text-lg font-bold text-navy">
                    <ImageIcon aria-hidden="true" className="size-5 text-primary" />
                    Ảnh bìa &amp; Logo CLB
                  </h2>
                  <p className="mt-1 text-sm text-text-muted">
                    Cập nhật hình ảnh nhận diện cho trang CLB (hỗ trợ tải file hoặc nhấn Ctrl+V dán
                    ảnh nhanh).
                  </p>
                </div>
                <Button
                  loading={updateBrandingMutation.isPending}
                  disabled={draftImageUrl === undefined && draftLogoUrl === undefined}
                  onClick={handleSaveBranding}
                >
                  Lưu ảnh bìa &amp; Logo
                </Button>
              </div>
              <div className="mt-4 grid gap-5 md:grid-cols-2">
                <ImageUploadField
                  label="Ảnh bìa CLB (khuyến nghị tỷ lệ 16:9)"
                  value={currentCoverValue}
                  onChange={setDraftImageUrl}
                  aspect="video"
                />
                <ImageUploadField
                  label="Logo CLB (tỷ lệ vuông 1:1)"
                  value={currentLogoValue}
                  onChange={setDraftLogoUrl}
                  aspect="square"
                />
              </div>
            </section>
          )}
        </div>
      )}

      {/* Dialogs dùng chung cho Ban chủ nhiệm */}
      {canManage && (
        <>
          <ClubLeaderSessionDialog
            key={editingSession?.id ?? (sessionDialogOpen ? 'new-session' : 'closed')}
            open={sessionDialogOpen}
            onOpenChange={setSessionDialogOpen}
            clubId={club.id}
            session={editingSession}
          />
          <ClubLeaderAttendanceDialog
            open={Boolean(attendanceSession)}
            onOpenChange={(open) => {
              if (!open) setAttendanceSession(null)
            }}
            clubId={club.id}
            session={attendanceSession}
          />
          <Dialog open={inviteDialogOpen} onOpenChange={setInviteDialogOpen}>
            <DialogContent
              title={`Mời thành viên vào ${club.name}`}
              description="Tìm đồng nghiệp theo tên, mã nhân viên hoặc phòng ban để thêm trực tiếp vào CLB."
            >
              <div className="space-y-3">
                <div className="relative">
                  <Search
                    aria-hidden="true"
                    className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
                  />
                  <input
                    type="search"
                    value={inviteSearch}
                    onChange={(e) => setInviteSearch(e.target.value)}
                    placeholder="Nhập tên, mã NV hoặc phòng ban…"
                    className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm outline-none focus:border-primary"
                    autoFocus
                  />
                </div>
                <div className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                  {inviteUsersQuery.isLoading ? (
                    <p className="p-4 text-center text-xs text-text-muted">Đang tìm đồng nghiệp…</p>
                  ) : (inviteUsersQuery.data ?? []).length === 0 ? (
                    <p className="p-4 text-center text-xs text-text-muted">
                      Không tìm thấy nhân viên phù hợp.
                    </p>
                  ) : (
                    (inviteUsersQuery.data ?? []).map((u) => {
                      const alreadyIn = memberUserIds.has(u.id)
                      return (
                        <div
                          key={u.id}
                          className="flex items-center justify-between gap-2 px-3 py-2.5 text-sm"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-navy">{u.fullName}</p>
                            <p className="truncate text-xs text-text-muted">
                              {u.employeeId} · {u.department}
                            </p>
                          </div>
                          {alreadyIn ? (
                            <Badge variant="success">Đã tham gia</Badge>
                          ) : (
                            <Button
                              size="sm"
                              loading={addMemberMutation.isPending}
                              onClick={() =>
                                addMemberMutation.mutate(u.id, {
                                  onSuccess: () =>
                                    toast(`Đã thêm ${u.fullName} vào ${club.name}.`, {
                                      variant: 'success',
                                    }),
                                  onError: (err) =>
                                    toast(
                                      err instanceof Error
                                        ? err.message
                                        : 'Không thể thêm thành viên.',
                                      { variant: 'error' },
                                    ),
                                })
                              }
                            >
                              Thêm vào CLB
                            </Button>
                          )}
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </>
      )}

      <ImageLightbox image={lightboxImage} onClose={() => setLightboxImage(null)} />
    </div>
  )
}

function LockedClubNotice({ isPendingRequest }: { isPendingRequest: boolean }) {
  return (
    <section className="rounded-xl border border-dashed border-border bg-surface p-8 text-center shadow-card">
      <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-navy/5 text-navy">
        <Lock aria-hidden="true" className="size-5" />
      </div>
      <h2 className="mt-3 font-heading text-lg font-bold text-navy">
        Không gian nội bộ dành cho thành viên CLB
      </h2>
      <p className="mx-auto mt-1.5 max-w-lg text-sm text-text-muted">
        {isPendingRequest
          ? 'Yêu cầu gia nhập của bạn đang chờ Ban chủ nhiệm CLB xét duyệt. Sau khi được duyệt, bạn sẽ xem được lịch tập chi tiết và danh sách thành viên.'
          : 'Đăng ký tham gia và chờ Ban chủ nhiệm CLB duyệt để xem lịch sinh hoạt chi tiết, danh sách thành viên và các hoạt động nội bộ.'}
      </p>
    </section>
  )
}
