import { Pencil, Search, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { Select } from '@/components/ui/Select'
import { useToast } from '@/components/ui/toast-context'
import { useAuth } from '@/features/auth/AuthContext'
import { CLUB_CATEGORY_LABELS } from '@/features/clubs/mock-clubs-data'
import { clubKeys, useClubs } from '@/features/clubs/club-query'
import { isApiMode } from '@/lib/api-client'
import { getApiApprovals } from './admin-api-service'
import { getApiUsers, saveApiClubLeader, type ApiAdminUser } from './admin-api-service'

function isEligibleClubLeader(item: ApiAdminUser): boolean {
  const code = item.employee_id.toUpperCase().trim()
  const name = item.full_name.toLowerCase().trim()
  if (
    code.startsWith('TEST') ||
    code.startsWith('APPQLYT') ||
    code.startsWith('BV') ||
    code.startsWith('MID-KHO') ||
    code === 'MLG00000' ||
    code === 'MOP0000' ||
    code === 'RSA0000' ||
    code === 'MLG000' ||
    name.includes('test') ||
    name.includes('demo') ||
    name.includes('bảo vệ') ||
    name.includes('kho') ||
    name === '8'
  ) {
    return false
  }
  return true
}

export function AdminClubsPage() {
  const { user } = useAuth()
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const isAdmin = user?.roles.includes('ADMIN') ?? false
  const [query, setQuery] = useState('')
  const [savingClubId, setSavingClubId] = useState('')
  const [pendingAssignment, setPendingAssignment] = useState<{
    clubId: string
    clubName: string
    userId: string
    userName: string
  } | null>(null)

  const clubsQuery = useClubs({ q: query, category: '', joinedOnly: false })
  const approvalsQuery = useQuery({
    queryKey: ['admin', 'approvals'],
    queryFn: getApiApprovals,
    enabled: isApiMode(),
    staleTime: 30_000,
  })
  const pendingApprovalsCount = useMemo(
    () => (approvalsQuery.data ?? []).filter((a) => a.status === 'PENDING').length,
    [approvalsQuery.data],
  )
  const usersQuery = useQuery({
    queryKey: ['admin', 'users', 'club-leaders'],
    queryFn: getApiUsers,
    enabled: isApiMode() && isAdmin,
  })
  const clubs = clubsQuery.data ?? []

  const eligibleUsers = useMemo(() => {
    return (usersQuery.data ?? [])
      .filter(isEligibleClubLeader)
      .sort((a, b) => a.full_name.localeCompare(b.full_name, 'vi'))
  }, [usersQuery.data])

  const userOptions = useMemo(() => {
    return [
      { value: '', label: 'Chưa gắn tài khoản (Chưa phân công)' },
      ...eligibleUsers.map((item) => ({
        value: item.id,
        label: `${item.full_name} · ${item.employee_id} (${item.department || 'Chưa cập nhật'})`,
      })),
    ]
  }, [eligibleUsers])

  async function assignLeader(clubId: string, userId: string) {
    setSavingClubId(clubId)
    try {
      await saveApiClubLeader(clubId, userId || null)
      await queryClient.invalidateQueries({ queryKey: clubKeys.all })
      toast('Đã cập nhật trưởng CLB. Người được gán cần đăng nhập lại.', {
        variant: 'success',
      })
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : 'Không thể gán trưởng CLB.', {
        variant: 'error',
      })
    } finally {
      setSavingClubId('')
    }
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-col justify-between gap-4 md:flex-row">
        <div>
          <h1 className="text-3xl font-bold text-navy">Quản lý câu lạc bộ</h1>
          <p className="mt-2 text-sm text-text-muted">
            Theo dõi thành viên, lịch sinh hoạt và trưởng câu lạc bộ.
          </p>
        </div>
        <Link
          to="/admin/approvals"
          className="self-start inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-3 text-sm font-bold text-white hover:bg-primary-strong transition-colors"
        >
          <span>Xét duyệt đề xuất</span>
          {pendingApprovalsCount > 0 ? (
            <span className="rounded-full bg-white px-2 py-0.5 text-xs font-black text-primary">
              {pendingApprovalsCount}
            </span>
          ) : (
            <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs font-medium text-white">
              0
            </span>
          )}
        </Link>
      </header>

      <Card className="p-4">
        <label className="relative block max-w-md">
          <span className="sr-only">Tìm câu lạc bộ</span>
          <Search className="absolute left-3 top-3 size-5 text-text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="field-control pl-10"
            placeholder="Tìm câu lạc bộ…"
          />
        </label>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {clubsQuery.isPending && <Card className="text-text-muted">Đang tải câu lạc bộ…</Card>}
        {clubs.map((club) => (
          <Card key={club.id} interactive className="p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-start gap-4">
                <img
                  src={club.logoUrl || club.imageUrl}
                  alt={club.logoUrl ? `Logo ${club.name}` : ''}
                  className="size-16 rounded-xl object-cover shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <Badge variant="info">
                    {club.id === 'nhiep-anh-truyen-thong' ? 'Nhiếp ảnh & Truyền thông' : CLUB_CATEGORY_LABELS[club.category]}
                  </Badge>
                  <h2 className="mt-2 font-bold text-navy">{club.name}</h2>
                </div>
              </div>
              <p className="mt-4 text-sm text-text-muted leading-relaxed">{club.description}</p>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2 rounded-lg bg-background p-3 text-xs">
              <span>
                <Users className="mr-1 inline size-4" />
                <strong>{club.memberCount}</strong> thành viên
              </span>
              <span>
                <strong>Trưởng CLB:</strong> {club.leaderName}
              </span>
            </div>
            {isAdmin && isApiMode() && (
              <Select
                label="Tài khoản trưởng CLB"
                value={club.leaderUserId ?? ''}
                options={userOptions}
                disabled={savingClubId === club.id || usersQuery.isPending}
                onChange={(event) => {
                  const newUserId = event.target.value
                  if (newUserId === (club.leaderUserId ?? '')) return
                  const candidate = eligibleUsers.find((u) => u.id === newUserId)
                  setPendingAssignment({
                    clubId: club.id,
                    clubName: club.name,
                    userId: newUserId,
                    userName: candidate
                      ? `${candidate.full_name} · ${candidate.employee_id} (${candidate.department || 'Chưa cập nhật'})`
                      : 'Chưa gắn tài khoản (Chưa phân công)',
                  })
                }}
                className="mt-3"
              />
            )}
            <p className="mt-3 text-xs text-text-muted">
              {[club.meetingSchedule, club.location].filter(Boolean).join(' · ') ||
                'Chưa cập nhật lịch sinh hoạt và địa điểm'}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <Link to={`/clubs/${club.id}`} className="inline-flex font-bold text-primary">
                Xem hồ sơ CLB →
              </Link>
              <Link
                to={`/admin/clubs/${club.id}/edit`}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-bold text-navy hover:border-primary/40"
              >
                <Pencil aria-hidden="true" className="size-3.5" />
                Sửa CLB
              </Link>
            </div>
          </Card>
        ))}
      </div>

      <Dialog
        open={Boolean(pendingAssignment)}
        onOpenChange={(open) => {
          if (!open && !savingClubId) setPendingAssignment(null)
        }}
      >
        {pendingAssignment && (
          <DialogContent
            title="Xác nhận phân công Trưởng CLB"
            description="Thay đổi này sẽ cập nhật người phụ trách và vai trò quản lý trong câu lạc bộ."
          >
            <div className="space-y-4">
              <div className="rounded-lg bg-background p-4 text-sm">
                <p className="text-xs text-text-muted">Câu lạc bộ:</p>
                <p className="font-semibold text-navy">{pendingAssignment.clubName}</p>
                <p className="mt-3 text-xs text-text-muted">Trưởng CLB được chọn:</p>
                <p className="font-semibold text-primary">{pendingAssignment.userName}</p>
              </div>
              {pendingAssignment.userId ? (
                <p className="text-xs text-text-muted">
                  Tài khoản này sẽ được cấp quyền Trưởng CLB (<code>CLUB_LEADER</code>) và tự động ghi danh làm thành viên của câu lạc bộ.
                </p>
              ) : (
                <p className="text-xs text-warning">
                  Câu lạc bộ sẽ chuyển về trạng thái &quot;Chưa phân công&quot;. Quyền Trưởng CLB của người cũ sẽ được thu hồi nếu họ không phụ trách câu lạc bộ nào khác.
                </p>
              )}
              <div className="mt-6 flex justify-end gap-3">
                <Button
                  variant="secondary"
                  disabled={Boolean(savingClubId)}
                  onClick={() => setPendingAssignment(null)}
                >
                  Hủy bỏ
                </Button>
                <Button
                  variant="primary"
                  loading={Boolean(savingClubId)}
                  onClick={async () => {
                    if (pendingAssignment) {
                      const { clubId, userId } = pendingAssignment
                      setPendingAssignment(null)
                      await assignLeader(clubId, userId)
                    }
                  }}
                >
                  Xác nhận
                </Button>
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
