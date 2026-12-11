import { CalendarDays, MapPin, Users } from 'lucide-react'
import { Link } from 'react-router-dom'

import { Badge } from '@/components/ui/Badge'
import { CLUB_CATEGORY_LABELS } from '@/features/clubs/mock-clubs-data'
import type { ClubItem } from '@/features/clubs/club-types'

export function ClubCard({ club }: { club: ClubItem }) {
  return (
    <Link
      to={`/clubs/${club.id}`}
      aria-label={`Xem chi tiết ${club.name}`}
      className="group relative flex flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-card transition-shadow hover:shadow-card-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <div className="relative h-44 overflow-hidden bg-background">
        <img
          src={club.imageUrl}
          alt={`Hình ảnh ${club.name}`}
          width={640}
          height={352}
          loading="lazy"
          className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-navy/75 via-transparent to-transparent"
        />
        <Badge variant="neutral" className="absolute left-3 top-3 bg-surface/90">
          {CLUB_CATEGORY_LABELS[club.category]}
        </Badge>
        {club.myClubRole === 'LEADER' ? (
          <Badge variant="primary" className="absolute right-3 top-3 shadow-sm">
            Trưởng CLB
          </Badge>
        ) : club.myClubRole === 'DEPUTY' ? (
          <Badge variant="info" className="absolute right-3 top-3 bg-surface/95 shadow-sm">
            Phó CLB
          </Badge>
        ) : club.isJoined ? (
          <Badge variant="success" className="absolute right-3 top-3 bg-surface/95 shadow-sm">
            Đang tham gia
          </Badge>
        ) : club.joinRequestStatus === 'PENDING' ? (
          <Badge variant="warning" className="absolute right-3 top-3 bg-surface/95 shadow-sm">
            Chờ duyệt
          </Badge>
        ) : null}
        <div className="absolute inset-x-0 bottom-0 flex items-end gap-3 p-4">
          {club.logoUrl && (
            <img
              src={club.logoUrl}
              alt={`Logo ${club.name}`}
              className="size-11 shrink-0 rounded-xl border-2 border-white/80 bg-white object-cover"
            />
          )}
          <h2 className="font-heading text-lg font-bold text-white">{club.name}</h2>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <p className="line-clamp-2 text-sm leading-relaxed text-text-muted">{club.tagline}</p>
        <dl className="space-y-2 text-xs text-text-muted">
          <div className="flex items-center gap-2">
            <Users aria-hidden="true" className="size-4 text-teal" />
            <dt className="sr-only">Thành viên</dt>
            <dd>{club.memberCount} thành viên</dd>
          </div>
          {club.meetingSchedule && (
            <div className="flex items-center gap-2">
              <CalendarDays aria-hidden="true" className="size-4 text-primary" />
              <dt className="sr-only">Lịch sinh hoạt</dt>
              <dd>{club.meetingSchedule}</dd>
            </div>
          )}
          {club.location && (
            <div className="flex items-center gap-2">
              <MapPin aria-hidden="true" className="size-4 text-navy" />
              <dt className="sr-only">Địa điểm</dt>
              <dd className="line-clamp-1">{club.location}</dd>
            </div>
          )}
        </dl>
        <span className="mt-auto inline-flex min-h-10 items-center justify-center rounded-lg bg-primary/10 px-4 text-sm font-bold text-primary-strong transition-colors group-hover:bg-primary group-hover:text-white">
          Xem câu lạc bộ
        </span>
      </div>
    </Link>
  )
}
