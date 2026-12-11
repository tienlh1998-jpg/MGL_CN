import { useDeferredValue, useState } from 'react'
import { BarChart3, Plus, Search, Sparkles, Users } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'

import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Skeleton } from '@/components/ui/Skeleton'
import { ClubActivityStatsPage } from '@/features/clubs/ClubActivityStatsPage'
import { ClubCard } from '@/features/clubs/ClubCard'
import { useClubColleagueSuggestions, useClubs } from '@/features/clubs/club-query'
import { CLUB_CATEGORY_LABELS } from '@/features/clubs/mock-clubs-data'
import type { ClubColleagueSuggestion } from '@/features/clubs/club-service'
import type { ClubCategory, ClubItem } from '@/features/clubs/club-types'
import { useAuth } from '@/features/auth/AuthContext'
import { cn } from '@/lib/cn'

const CATEGORIES: Array<{ value: ClubCategory | ''; label: string }> = [
  { value: '', label: 'Tất cả' },
  ...Object.entries(CLUB_CATEGORY_LABELS).map(([value, label]) => ({
    value: value as ClubCategory,
    label,
  })),
]

type ClubPageTab = 'all' | 'joined' | 'stats'

export function ClubDiscoveryPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get('tab')
  const activeTab: ClubPageTab =
    rawTab === 'joined' || rawTab === 'stats' ? rawTab : 'all'
  const joinedOnly = activeTab === 'joined'

  const setActiveTab = (next: ClubPageTab) => {
    const params = new URLSearchParams(searchParams)
    if (next === 'all') params.delete('tab')
    else params.set('tab', next)
    setSearchParams(params, { replace: true })
  }

  const [q, setQ] = useState('')
  const [category, setCategory] = useState<ClubCategory | ''>('')
  const deferredQ = useDeferredValue(q)
  const { user } = useAuth()
  const allClubsQuery = useClubs({ q: '', category: '', joinedOnly: false })
  const clubsQuery = useClubs({ q: deferredQ, category, joinedOnly })
  const suggestionsQuery = useClubColleagueSuggestions()
  const colleagueClubs = (
    activeTab === 'all' ? (suggestionsQuery.data ?? []) : []
  )
    .map((suggestion) => ({
      suggestion,
      club: allClubsQuery.data?.find(
        (club) => club.id === suggestion.clubId && !club.isJoined && !club.joinRequestStatus,
      ),
    }))
    .filter((entry): entry is { suggestion: ClubColleagueSuggestion; club: ClubItem } =>
      Boolean(entry.club),
    )
    .slice(0, 4)
  const myClubCount =
    allClubsQuery.data?.filter(
      (club) => club.isJoined || club.joinRequestStatus === 'PENDING',
    ).length ?? 0
  const pendingCount =
    allClubsQuery.data?.filter((club) => club.joinRequestStatus === 'PENDING').length ?? 0

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-teal/10 px-3 py-1 text-xs font-bold text-teal">
            <Sparkles aria-hidden="true" className="size-3.5" /> Không gian gắn kết Tập đoàn Mỹ Lan
          </span>
          <h1 className="mt-3 font-heading text-3xl font-bold text-navy sm:text-4xl">
            Câu lạc bộ & Hội nhóm đam mê
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-text-muted sm:text-base">
            Khám phá không gian chia sẻ sở thích, trao đổi tri thức và kết nối đồng nghiệp cùng chí
            hướng.
          </p>
        </div>
        <Link
          to="/clubs/propose"
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-navy px-5 text-sm font-bold text-white hover:bg-navy/90"
        >
          <Plus aria-hidden="true" className="size-4" /> Đề xuất CLB mới
        </Link>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('all')}
          className={cn(
            'inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-bold transition-colors',
            activeTab === 'all'
              ? 'bg-navy text-white shadow-sm'
              : 'border border-border bg-surface text-text-muted hover:bg-background hover:text-navy',
          )}
        >
          Khám phá tất cả CLB
          {allClubsQuery.data && (
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-xs',
                activeTab === 'all' ? 'bg-white/20 text-white' : 'bg-background text-text-muted',
              )}
            >
              {allClubsQuery.data.length}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('joined')}
          className={cn(
            'inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-bold transition-colors',
            activeTab === 'joined'
              ? 'bg-primary text-white shadow-sm'
              : 'border border-border bg-surface text-text-muted hover:bg-background hover:text-navy',
          )}
        >
          CLB tôi tham gia
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-xs',
              activeTab === 'joined' ? 'bg-white/20 text-white' : 'bg-primary/10 text-primary-strong',
            )}
          >
            {myClubCount}
          </span>
          {pendingCount > 0 && (
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-[11px]',
                activeTab === 'joined' ? 'bg-gold text-navy' : 'bg-warning/15 text-warning',
              )}
            >
              {pendingCount} chờ duyệt
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('stats')}
          className={cn(
            'inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-bold transition-colors',
            activeTab === 'stats'
              ? 'bg-teal text-white shadow-sm'
              : 'border border-border bg-surface text-text-muted hover:bg-background hover:text-navy',
          )}
        >
          <BarChart3 aria-hidden="true" className="size-4" />
          Thống kê hoạt động
        </button>
      </div>

      {activeTab === 'stats' ? (
        <ClubActivityStatsPage embedded />
      ) : (
        <>
          <section
            aria-label="Tìm và lọc câu lạc bộ"
            className="rounded-xl border border-border bg-surface p-4 shadow-card sm:p-5"
          >
            <label className="relative block">
              <span className="sr-only">Tìm kiếm câu lạc bộ</span>
              <Search
                aria-hidden="true"
                className="absolute left-4 top-1/2 size-5 -translate-y-1/2 text-text-muted"
              />
              <input
                type="search"
                value={q}
                onChange={(event) => setQ(event.target.value)}
                placeholder="Tìm theo tên câu lạc bộ, chủ đề hoặc từ khóa…"
                className="h-11 w-full rounded-lg border border-border bg-background pl-12 pr-4 text-sm outline-none focus:border-primary"
              />
            </label>
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
              {CATEGORIES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={category === item.value}
                  onClick={() => setCategory(item.value)}
                  className={cn(
                    'min-h-9 shrink-0 rounded-full px-3.5 text-xs font-bold',
                    category === item.value
                      ? 'bg-primary text-white'
                      : 'bg-background text-text-muted hover:text-navy',
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </section>

          {colleagueClubs.length > 0 && (
            <section
              aria-labelledby="colleague-clubs-title"
              className="rounded-xl border border-teal/30 bg-teal/5 p-4 shadow-card sm:p-5"
            >
              <h2 id="colleague-clubs-title" className="font-heading text-lg font-bold text-navy">
                <Users aria-hidden="true" className="mr-1.5 inline size-4 text-teal" />
                Đồng nghiệp của bạn cũng tham gia
              </h2>
              <p className="mt-1 text-sm text-text-muted">
                {user?.department
                  ? `Thành viên đến từ ${user.department} — xếp theo số đồng nghiệp đang sinh hoạt.`
                  : 'Xếp theo số đồng nghiệp đang sinh hoạt.'}
              </p>
              <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {colleagueClubs.map(({ club, suggestion }) => (
                  <li key={club.id}>
                    <Link
                      to={`/clubs/${club.id}`}
                      className="flex h-full items-center gap-3 rounded-lg border border-border bg-surface p-3 transition-shadow hover:shadow-card-hover"
                    >
                      <img
                        src={club.logoUrl || club.imageUrl}
                        alt=""
                        loading="lazy"
                        className="size-11 shrink-0 rounded-lg bg-background object-cover"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold text-navy">
                          {club.name}
                        </span>
                        <span className="mt-0.5 block text-[11px] text-text-muted">
                          {CLUB_CATEGORY_LABELS[club.category]}
                        </span>
                      </span>
                      <span className="shrink-0 text-right leading-tight">
                        <span className="block text-lg font-black text-teal">
                          {suggestion.colleagueCount}
                        </span>
                        <span className="block text-[11px] text-text-muted">đồng nghiệp</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="club-list-title">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 id="club-list-title" className="font-heading text-xl font-bold text-navy">
                  {activeTab === 'joined' ? 'Câu lạc bộ tôi tham gia' : 'Danh sách câu lạc bộ'}
                </h2>
                <p role="status" className="mt-0.5 text-sm text-text-muted">
                  {clubsQuery.data
                    ? `${clubsQuery.data.length} câu lạc bộ phù hợp`
                    : 'Đang cập nhật danh sách…'}
                </p>
              </div>
            </div>
            {clubsQuery.isLoading && (
              <div
                role="status"
                aria-label="Đang tải câu lạc bộ"
                className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3"
              >
                {Array.from({ length: 6 }, (_, index) => (
                  <Skeleton key={index} className="h-[390px] rounded-xl" />
                ))}
              </div>
            )}
            {clubsQuery.isError && (
              <ErrorState
                title="Không tải được câu lạc bộ"
                description="Vui lòng thử lại sau."
                onRetry={() => void clubsQuery.refetch()}
              />
            )}
            {clubsQuery.data?.length === 0 && (
              <EmptyState
                icon={<Users className="size-8" />}
                title="Không tìm thấy câu lạc bộ"
                description="Thử đổi từ khóa hoặc bộ lọc để xem thêm kết quả."
                action={
                  <button
                    type="button"
                    className="min-h-10 rounded-lg bg-primary px-5 text-sm font-bold text-white"
                    onClick={() => {
                      setQ('')
                      setCategory('')
                      setActiveTab('all')
                    }}
                  >
                    Xóa bộ lọc
                  </button>
                }
              />
            )}
            {clubsQuery.data && clubsQuery.data.length > 0 && (
              <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                {clubsQuery.data.map((club) => (
                  <ClubCard key={club.id} club={club} />
                ))}
              </div>
            )}
          </section>

          <section className="overflow-hidden rounded-xl bg-gradient-to-r from-navy to-[#526b91] p-6 text-white shadow-card sm:p-7">
            <h2 className="font-heading text-xl font-bold sm:text-2xl">
              Bạn có một niềm đam mê chưa có câu lạc bộ?
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-white/80">
              Mỹ Lan khuyến khích mọi ý tưởng kết nối lành mạnh. Hãy đề xuất CLB mới và cùng xây
              dựng cộng đồng từ những sở thích thật.
            </p>
            <Link
              to="/clubs/propose"
              className="mt-4 inline-flex min-h-10 items-center justify-center rounded-lg bg-primary px-5 text-sm font-bold text-white hover:bg-primary-strong"
            >
              Đề xuất thành lập CLB mới
            </Link>
          </section>
        </>
      )}
    </div>
  )
}
