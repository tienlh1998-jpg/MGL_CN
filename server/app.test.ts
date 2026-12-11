// @vitest-environment node
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { ensureApprovedClubs } from './club-provisioning.js'
import { createDatabase } from './db.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

function setup() {
  const database = createDatabase()
  return { app: createApp(database), database }
}
async function login(app: ReturnType<typeof createApp>, employeeId: string) {
  const response = await request(app).post('/api/auth/mock-login').send({ employeeId })
  return (response.body as { token: string }).token
}

describe('Mỹ Lan Connect API', () => {
  it('trả health check', async () => {
    const { app } = setup()
    const response = await request(app).get('/api/health')
    expect(response.status).toBe(200)
    expect((response.body as { status: string }).status).toBe('ok')
  })
  it('xác nhận database sẵn sàng và đúng schema', async () => {
    const { app } = setup()
    const response = await request(app).get('/api/health/ready')
    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ status: 'ready', database: 'ok', schemaVersion: 19 })
  })
  it('yêu cầu token cho dữ liệu nội bộ', async () => {
    const { app } = setup()
    expect((await request(app).get('/api/events')).status).toBe(401)
  })
  it('đăng nhập mock và đọc sự kiện', async () => {
    const { app } = setup()
    const token = await login(app, 'ML-2022-084')
    const response = await request(app).get('/api/events').set('Authorization', `Bearer ${token}`)
    expect(response.status).toBe(200)
    expect((response.body as { data: unknown[] }).data).toHaveLength(2)
  })
  it('xoay refresh token và vô hiệu hóa session khi đăng xuất', async () => {
    const { app } = setup()
    const loginResponse = await request(app)
      .post('/api/auth/mock-login')
      .send({ employeeId: 'ML-2022-084' })
    const refreshCookie = loginResponse.headers['set-cookie']?.[0]
    expect(refreshCookie).toContain('mylan_refresh=')
    expect(refreshCookie).toContain('HttpOnly')

    const refreshed = await request(app).post('/api/auth/refresh').set('Cookie', refreshCookie)
    expect(refreshed.status).toBe(200)
    expect((refreshed.body as { token: string }).token).toBeTruthy()
    const rotatedCookie = refreshed.headers['set-cookie']?.[0]

    expect((await request(app).post('/api/auth/refresh').set('Cookie', refreshCookie)).status).toBe(
      401,
    )
    expect((await request(app).post('/api/auth/logout').set('Cookie', rotatedCookie)).status).toBe(
      204,
    )
    expect((await request(app).post('/api/auth/refresh').set('Cookie', rotatedCookie)).status).toBe(
      401,
    )
  })
  it('giới hạn số lần thử OTP', async () => {
    const { app } = setup()
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(
        (
          await request(app)
            .post('/api/auth/verify-otp')
            .send({ employeeId: 'ML-2022-084', otp: '000000' })
        ).status,
      ).toBe(401)
    }
    const limited = await request(app)
      .post('/api/auth/verify-otp')
      .send({ employeeId: 'ML-2022-084', otp: '000000' })
    expect(limited.status).toBe(429)
    expect(limited.headers['retry-after']).toBeTruthy()
  })
  it('chặn nhân viên tạo sự kiện', async () => {
    const { app } = setup()
    const token = await login(app, 'ML-2022-084')
    const response = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${token}`)
      .send({})
    expect(response.status).toBe(403)
  })
  it('HR tạo sự kiện và duyệt yêu cầu', async () => {
    const { app } = setup()
    const token = await login(app, 'ML-HR-001')
    const created = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Ngày hội sáng tạo Mỹ Lan 2026',
        category: 'CULTURE',
        startAt: '2026-11-20T08:00:00+07:00',
        endAt: '2026-11-20T17:00:00+07:00',
        location: 'Tòa Innovation',
        capacity: 200,
        description: 'Ngày hội chia sẻ các sáng kiến nội bộ nổi bật.',
        status: 'PUBLISHED',
      })
    expect(created.status).toBe(201)
    const approved = await request(app)
      .patch('/api/admin/approvals/approval-club-chess')
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'APPROVED' })
    expect(approved.status).toBe(200)
    expect((approved.body as { data: { status: string } }).data.status).toBe('APPROVED')
  })
  it('HR sửa và xóa sự kiện, bao gồm ảnh bìa', async () => {
    const { app } = setup()
    const token = await login(app, 'ML-HR-001')
    const auth = { Authorization: `Bearer ${token}` }
    const created = await request(app).post('/api/events').set(auth).send({
      title: 'Sự kiện kiểm thử CRUD ảnh bìa',
      category: 'CULTURE',
      startAt: '2027-01-10T08:00:00+07:00',
      endAt: '2027-01-10T10:00:00+07:00',
      location: 'Hội trường Sen Trắng',
      capacity: 50,
      description: 'Sự kiện kiểm thử chỉnh sửa, xóa và ảnh bìa.',
      status: 'PUBLISHED',
      imageUrl: '/uploads/event-cover-test.webp',
    })
    expect(created.status).toBe(201)
    const eventId = (created.body as { data: { id: string; image_url: string } }).data.id
    expect((created.body as { data: { image_url: string } }).data.image_url).toBe(
      '/uploads/event-cover-test.webp',
    )

    const updated = await request(app)
      .patch(`/api/events/${eventId}`)
      .set(auth)
      .send({ title: 'Sự kiện kiểm thử đã sửa', imageUrl: null })
    expect(updated.status).toBe(200)
    expect(
      (updated.body as { data: { title: string; image_url: string | null } }).data,
    ).toMatchObject({
      title: 'Sự kiện kiểm thử đã sửa',
      image_url: null,
    })

    expect((await request(app).delete(`/api/events/${eventId}`).set(auth)).status).toBe(204)
    expect((await request(app).get(`/api/admin/events/${eventId}`).set(auth)).status).toBe(404)
  })

  it('duyệt đề xuất CLB tạo CLB thật và gán người đề xuất làm trưởng CLB', async () => {
    const { app, database } = setup()
    const employeeToken = await login(app, 'ML-2022-084')
    const hrToken = await login(app, 'ML-HR-001')
    const proposal = await request(app)
      .post('/api/clubs/proposals')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({
        name: 'CLB Bơi Lội Mỹ Lan',
        purpose: 'Rèn luyện sức khỏe và kết nối đồng nghiệp sau giờ làm.',
        activities: 'Bơi lội cuối tuần tại hồ bơi Trà Vinh và giải nội bộ.',
        expectedMembers: 8,
        category: 'SPORT',
      })
    expect(proposal.status).toBe(201)
    const approvalId = (proposal.body as { data: { id: string } }).data.id

    const approved = await request(app)
      .patch(`/api/admin/approvals/${approvalId}`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ status: 'APPROVED' })
    expect(approved.status).toBe(200)
    const approvedData = (approved.body as { data: { created_club_id: string } }).data
    expect(approvedData.created_club_id).toBeTruthy()

    const clubs = await request(app)
      .get('/api/clubs')
      .set('Authorization', `Bearer ${employeeToken}`)
    const club = (clubs.body as { data: Array<Record<string, unknown>> }).data.find(
      (item) => item.id === approvedData.created_club_id,
    )
    expect(club).toMatchObject({
      name: 'CLB Bơi Lội Mỹ Lan',
      category: 'SPORT',
      member_count: 8,
      status: 'ACTIVE',
      leader_user_id: 'user-employee',
    })
    const leader = await database.get<{ roles: string }>(
      "SELECT roles FROM users WHERE id='user-employee'",
    )
    expect(JSON.parse(String(leader?.roles))).toContain('CLUB_LEADER')
    expect(
      await database.get('SELECT club_id FROM club_memberships WHERE club_id=? AND user_id=?', [
        approvedData.created_club_id,
        'user-employee',
      ]),
    ).toBeTruthy()

    const updated = await request(app)
      .patch(`/api/admin/clubs/${approvedData.created_club_id}`)
      .set('Authorization', `Bearer ${hrToken}`)
      .send({
        name: 'CLB Bơi Lội Mỹ Lan Updated',
        description: 'CLB bơi lội đã được cập nhật mô tả và ảnh bìa.',
        category: 'LIFESTYLE',
        imageUrl: '/uploads/club-cover-test.webp',
        logoUrl: '/uploads/club-logo-test.webp',
      })
    expect(updated.status).toBe(200)
    expect(
      (updated.body as { data: { image_url: string; logo_url: string; category: string } }).data,
    ).toMatchObject({
      image_url: '/uploads/club-cover-test.webp',
      logo_url: '/uploads/club-logo-test.webp',
      category: 'LIFESTYLE',
    })

    expect(
      (
        await request(app)
          .delete(`/api/admin/clubs/${approvedData.created_club_id}`)
          .set('Authorization', `Bearer ${hrToken}`)
      ).status,
    ).toBe(204)
    const afterDelete = await database.get('SELECT id FROM clubs WHERE id=?', [
      approvedData.created_club_id,
    ])
    expect(afterDelete).toBeUndefined()
    await ensureApprovedClubs(database)
    expect(
      await database.get('SELECT id FROM clubs WHERE id=?', [approvedData.created_club_id]),
    ).toBeUndefined()
  })
  it('HR quản lý bản nháp và sửa sự kiện qua API quản trị', async () => {
    const { app } = setup()
    const hrToken = await login(app, 'ML-HR-001')
    const employeeToken = await login(app, 'ML-2022-084')
    const hrAuth = { Authorization: `Bearer ${hrToken}` }
    const employeeAuth = { Authorization: `Bearer ${employeeToken}` }

    const created = await request(app).post('/api/events').set(hrAuth).send({
      title: 'Bản nháp sự kiện nội bộ 2026',
      category: 'LEARNING',
      startAt: '2026-12-10T08:00:00+07:00',
      endAt: '2026-12-10T10:00:00+07:00',
      location: 'Hội trường Sen Trắng',
      capacity: 80,
      description: 'Nội dung đang soạn cho sự kiện nội bộ.',
      status: 'DRAFT',
    })
    expect(created.status).toBe(201)
    const eventId = (created.body as { data: { id: string } }).data.id

    const adminList = await request(app).get('/api/admin/events').set(hrAuth)
    expect(adminList.status).toBe(200)
    expect(
      (adminList.body as { data: Array<{ id: string; status: string }> }).data.some(
        (event) => event.id === eventId && event.status === 'DRAFT',
      ),
    ).toBe(true)

    const publicList = await request(app).get('/api/events').set(employeeAuth)
    expect(
      (publicList.body as { data: Array<{ id: string }> }).data.some(
        (event) => event.id === eventId,
      ),
    ).toBe(false)

    expect((await request(app).get(`/api/events/${eventId}`).set(employeeAuth)).status).toBe(404)

    const adminDetail = await request(app).get(`/api/admin/events/${eventId}`).set(hrAuth)
    expect(adminDetail.status).toBe(200)
    expect(adminDetail.body).toMatchObject({ data: { id: eventId, status: 'DRAFT' } })

    expect((await request(app).get(`/api/admin/events/${eventId}`).set(employeeAuth)).status).toBe(
      403,
    )

    const updated = await request(app)
      .patch(`/api/events/${eventId}`)
      .set(hrAuth)
      .send({ title: 'Sự kiện nội bộ đã cập nhật', status: 'PUBLISHED' })
    expect(updated.status).toBe(200)
    expect(updated.body).toMatchObject({
      data: { id: eventId, title: 'Sự kiện nội bộ đã cập nhật', status: 'PUBLISHED' },
    })

    const publishedDetail = await request(app).get(`/api/events/${eventId}`).set(employeeAuth)
    expect(publishedDetail.status).toBe(200)
    expect(publishedDetail.body).toMatchObject({ data: { id: eventId, status: 'PUBLISHED' } })

    const publishedList = await request(app).get('/api/events').set(employeeAuth)
    expect(
      (publishedList.body as { data: Array<{ id: string }> }).data.some(
        (event) => event.id === eventId,
      ),
    ).toBe(true)

    const invalidDates = await request(app)
      .patch(`/api/events/${eventId}`)
      .set(hrAuth)
      .send({ startAt: '2026-11-20T10:00:00+07:00', endAt: '2026-11-20T09:00:00+07:00' })
    expect(invalidDates.status).toBe(400)
    expect((invalidDates.body as { error: string }).error).toBe('INVALID_DATE_RANGE')

    expect((await request(app).get('/api/admin/events').set(employeeAuth)).status).toBe(403)
    expect(
      (
        await request(app)
          .patch(`/api/events/${eventId}`)
          .set(employeeAuth)
          .send({ status: 'DRAFT' })
      ).status,
    ).toBe(403)
  })

  it('không cho đăng ký sự kiện hai lần', async () => {
    const { app } = setup()
    const token = await login(app, 'ML-2022-084')
    const first = await request(app)
      .post('/api/events/api-cau-long-2026/register')
      .set('Authorization', `Bearer ${token}`)
    const second = await request(app)
      .post('/api/events/api-cau-long-2026/register')
      .set('Authorization', `Bearer ${token}`)
    expect(first.status).toBe(201)
    expect(second.status).toBe(409)
  })

  it('chặn đăng ký sự kiện đã bắt đầu hoặc đã kết thúc', async () => {
    const { app, database } = setup()
    const hrToken = await login(app, 'ML-HR-001')
    const employeeToken = await login(app, 'ML-2022-084')
    const createEvent = async (payload: Record<string, unknown>) => {
      const response = await request(app)
        .post('/api/events')
        .set('Authorization', `Bearer ${hrToken}`)
        .send({
          category: 'CULTURE',
          location: 'Hội trường Sen Trắng',
          capacity: 50,
          description: 'Sự kiện dùng để kiểm thử cửa sổ đăng ký.',
          status: 'PUBLISHED',
          ...payload,
        })
      expect(response.status).toBe(201)
      return (response.body as { data: { id: string } }).data.id
    }

    const endedId = await createEvent({
      title: 'Sự kiện đã kết thúc',
      startAt: '2020-01-01T08:00:00+07:00',
      endAt: '2020-01-02T08:00:00+07:00',
    })
    const ended = await request(app)
      .post(`/api/events/${endedId}/register`)
      .set('Authorization', `Bearer ${employeeToken}`)
    expect(ended.status).toBe(409)
    expect((ended.body as { error: string }).error).toBe('EVENT_ENDED')

    const startedId = await createEvent({
      title: 'Sự kiện đang diễn ra',
      startAt: '2020-01-01T08:00:00+07:00',
      endAt: '2099-01-02T08:00:00+07:00',
    })
    const started = await request(app)
      .post(`/api/events/${startedId}/register`)
      .set('Authorization', `Bearer ${employeeToken}`)
    expect(started.status).toBe(409)
    expect((started.body as { error: string }).error).toBe('REGISTRATION_CLOSED')

    await database.run(
      'INSERT INTO registrations (id,event_id,user_id,status,registered_at,short_code) VALUES (?,?,?,?,?,?)',
      [
        'registration-started',
        startedId,
        'user-employee',
        'REGISTERED',
        '2026-10-01T08:00:00+07:00',
        'ABCDEF123457',
      ],
    )
    const cancelStarted = await request(app)
      .delete('/api/registrations/registration-started')
      .set('Authorization', `Bearer ${employeeToken}`)
    expect(cancelStarted.status).toBe(409)
    expect((cancelStarted.body as { error: string }).error).toBe('EVENT_STARTED')
    expect(
      (
        await database.get<{ status: string }>('SELECT status FROM registrations WHERE id=?', [
          'registration-started',
        ])
      )?.status,
    ).toBe('REGISTERED')
  })

  it('cho đăng ký lại sau khi đã hủy', async () => {
    const { app } = setup()
    const token = await login(app, 'ML-2022-084')
    const auth = { Authorization: `Bearer ${token}` }
    const first = await request(app).post('/api/events/api-cau-long-2026/register').set(auth)
    const registrationId = (first.body as { data: { id: string } }).data.id

    expect(
      (await request(app).delete(`/api/registrations/${registrationId}`).set(auth)).status,
    ).toBe(200)

    const registeredAgain = await request(app)
      .post('/api/events/api-cau-long-2026/register')
      .set(auth)
    expect(registeredAgain.status).toBe(201)
    expect(registeredAgain.body).toMatchObject({
      data: { id: registrationId, status: 'REGISTERED' },
    })
  })

  it('xác thực OTP và cho phép hủy đăng ký của chính mình', async () => {
    const { app } = setup()
    expect(
      (await request(app).post('/api/auth/request-otp').send({ employeeId: 'ML-2022-084' })).status,
    ).toBe(204)
    const verified = await request(app)
      .post('/api/auth/verify-otp')
      .send({ employeeId: 'ML-2022-084', otp: '202626' })
    const token = (verified.body as { token: string }).token
    const registered = await request(app)
      .post('/api/events/api-ai-workshop-2026/register')
      .set('Authorization', `Bearer ${token}`)
    const registrationId = (registered.body as { data: { id: string } }).data.id
    const cancelled = await request(app)
      .delete(`/api/registrations/${registrationId}`)
      .set('Authorization', `Bearer ${token}`)
    expect(cancelled.status).toBe(200)
    expect((cancelled.body as { data: { status: string } }).data.status).toBe('CANCELLED')
  })

  it('tách endpoint xin gia nhập, hủy yêu cầu và rời CLB', async () => {
    const { app, database } = setup()
    const token = await login(app, 'ML-2022-084')
    const auth = { Authorization: `Bearer ${token}` }

    const detail = await request(app).get('/api/clubs/sach-tra').set(auth)
    expect(detail.status).toBe(200)
    expect((detail.body as { data: { name: string } }).data.name).toBe('CLB Sách & Trà Mỹ Lan')
    expect((await request(app).get('/api/clubs/khong-ton-tai').set(auth)).status).toBe(404)

    const created = await request(app)
      .post('/api/clubs/sach-tra/join-request')
      .set(auth)
      .send({ note: 'Mình sinh hoạt được tối Thứ Năm.' })
    expect(created.status).toBe(200)
    expect((created.body as { data: { join_request_status: string } }).data.join_request_status).toBe(
      'PENDING',
    )

    const repeated = await request(app).post('/api/clubs/sach-tra/join-request').set(auth).send({})
    expect(repeated.status).toBe(200)
    const requests = await database.all<{ n: number }>('SELECT COUNT(*) AS n FROM club_join_requests')
    expect(requests[0]?.n).toBe(1)

    expect((await request(app).post('/api/clubs/sach-tra/membership').set(auth)).status).toBe(404)
    expect((await request(app).delete('/api/clubs/sach-tra/membership').set(auth)).status).toBe(409)

    const cancelled = await request(app).delete('/api/clubs/sach-tra/join-request').set(auth)
    expect(cancelled.status).toBe(200)
    expect(
      (cancelled.body as { data: { join_request_status: string | null } }).data.join_request_status,
    ).toBeNull()
    expect((await request(app).delete('/api/clubs/sach-tra/join-request').set(auth)).status).toBe(404)

    const left = await request(app).delete('/api/clubs/cau-long-chien-binh/membership').set(auth)
    expect(left.status).toBe(200)
    expect((left.body as { data: { is_joined: number } }).data.is_joined).toBe(0)
    const memberRow = await database.get<{ club_id: string }>(
      'SELECT club_id FROM club_memberships WHERE club_id=? AND user_id=?',
      ['cau-long-chien-binh', 'user-employee'],
    )
    expect(memberRow).toBeUndefined()

    // Chốt MHC đọc từ cột is_mhc_club chứ không từ id: CLB thường gắn cờ cũng bị chặn xin gia nhập.
    await database.run('UPDATE clubs SET is_mhc_club=1 WHERE id=?', ['sach-tra'])
    const blocked = await request(app).post('/api/clubs/sach-tra/join-request').set(auth)
    expect(blocked.status).toBe(400)
    expect((blocked.body as { error: string }).error).toBe('MHC_MANDATORY_CLUB')
  })

  it('gợi ý CLB theo phòng ban, ẩn CLB riêng tư và CLB Hội MHC', async () => {
    const { app, database } = setup()
    const token = await login(app, 'ML-2022-084')
    const auth = { Authorization: `Bearer ${token}` }
    const department = 'Ban Chuyển đổi số & Truyền thông nội bộ'
    const insertColleague = (id: string, colleagueDepartment: string) =>
      database.run(
        `INSERT INTO users
         (id,employee_id,full_name,email,department,job_title,site,company,roles,password_hash,completed_onboarding)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id,
          `ML-COL-${id}`,
          `Đồng nghiệp ${id}`,
          `${id}@mylan.vn`,
          colleagueDepartment,
          'Specialist',
          'KCN Long Đức, Trà Vinh',
          'Mỹ Lan Group',
          JSON.stringify(['EMPLOYEE']),
          'mock',
          1,
        ],
      )
    const insertMembership = (clubId: string, userId: string, joinedAt: string) =>
      database.run(
        'INSERT INTO club_memberships (club_id,user_id,joined_at) VALUES (?,?,?)',
        [clubId, userId, joinedAt],
      )

    await Promise.all([insertColleague('user-dc-1', department), insertColleague('user-dc-2', department), insertColleague('user-other-1', 'Khối Sản xuất')])
    // Hai đồng nghiệp cùng phòng ban, đủ ngưỡng gợi ý.
    await insertMembership('sach-tra', 'user-dc-1', '2026-10-01T08:00:00+07:00')
    await insertMembership('sach-tra', 'user-dc-2', '2026-10-02T08:00:00+07:00')
    // Dưới ngưỡng 2 đồng nghiệp thì không đủ an toàn để gợi ý.
    await insertMembership('bong-da', 'user-dc-1', '2026-10-03T08:00:00+07:00')
    // Khác phòng ban, cùng phòng ban ở CLB riêng tư và CLB Hội MHC đều phải bị loại.
    await insertMembership('eco-run', 'user-other-1', '2026-10-04T08:00:00+07:00')
    await database.run(
      `INSERT INTO clubs (id,name,category,description,leader_name,member_count,status,visibility)
       VALUES ('clb-kho','CLB Nội bộ','LIFESTYLE','CLB riêng tư','A',0,'ACTIVE','PRIVATE')`,
    )
    await insertMembership('clb-kho', 'user-dc-1', '2026-10-05T08:00:00+07:00')
    await insertMembership('clb-kho', 'user-dc-2', '2026-10-05T08:05:00+07:00')
    await database.run(
      `INSERT INTO clubs (id,name,category,description,leader_name,member_count,status,is_mhc_club)
       VALUES ('clb-suc-khoe','CLB Sức khỏe','SPORT','CLB hội MHC','A',0,'ACTIVE',1)`,
    )
    await insertMembership('clb-suc-khoe', 'user-dc-1', '2026-10-06T08:00:00+07:00')
    await insertMembership('clb-suc-khoe', 'user-dc-2', '2026-10-07T08:00:00+07:00')

    const response = await request(app).get('/api/clubs/suggestions').set(auth)
    expect(response.status).toBe(200)
    const data = (response.body as { data: Array<{ clubId: string; colleagueCount: number }> }).data
    const byId = new Map(data.map((item) => [item.clubId, item.colleagueCount]))
    expect(byId.get('sach-tra')).toBe(2)
    expect(byId.has('bong-da')).toBe(false)
    expect(byId.has('eco-run')).toBe(false)
    expect(byId.has('clb-kho')).toBe(false)
    expect(byId.has('clb-suc-khoe')).toBe(false)

    // Đường dẫn gợi ý không được bị GET /clubs/:id bắt mất.
    expect((await request(app).get('/api/clubs/suggestions')).status).toBe(401)
  })

  it('đồng bộ CLB, cộng đồng, thông báo và lời cảm ơn', async () => {
    const { app, database } = setup()
    const token = await login(app, 'ML-2022-084')
    const auth = { Authorization: `Bearer ${token}` }
    const clubs = await request(app).get('/api/clubs').set(auth)
    expect(clubs.status).toBe(200)
    expect((clubs.body as { data: unknown[] }).data).toHaveLength(4)
    expect((await request(app).post('/api/clubs/sach-tra/join-request').set(auth).send({})).status).toBe(200)

    const created = await request(app).post('/api/community/posts').set(auth).send({
      authorName: 'Kẻ Mạo Danh',
      authorDepartment: 'Phòng Giả Mạo',
      content: 'Một ngày làm việc nhiều năng lượng.',
    })
    expect(created.status).toBe(201)
    const postId = (created.body as { data: { id: string } }).data.id
    await request(app).post(`/api/community/posts/${postId}/like`).set(auth)
    const comment = await request(app)
      .post(`/api/community/posts/${postId}/comments`)
      .set(auth)
      .send({ authorName: 'Minh Anh Giả', content: 'Cảm ơn mọi người!' })
    expect(comment.status).toBe(201)
    const commentId = (comment.body as { data: { id: string } }).data.id
    const posts = await request(app).get('/api/community/posts').set(auth)
    expect(
      (
        posts.body as { data: Array<{ id: string; like_count: number; comment_count: number }> }
      ).data.find((item) => item.id === postId),
    ).toMatchObject({ like_count: 1, comment_count: 1 })

    const storedPost = await database.get<{ author_name: string; author_department: string }>(
      'SELECT author_name,author_department FROM community_posts WHERE id=?',
      [postId],
    )
    expect(storedPost).toMatchObject({
      author_name: 'Nguyễn Minh Anh',
      author_department: 'Ban Chuyển đổi số & Truyền thông nội bộ',
    })
    const storedComment = await database.get<{ author_name: string }>(
      'SELECT author_name FROM community_comments WHERE id=?',
      [commentId],
    )
    expect(storedComment?.author_name).toBe('Nguyễn Minh Anh')

    const appreciation = await request(app).post('/api/appreciations').set(auth).send({
      fromName: 'Minh Anh Giả',
      toEmployeeId: 'ML-HR-001',
      toName: 'Người Nhận Giả',
      message: 'Cảm ơn vì đã hỗ trợ.',
      value: 'Tận tâm',
    })
    expect(appreciation.status).toBe(201)
    const appreciationId = (appreciation.body as { data: { id: string } }).data.id
    const storedAppreciation = await database.get<{ from_name: string; to_name: string }>(
      'SELECT from_name,to_name FROM appreciations WHERE id=?',
      [appreciationId],
    )
    expect(storedAppreciation).toMatchObject({
      from_name: 'Nguyễn Minh Anh',
      to_name: 'Trần Thu Hà',
    })

    const proposal = await request(app).post('/api/clubs/proposals').set(auth).send({
      name: 'CLB Kiểm Thử Mạo Danh',
      purpose: 'Kiểm tra dữ liệu người đề xuất lấy từ tài khoản đăng nhập.',
      activities: 'Sinh hoạt thử nghiệm hằng tuần cùng đồng nghiệp.',
      expectedMembers: 10,
      proposerName: 'Kẻ Mạo Danh',
    })
    expect(proposal.status).toBe(201)
    const proposalId = (proposal.body as { data: { id: string } }).data.id
    const storedProposal = await database.get<{ requester: string }>(
      'SELECT requester FROM approvals WHERE id=?',
      [proposalId],
    )
    expect(storedProposal?.requester).toBe('Nguyễn Minh Anh')

    const notifications = await request(app).get('/api/notifications').set(auth)
    expect((notifications.body as { data: unknown[] }).data.length).toBeGreaterThan(0)
    expect((await request(app).patch('/api/notifications/read-all').set(auth)).status).toBe(204)
  })

  it('HR đọc và lưu cài đặt quản trị qua API', async () => {
    const { app } = setup()
    const token = await login(app, 'ML-HR-001')
    const auth = { Authorization: `Bearer ${token}` }
    expect((await request(app).get('/api/admin/settings').set(auth)).status).toBe(200)
    const saved = await request(app).put('/api/admin/settings').set(auth).send({
      emailNotifications: false,
      approvalDigest: true,
      automaticCheckin: true,
      requireTwoApprovers: true,
    })
    expect(saved.status).toBe(200)
  })

  it('HR upload ảnh hợp lệ và từ chối file không phải ảnh', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'mylan-upload-'))
    process.env.UPLOAD_DIR = directory
    try {
      const { app } = setup()
      const token = await login(app, 'ML-HR-001')
      const valid = await request(app)
        .post('/api/admin/uploads/images')
        .set('Authorization', `Bearer ${token}`)
        .attach('image', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]), {
          filename: 'cover.png',
          contentType: 'image/png',
        })
      expect(valid.status).toBe(201)
      expect((valid.body as { data: { url: string } }).data.url).toMatch(/^\/uploads\//)
      const invalid = await request(app)
        .post('/api/admin/uploads/images')
        .set('Authorization', `Bearer ${token}`)
        .attach('image', Buffer.from('text'), { filename: 'note.txt', contentType: 'text/plain' })
      expect(invalid.status).toBe(400)
      const spoofed = await request(app)
        .post('/api/admin/uploads/images')
        .set('Authorization', `Bearer ${token}`)
        .attach('image', Buffer.from('not-really-an-image'), {
          filename: 'spoofed.png',
          contentType: 'image/png',
        })
      expect(spoofed.status).toBe(400)
    } finally {
      delete process.env.UPLOAD_DIR
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('tìm kiếm toàn cục trả về sự kiện, CLB, bài viết và đồng nghiệp', async () => {
    const { app } = setup()
    const token = await login(app, 'ML-2022-084')
    const auth = { Authorization: `Bearer ${token}` }

    const activities = await request(app).get('/api/search?q=cầu').set(auth)
    expect(activities.status).toBe(200)
    const activityData = (
      activities.body as {
        data: {
          events: Array<{ id: string }>
          clubs: Array<{ id: string }>
        }
      }
    ).data
    expect(activityData.events.some((item) => item.id === 'api-cau-long-2026')).toBe(true)
    expect(activityData.clubs.some((item) => item.id === 'cau-long-chien-binh')).toBe(true)

    const postResults = await request(app).get('/api/search?q=rừng').set(auth)
    expect(
      (postResults.body as { data: { posts: Array<{ id: string }> } }).data.posts.some(
        (item) => item.id === 'post-green',
      ),
    ).toBe(true)

    const people = await request(app).get('/api/search?q=trần thu').set(auth)
    const peopleData = (
      people.body as {
        data: { people: Array<{ employee_id: string }> }
      }
    ).data.people
    expect(peopleData.some((item) => item.employee_id === 'ML-HR-001')).toBe(true)
    expect(peopleData.some((item) => item.employee_id === 'ML-2022-084')).toBe(false)

    expect((await request(app).get('/api/search').set(auth)).body).toMatchObject({
      data: { events: [], clubs: [], posts: [], people: [] },
    })
  })

  it('trả danh bạ đồng nghiệp, loại tài khoản hiện tại', async () => {
    const { app } = setup()
    const token = await login(app, 'ML-2022-084')
    const auth = { Authorization: `Bearer ${token}` }
    const response = await request(app).get('/api/users/colleagues?q=Trần').set(auth)
    expect(response.status).toBe(200)
    const data = (
      response.body as {
        data: Array<{ employee_id: string }>
      }
    ).data
    expect(data.some((item) => item.employee_id === 'ML-HR-001')).toBe(true)
    expect(data.some((item) => item.employee_id === 'ML-2022-084')).toBe(false)
  })

  it('lưu onboarding và tự động ghi danh CLB được chọn', async () => {
    const { app } = setup()
    const token = await login(app, 'ML-2022-084')
    const auth = { Authorization: `Bearer ${token}` }
    const saved = await request(app)
      .post('/api/auth/onboarding')
      .set(auth)
      .send({
        interests: ['Sách & Trà', 'Cầu lông & Thể thao', 'AI & Công nghệ'],
        timeSlots: ['Sau giờ làm'],
        communitySuggestions: ['club-cau-long'],
        notifications: {
          eventReminders: true,
          clubUpdates: true,
          appreciationFromColleagues: true,
          syncTeamsCalendar: false,
        },
      })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({
      data: { completedOnboarding: true, joinedClubIds: ['cau-long-chien-binh'] },
    })

    const clubs = await request(app).get('/api/clubs').set(auth)
    expect(
      (clubs.body as { data: Array<{ id: string; is_joined: number }> }).data.find(
        (club) => club.id === 'cau-long-chien-binh',
      )?.is_joined,
    ).toBe(1)

    const relogin = await request(app)
      .post('/api/auth/mock-login')
      .send({ employeeId: 'ML-2022-084' })
    expect(
      (relogin.body as { user: { completedOnboarding: boolean } }).user.completedOnboarding,
    ).toBe(true)
  })

  it('HR check-in vé qua mã QR và chặn quét trùng', async () => {
    const { app, database } = setup()
    const employeeToken = await login(app, 'ML-2022-084')
    const hrToken = await login(app, 'ML-HR-001')
    const registered = await request(app)
      .post('/api/events/api-cau-long-2026/register')
      .set('Authorization', `Bearer ${employeeToken}`)
    const registrationId = (registered.body as { data: { id: string } }).data.id

    expect(
      (
        await request(app)
          .post('/api/admin/checkin')
          .set('Authorization', `Bearer ${employeeToken}`)
          .send({ code: registrationId })
      ).status,
    ).toBe(403)

    const checkedIn = await request(app)
      .post('/api/admin/checkin')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ code: `mylan-connect://ticket/${registrationId}` })
    expect(checkedIn.status).toBe(200)
    expect(checkedIn.body).toMatchObject({
      data: {
        status: 'CHECKED_IN',
        attendee: { employeeId: 'ML-2022-084' },
        event: { id: 'api-cau-long-2026' },
      },
    })

    const duplicate = await request(app)
      .post(`/api/registrations/${registrationId}/checkin`)
      .set('Authorization', `Bearer ${hrToken}`)
    expect(duplicate.status).toBe(409)
    expect((duplicate.body as { error: string }).error).toBe('ALREADY_CHECKED_IN')

    const mine = await request(app)
      .get('/api/registrations/me')
      .set('Authorization', `Bearer ${employeeToken}`)
    expect(
      (mine.body as { data: Array<{ id: string; status: string }> }).data.find(
        (item) => item.id === registrationId,
      )?.status,
    ).toBe('CHECKED_IN')

    const cancelAfterCheckin = await request(app)
      .delete(`/api/registrations/${registrationId}`)
      .set('Authorization', `Bearer ${employeeToken}`)
    expect(cancelAfterCheckin.status).toBe(409)
    expect((cancelAfterCheckin.body as { error: string }).error).toBe('ALREADY_CHECKED_IN')
    const afterCancelAttempt = await database.get<{ checked_in_at: string | null; status: string }>(
      'SELECT checked_in_at,status FROM registrations WHERE id=?',
      [registrationId],
    )
    expect(afterCancelAttempt?.status).toBe('CHECKED_IN')
    expect(afterCancelAttempt?.checked_in_at).toBeTruthy()

    const beforeRetry = await database.get<{ checked_in_at: string | null }>(
      'SELECT checked_in_at FROM registrations WHERE id=?',
      [registrationId],
    )
    const beforeCount = await database.get<{ registered_count: number }>(
      'SELECT registered_count FROM events WHERE id=?',
      ['api-cau-long-2026'],
    )
    const reregister = await request(app)
      .post('/api/events/api-cau-long-2026/register')
      .set('Authorization', `Bearer ${employeeToken}`)
    expect(reregister.status).toBe(409)
    expect((reregister.body as { error: string }).error).toBe('ALREADY_CHECKED_IN')

    const afterRetryMine = await request(app)
      .get('/api/registrations/me')
      .set('Authorization', `Bearer ${employeeToken}`)
    expect(
      (afterRetryMine.body as { data: Array<{ id: string; status: string }> }).data.find(
        (item) => item.id === registrationId,
      )?.status,
    ).toBe('CHECKED_IN')
    const afterRetry = await database.get<{ checked_in_at: string | null; status: string }>(
      'SELECT checked_in_at,status FROM registrations WHERE id=?',
      [registrationId],
    )
    expect(afterRetry?.status).toBe('CHECKED_IN')
    expect(afterRetry?.checked_in_at).toBe(beforeRetry?.checked_in_at)
    const afterCount = await database.get<{ registered_count: number }>(
      'SELECT registered_count FROM events WHERE id=?',
      ['api-cau-long-2026'],
    )
    expect(afterCount?.registered_count).toBe(beforeCount?.registered_count)

    expect(
      (
        await request(app)
          .post('/api/admin/checkin')
          .set('Authorization', `Bearer ${hrToken}`)
          .send({ code: 'khong-ton-tai' })
      ).status,
    ).toBe(404)
  })

  it('check-in bằng short_code 12 ký tự và không còn khớp prefix id', async () => {
    const { app } = setup()
    const employeeToken = await login(app, 'ML-2022-084')
    const hrToken = await login(app, 'ML-HR-001')
    const registered = await request(app)
      .post('/api/events/api-ai-workshop-2026/register')
      .set('Authorization', `Bearer ${employeeToken}`)
    expect(registered.status).toBe(201)
    const { id, shortCode } = (registered.body as { data: { id: string; shortCode: string } }).data
    expect(shortCode).toMatch(/^[A-F0-9]{12}$/)

    const prefix = await request(app)
      .post('/api/admin/checkin')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ code: 'REGISTRATION' })
    expect(prefix.status).toBe(404)

    const checkedIn = await request(app)
      .post('/api/admin/checkin')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ code: shortCode })
    expect(checkedIn.status).toBe(200)
    expect(checkedIn.body).toMatchObject({
      data: { id, shortCode, status: 'CHECKED_IN' },
    })
  })

  it('giữ nguyên short_code khi hủy rồi đăng ký lại, vé cũ theo id vẫn check-in được', async () => {
    const { app, database } = setup()
    const employeeToken = await login(app, 'ML-2022-084')
    const hrToken = await login(app, 'ML-HR-001')
    const auth = { Authorization: `Bearer ${employeeToken}` }
    const first = await request(app).post('/api/events/api-cau-long-2026/register').set(auth)
    const { id, shortCode } = (first.body as { data: { id: string; shortCode: string } }).data
    expect((await request(app).delete(`/api/registrations/${id}`).set(auth)).status).toBe(200)

    const again = await request(app).post('/api/events/api-cau-long-2026/register').set(auth)
    expect(again.status).toBe(201)
    expect(again.body).toMatchObject({ data: { id, shortCode } })
    const reRegistered = await database.get<{ checked_in_at: string | null }>(
      'SELECT checked_in_at FROM registrations WHERE id=?',
      [id],
    )
    expect(reRegistered?.checked_in_at).toBeNull()

    const checkedInById = await request(app)
      .post('/api/admin/checkin')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ code: id })
    expect(checkedInById.status).toBe(200)
    expect(checkedInById.body).toMatchObject({ data: { id, shortCode } })
  })

  it('HR đọc metrics và xuất báo cáo CSV, nhân viên bị chặn', async () => {
    const { app } = setup()
    const hrToken = await login(app, 'ML-HR-001')
    const employeeToken = await login(app, 'ML-2022-084')
    const auth = { Authorization: `Bearer ${hrToken}` }

    const metrics = await request(app).get('/api/admin/metrics').set(auth)
    expect(metrics.status).toBe(200)
    expect(metrics.body).toMatchObject({
      data: {
        events: { total: 2 },
        clubs: { active: 4 },
      },
    })
    expect((metrics.body as { data: { weeklyTrend: unknown[] } }).data.weeklyTrend).toHaveLength(8)

    const report = await request(app).get('/api/admin/reports').set(auth)
    expect(report.status).toBe(200)
    expect(
      (report.body as { data: { categories: unknown[] } }).data.categories.length,
    ).toBeGreaterThan(0)

    const exported = await request(app).get('/api/admin/reports/export').set(auth)
    expect(exported.status).toBe(200)
    expect(exported.headers['content-type']).toContain('text/csv')
    expect(exported.text).toContain('Báo cáo gắn kết Mỹ Lan Connect')

    expect(
      (await request(app).get('/api/admin/metrics').set('Authorization', `Bearer ${employeeToken}`))
        .status,
    ).toBe(403)
  })

  it('chỉ cho đăng nhập mock trong development/test khi bật ALLOW_MOCK_LOGIN', async () => {
    const previousNodeEnv = process.env.NODE_ENV
    const previousAllow = process.env.ALLOW_MOCK_LOGIN
    try {
      process.env.NODE_ENV = 'production'
      process.env.ALLOW_MOCK_LOGIN = 'true'
      const blockedInProduction = await request(setup().app)
        .post('/api/auth/mock-login')
        .send({ employeeId: 'ML-2022-084' })
      expect(blockedInProduction.status).toBe(404)
      expect((blockedInProduction.body as { error: string }).error).toBe('AUTH_METHOD_DISABLED')

      delete process.env.ALLOW_MOCK_LOGIN
      const blockedWithoutFlag = await request(setup().app)
        .post('/api/auth/mock-login')
        .send({ employeeId: 'ML-2022-084' })
      expect(blockedWithoutFlag.status).toBe(404)

      process.env.NODE_ENV = 'test'
      process.env.ALLOW_MOCK_LOGIN = 'true'
      const allowed = await request(setup().app)
        .post('/api/auth/mock-login')
        .send({ employeeId: 'ML-2022-084' })
      expect(allowed.status).toBe(200)

      delete process.env.ALLOW_MOCK_LOGIN
      const blockedInTest = await request(setup().app)
        .post('/api/auth/mock-login')
        .send({ employeeId: 'ML-2022-084' })
      expect(blockedInTest.status).toBe(404)
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = previousNodeEnv
      if (previousAllow === undefined) delete process.env.ALLOW_MOCK_LOGIN
      else process.env.ALLOW_MOCK_LOGIN = previousAllow
    }
  })

  it('báo trạng thái SSO và chuyển hướng khi chưa cấu hình Microsoft', async () => {
    const { app } = setup()
    const status = await request(app).get('/api/auth/microsoft/status')
    expect(status.body).toMatchObject({ data: { configured: false } })
    const started = await request(app).get('/api/auth/microsoft/start')
    expect(started.status).toBe(302)
    expect(started.headers.location).toContain('/login?sso=not_configured')
  })

  it('MHC: hội viên bắt buộc chọn CLB, báo vắng và nhận lịch rèn luyện', async () => {
    const { app } = setup()
    const employeeToken = await login(app, 'ML-2022-084')
    const auth = { Authorization: `Bearer ${employeeToken}` }

    const me = await request(app).get('/api/mhc/me').set(auth)
    expect(me.status).toBe(200)
    expect(me.body).toMatchObject({
      data: {
        isMember: true,
        requiredSelection: true,
        member: { employeeId: 'ML-2022-084', reasonIn: 'Mỡ máu nhẹ' },
      },
    })
    const meData = (
      me.body as {
        data: { eligibleClubs: Array<{ id: string }> }
      }
    ).data
    expect(meData.eligibleClubs.map((club) => club.id)).toEqual(
      expect.arrayContaining(['cau-long-chien-binh', 'eco-run', 'bong-da']),
    )

    const ineligible = await request(app)
      .post('/api/mhc/assign-club')
      .set(auth)
      .send({ clubId: 'sach-tra' })
    expect(ineligible.status).toBe(400)
    expect((ineligible.body as { error: string }).error).toBe('CLUB_NOT_ELIGIBLE')

    const assigned = await request(app)
      .post('/api/mhc/assign-club')
      .set(auth)
      .send({ clubId: 'cau-long-chien-binh' })
    expect(assigned.status).toBe(200)
    expect(assigned.body).toMatchObject({
      data: { clubId: 'cau-long-chien-binh', clubName: 'CLB Cầu lông Chiến Binh' },
    })

    const afterAssign = await request(app).get('/api/mhc/me').set(auth)
    expect(afterAssign.body).toMatchObject({
      data: {
        requiredSelection: false,
        assignment: { clubId: 'cau-long-chien-binh' },
      },
    })
    const afterData = (
      afterAssign.body as {
        data: { upcomingSessions: Array<{ id: string; mhcRequired: boolean }> }
      }
    ).data
    const targetSession = afterData.upcomingSessions.find(
      (session) => session.mhcRequired && session.id.startsWith('session-cau-long'),
    )
    expect(targetSession).toBeTruthy()

    const absence = await request(app)
      .post(`/api/mhc/sessions/${targetSession?.id}/absence`)
      .set(auth)
      .send({ reason: 'Bận việc gia đình' })
    expect(absence.status).toBe(200)
    expect((absence.body as { data: { status: string } }).data.status).toBe('EXCUSED')

    const sessions = await request(app).get('/api/clubs/sessions').set(auth)
    const sessionData = (
      sessions.body as {
        data: Array<{ id: string; attendanceStatus: string | null }>
      }
    ).data
    expect(sessionData.find((session) => session.id === targetSession?.id)?.attendanceStatus).toBe(
      'EXCUSED',
    )

    const changed = await request(app)
      .post('/api/mhc/assign-club')
      .set(auth)
      .send({ clubId: 'eco-run' })
    expect(changed.status).toBe(200)
    expect((changed.body as { data: { clubName: string } }).data.clubName).toContain('Eco Run')
    const afterChange = await request(app).get('/api/mhc/me').set(auth)
    expect(afterChange.body).toMatchObject({
      data: { assignment: { clubId: 'eco-run' } },
    })
  })

  it('MHC: HR quản lý hội viên và che dữ liệu sức khỏe khi thiếu quyền MHC_MANAGER', async () => {
    const { app, database } = setup()
    const hrToken = await login(app, 'ML-HR-001')
    const hrAuth = { Authorization: `Bearer ${hrToken}` }

    const list = await request(app).get('/api/admin/mhc/members').set(hrAuth)
    expect(list.status).toBe(200)
    expect((list.body as { meta: { canViewSensitive: boolean } }).meta.canViewSensitive).toBe(true)
    const listData = (
      list.body as {
        data: Array<{
          id: string
          employeeId: string
          reasonIn: string | null
          sensitiveMasked: boolean
          screening: { riskLevel: string | null } | null
          assignment: { clubName: string } | null
        }>
      }
    ).data
    expect(listData).toHaveLength(5)
    const han = listData.find((member) => member.employeeId === 'MLG00033')
    expect(han?.reasonIn).toBe('Viêm gan')
    expect(han?.screening?.riskLevel).toBe('HIGH')
    expect(han?.assignment?.clubName).toContain('Cầu lông')

    const created = await request(app).post('/api/admin/mhc/members').set(hrAuth).send({
      employeeId: 'ML-HR-001',
      sport: 'Yoga',
      reasonIn: 'Căng thẳng kéo dài',
      screeningYear: 2026,
      riskLevel: 'LOW',
      screeningReason: 'Căng thẳng kéo dài',
      clubId: 'eco-run',
    })
    expect(created.status).toBe(201)
    expect((created.body as { data: { reasonIn: string } }).data.reasonIn).toBe(
      'Căng thẳng kéo dài',
    )
    const createdId = (created.body as { data: { id: string } }).data.id

    const left = await request(app)
      .patch(`/api/admin/mhc/members/${createdId}`)
      .set(hrAuth)
      .send({ status: 'LEFT', reasonOut: 'Đã ổn định sức khỏe' })
    expect(left.status).toBe(200)
    expect(left.body).toMatchObject({
      data: { status: 'LEFT', assignment: null },
    })
    expect((left.body as { data: { leftAt: string } }).data.leftAt).toBeTruthy()

    await database.run('UPDATE users SET roles=? WHERE employee_id=?', [
      JSON.stringify(['EMPLOYEE', 'HR']),
      'ML-HR-001',
    ])
    const maskedToken = await login(app, 'ML-HR-001')
    const maskedAuth = { Authorization: `Bearer ${maskedToken}` }
    const maskedList = await request(app).get('/api/admin/mhc/members').set(maskedAuth)
    expect((maskedList.body as { meta: { canViewSensitive: boolean } }).meta.canViewSensitive).toBe(
      false,
    )
    const maskedHan = (
      maskedList.body as {
        data: Array<{
          employeeId: string
          reasonIn: string | null
          sensitiveMasked: boolean
          screening: { riskLevel: string | null } | null
        }>
      }
    ).data.find((member) => member.employeeId === 'MLG00033')
    expect(maskedHan?.reasonIn).toBeNull()
    expect(maskedHan?.sensitiveMasked).toBe(true)
    expect(maskedHan?.screening?.riskLevel).toBeNull()

    await database.run(
      `INSERT INTO users
       (id,employee_id,full_name,email,department,job_title,site,company,roles,password_hash,completed_onboarding)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        'user-no-mhc-perm',
        'ML-9999-001',
        'Nguyễn Văn Kiểm Thử',
        'kiemthu@mylan.vn',
        'IT',
        'Tester',
        'KCN Long Đức, Trà Vinh',
        'Mỹ Lan Group',
        JSON.stringify(['EMPLOYEE']),
        'mock',
        1,
      ],
    )
    const forbidden = await request(app).post('/api/admin/mhc/members').set(maskedAuth).send({
      employeeId: 'ML-9999-001',
      reasonIn: 'Dữ liệu sức khỏe',
    })
    expect(forbidden.status).toBe(403)
    expect((forbidden.body as { error: string }).error).toBe('SENSITIVE_DATA_FORBIDDEN')

    const maskedExport = await request(app).get('/api/admin/mhc/export?year=2026').set(maskedAuth)
    expect(maskedExport.status).toBe(200)
    expect(maskedExport.text).not.toContain('Lý do gia nhập')
  })

  it('MHC: đổi CLB hoặc ra hội chỉ dọn membership do MHC gán', async () => {
    const { app, database } = setup()
    const hrToken = await login(app, 'ML-HR-001')
    const hrAuth = { Authorization: `Bearer ${hrToken}` }

    const moved = await request(app)
      .patch('/api/admin/mhc/members/mhc-1')
      .set(hrAuth)
      .send({ clubId: 'eco-run' })
    expect(moved.status).toBe(200)
    expect(moved.body).toMatchObject({ data: { assignment: { clubId: 'eco-run' } } })

    expect(
      await database.get('SELECT * FROM club_memberships WHERE club_id=? AND user_id=?', [
        'cau-long-chien-binh',
        'user-mhc-1',
      ]),
    ).toBeUndefined()
    expect(
      await database.get<{ source: string }>(
        'SELECT source FROM club_memberships WHERE club_id=? AND user_id=?',
        ['eco-run', 'user-mhc-1'],
      ),
    ).toMatchObject({ source: 'MHC' })
    expect(
      (
        await database.get<{ member_count: number }>('SELECT member_count FROM clubs WHERE id=?', [
          'cau-long-chien-binh',
        ])
      )?.member_count,
    ).toBe(77)
    expect(
      (
        await database.get<{ member_count: number }>('SELECT member_count FROM clubs WHERE id=?', [
          'eco-run',
        ])
      )?.member_count,
    ).toBe(146)

    const left = await request(app)
      .patch('/api/admin/mhc/members/mhc-1')
      .set(hrAuth)
      .send({ status: 'LEFT' })
    expect(left.status).toBe(200)
    expect(
      await database.get('SELECT * FROM club_memberships WHERE club_id=? AND user_id=?', [
        'eco-run',
        'user-mhc-1',
      ]),
    ).toBeUndefined()
    expect(
      (
        await database.get<{ member_count: number }>('SELECT member_count FROM clubs WHERE id=?', [
          'eco-run',
        ])
      )?.member_count,
    ).toBe(145)

    // user-employee tự tham gia cầu lông (source SELF) nên membership đó phải được giữ lại.
    const employeeMoved = await request(app)
      .patch('/api/admin/mhc/members/mhc-employee')
      .set(hrAuth)
      .send({ clubId: 'eco-run' })
    expect(employeeMoved.status).toBe(200)
    expect(
      await database.get<{ source: string }>(
        'SELECT source FROM club_memberships WHERE club_id=? AND user_id=?',
        ['cau-long-chien-binh', 'user-employee'],
      ),
    ).toMatchObject({ source: 'SELF' })
    expect(
      await database.get<{ source: string }>(
        'SELECT source FROM club_memberships WHERE club_id=? AND user_id=?',
        ['eco-run', 'user-employee'],
      ),
    ).toMatchObject({ source: 'MHC' })
  })

  it('MHC: cập nhật hồ sơ với CLB hiện tại không reset assignment', async () => {
    const { app, database } = setup()
    const hrToken = await login(app, 'ML-HR-001')
    const hrAuth = { Authorization: `Bearer ${hrToken}` }

    const before = await database.get<{ id: string; started_at: string }>(
      `SELECT id,started_at FROM mhc_club_assignments
        WHERE member_id=? AND ended_at IS NULL`,
      ['mhc-2'],
    )
    const response = await request(app)
      .patch('/api/admin/mhc/members/mhc-2')
      .set(hrAuth)
      .send({ clubId: 'cau-long-chien-binh', sport: 'Bóng bàn' })
    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ data: { sport: 'Bóng bàn' } })

    const after = await database.get<{ id: string; started_at: string }>(
      `SELECT id,started_at FROM mhc_club_assignments
        WHERE member_id=? AND ended_at IS NULL`,
      ['mhc-2'],
    )
    expect(after?.id).toBe(before?.id)
    expect(after?.started_at).toBe(before?.started_at)
    expect(
      (
        await database.get<{ count: number }>(
          'SELECT COUNT(*) AS count FROM mhc_club_assignments WHERE member_id=?',
          ['mhc-2'],
        )
      )?.count,
    ).toBe(1)
    expect(
      (
        await database.get<{ member_count: number }>('SELECT member_count FROM clubs WHERE id=?', [
          'cau-long-chien-binh',
        ])
      )?.member_count,
    ).toBe(78)
  })

  it('MHC: HR không có MHC_MANAGER không xem/ghi được lý do sức khỏe', async () => {
    const { app, database } = setup()
    await database.run('UPDATE users SET roles=? WHERE id=?', [
      JSON.stringify(['EMPLOYEE', 'HR']),
      'user-hr',
    ])
    const token = await login(app, 'ML-HR-001')
    const auth = { Authorization: `Bearer ${token}` }

    const sessionDetail = await request(app)
      .get('/api/admin/mhc/sessions/session-cau-long-1006/attendance')
      .set(auth)
    expect(sessionDetail.status).toBe(200)
    const sessionRows = (
      sessionDetail.body as { data: { data: Array<{ employeeId: string; reason: string | null }> } }
    ).data.data
    expect(sessionRows.find((row) => row.employeeId === 'MLG00060')?.reason).toBeNull()

    const meetingDetail = await request(app)
      .get('/api/admin/mhc/meetings/meeting-mhc-2026-09-25/attendance')
      .set(auth)
    expect(meetingDetail.status).toBe(200)
    const meetingRows = (
      meetingDetail.body as { data: { data: Array<{ employeeId: string; reason: string | null }> } }
    ).data.data
    expect(meetingRows.find((row) => row.employeeId === 'MLG00179')?.reason).toBeNull()

    const memberReasonOut = await request(app)
      .patch('/api/admin/mhc/members/mhc-1')
      .set(auth)
      .send({ status: 'LEFT', reasonOut: 'Chuyển công tác' })
    expect(memberReasonOut.status).toBe(403)
    expect((memberReasonOut.body as { error: string }).error).toBe('SENSITIVE_DATA_FORBIDDEN')

    const attendanceWithReason = await request(app)
      .patch('/api/admin/mhc/attendance/attendance-2')
      .set(auth)
      .send({ status: 'ABSENT', reason: 'Lý do mới' })
    expect(attendanceWithReason.status).toBe(403)

    const attendanceWithoutReason = await request(app)
      .patch('/api/admin/mhc/attendance/attendance-2')
      .set(auth)
      .send({ status: 'EXCUSED' })
    expect(attendanceWithoutReason.status).toBe(200)
    expect((attendanceWithoutReason.body as { data: { status: string } }).data.status).toBe(
      'EXCUSED',
    )
    const stored = await database.get<{ reason: string | null }>(
      'SELECT reason FROM session_attendance WHERE id=?',
      ['attendance-2'],
    )
    expect(stored?.reason).toBe('Bận công tác')
  })

  it('MHC: tạo buổi tập, điểm danh, báo cáo, CSV, import và audit', async () => {
    const { app, database } = setup()
    const hrToken = await login(app, 'ML-HR-001')
    const hrAuth = { Authorization: `Bearer ${hrToken}` }

    const createdSession = await request(app).post('/api/admin/mhc/sessions').set(hrAuth).send({
      clubId: 'eco-run',
      title: 'Chạy bộ cuối tuần',
      startsAt: '2026-11-08T06:00:00+07:00',
      endsAt: '2026-11-08T07:30:00+07:00',
      location: 'Cổng KCN Long Đức',
      topic: 'Chạy 10 km',
      coach: 'Phạm Quốc An',
      mhcRequired: true,
    })
    expect(createdSession.status).toBe(201)

    const detail = await request(app)
      .get('/api/admin/mhc/sessions/session-cau-long-1029/attendance')
      .set(hrAuth)
    expect(detail.status).toBe(200)
    const detailData = (
      detail.body as {
        data: {
          session: { id: string }
          data: Array<{ employeeId: string; status: string | null }>
        }
      }
    ).data
    expect(detailData.session.id).toBe('session-cau-long-1029')
    expect(detailData.data.map((member) => member.employeeId)).toEqual(
      expect.arrayContaining(['MLG00033', 'MLG00060', 'MLG00179']),
    )
    expect(detailData.data.some((member) => member.employeeId === 'MLG00532')).toBe(false)

    const marked = await request(app)
      .post('/api/admin/mhc/sessions/session-cau-long-1029/attendance')
      .set(hrAuth)
      .send({ employeeId: 'MLG00033', status: 'PRESENT', source: 'QR' })
    expect(marked.status).toBe(200)

    const absences = await request(app).get('/api/admin/mhc/absences').set(hrAuth)
    expect(absences.status).toBe(200)
    const absenceData = (
      absences.body as {
        data: Array<{
          employeeId: string
          status: string
          reason: string | null
          kind: string
          sessionTitle: string
          clubName: string
        }>
      }
    ).data
    expect(absenceData.some((row) => row.status === 'ABSENT')).toBe(true)
    expect(absenceData.some((row) => row.status === 'EXCUSED')).toBe(true)
    expect(absenceData.find((row) => row.employeeId === 'MLG00060')?.reason).toBe('Bận công tác')
    expect(
      absenceData.find(
        (row) => row.kind === 'MEETING' && row.employeeId === 'MLG00179' && row.status === 'ABSENT',
      ),
    ).toMatchObject({
      sessionTitle: 'Họp Hội MHC tháng 9/2026',
      clubName: 'Hội MHC',
    })

    const report = await request(app).get('/api/admin/mhc/reports?year=2026').set(hrAuth)
    expect(report.status).toBe(200)
    expect(report.body).toMatchObject({
      data: {
        summary: { activeMembers: 4, leftThisYear: 1, participatingCompanies: 1 },
      },
    })
    const reportData = (
      report.body as {
        data: {
          summary: { absences: number; attendanceRate: number }
          companies: unknown[]
          attendance: Array<{ kind: string; sessionTitle: string; employeeId: string }>
        }
      }
    ).data
    expect(reportData.summary.absences).toBe(3)
    expect(reportData.summary.attendanceRate).toBeGreaterThan(0)
    expect(reportData.companies).toHaveLength(1)
    expect(
      reportData.attendance.some(
        (row) =>
          row.kind === 'MEETING' &&
          row.sessionTitle === 'Họp Hội MHC tháng 9/2026' &&
          row.employeeId === 'MLG00179',
      ),
    ).toBe(true)

    const excusedMeeting = await request(app)
      .post('/api/admin/mhc/meetings/meeting-mhc-2026-09-25/attendance')
      .set(hrAuth)
      .send({ employeeId: 'MLG00060', status: 'EXCUSED' })
    expect(excusedMeeting.status).toBe(200)
    const excusedAbsences = await request(app)
      .get('/api/admin/mhc/absences?status=EXCUSED')
      .set(hrAuth)
    expect(
      (
        excusedAbsences.body as {
          data: Array<{ kind: string; employeeId: string; status: string }>
        }
      ).data.some(
        (row) =>
          row.kind === 'MEETING' && row.employeeId === 'MLG00060' && row.status === 'EXCUSED',
      ),
    ).toBe(true)

    const exported = await request(app).get('/api/admin/mhc/export?year=2026').set(hrAuth)
    expect(exported.status).toBe(200)
    expect(exported.headers['content-type']).toContain('text/csv')
    expect(exported.text).toContain('Mã nhân viên')
    expect(exported.text).toContain('Lý do gia nhập')
    expect(exported.text).toContain('Hàn Thanh Nhân')

    await database.run(
      `INSERT INTO users
       (id,employee_id,full_name,email,department,job_title,site,company,roles,password_hash,completed_onboarding)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        'user-import-mhc',
        'ML-9999-002',
        'Trần Văn Import',
        'import@mylan.vn',
        'IT',
        'Chuyên viên',
        'KCN Long Đức, Trà Vinh',
        'Mỹ Lan Group',
        JSON.stringify(['EMPLOYEE']),
        'mock',
        1,
      ],
    )
    const imported = await request(app)
      .post('/api/admin/mhc/import')
      .set(hrAuth)
      .send({
        rows: [
          {
            employeeId: 'ML-9999-002',
            reasonIn: 'Mỡ máu',
            sport: 'Chạy bộ',
            screeningYear: 2026,
            riskLevel: 'MEDIUM',
            screeningReason: 'Mỡ máu',
            clubId: 'eco-run',
          },
          { employeeId: 'ML-9999-002', sport: 'Chạy bộ' },
          { employeeId: 'ML-9999-404' },
        ],
      })
    expect(imported.status).toBe(200)
    expect(imported.body).toMatchObject({
      data: { imported: 1, skipped: 1 },
    })
    expect((imported.body as { data: { errors: unknown[] } }).data.errors).toHaveLength(1)

    const audit = await request(app).get('/api/admin/mhc/audit').set(hrAuth)
    expect(audit.status).toBe(200)
    const actions = (audit.body as { data: Array<{ action: string }> }).data.map(
      (row) => row.action,
    )
    expect(actions).toContain('MHC_CREATE_SESSION')
    expect(actions).toContain('MHC_ATTENDANCE')
    expect(actions).toContain('MHC_IMPORT_MEMBER')
    expect(actions).toContain('MHC_EXPORT')
  })

  it('proxy MLG API thật chỉ dành cho ADMIN và chặn path ngoài /api/auth', async () => {
    const { app, database } = setup()
    expect((await request(app).get('/api/real-mlg/status')).status).toBe(401)

    const employeeToken = await login(app, 'ML-2022-084')
    const hrToken = await login(app, 'ML-HR-001')
    expect(
      (
        await request(app)
          .get('/api/real-mlg/status')
          .set('Authorization', `Bearer ${employeeToken}`)
      ).status,
    ).toBe(403)
    expect(
      (
        await request(app)
          .post('/api/real-mlg/request')
          .set('Authorization', `Bearer ${hrToken}`)
          .send({ method: 'GET', path: '/api/auth/me' })
      ).status,
    ).toBe(403)

    await database.run('UPDATE users SET roles=? WHERE id=?', [
      JSON.stringify(['EMPLOYEE', 'HR', 'ADMIN']),
      'user-hr',
    ])
    const adminToken = await login(app, 'ML-HR-001')
    const adminAuth = { Authorization: `Bearer ${adminToken}` }
    const status = await request(app).get('/api/real-mlg/status').set(adminAuth)
    expect(status.status).toBe(200)
    expect(status.body).toMatchObject({
      data: { enabled: true, baseUrl: 'https://mlgauth.mylanhosting.com' },
    })

    const blocked = await request(app)
      .post('/api/real-mlg/request')
      .set(adminAuth)
      .send({ method: 'GET', path: 'https://evil.example/steal' })
    expect(blocked.status).toBe(400)
    expect((blocked.body as { error: string }).error).toBe('PATH_NOT_ALLOWED')
  })

  it('không đăng ký proxy MLG API thật ở production', async () => {
    const previousNodeEnv = process.env.NODE_ENV
    try {
      process.env.NODE_ENV = 'production'
      const { app } = setup()
      expect((await request(app).get('/api/real-mlg/status')).status).toBe(404)
      expect(
        (
          await request(app)
            .post('/api/real-mlg/request')
            .send({ method: 'GET', path: '/api/auth/me' })
        ).status,
      ).toBe(404)
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = previousNodeEnv
    }
  })

  it('proxy chuyển Bearer token và giữ nguyên status/body thật', async () => {
    const { app, database } = setup()
    await database.run('UPDATE users SET roles=? WHERE id=?', [
      JSON.stringify(['EMPLOYEE', 'HR', 'ADMIN']),
      'user-hr',
    ])
    const adminToken = await login(app, 'ML-HR-001')
    const adminAuth = { Authorization: `Bearer ${adminToken}` }
    const fetchMock = vi.fn((url: string | URL, init?: RequestInit) => {
      const target = url instanceof URL ? url.toString() : url
      const headers = (init?.headers ?? {}) as Record<string, string>
      expect(target).toBe('https://mlgauth.mylanhosting.com/api/auth/me')
      expect(headers.Authorization).toBe('Bearer real-mlg-token')
      return Promise.resolve(
        new Response(JSON.stringify({ success: true, data: { employeeCode: 'ML-2022-084' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      const response = await request(app).post('/api/real-mlg/request').set(adminAuth).send({
        method: 'GET',
        path: '/api/auth/me',
        token: 'real-mlg-token',
      })
      expect(response.status).toBe(200)
      expect(response.body).toMatchObject({
        data: {
          status: 200,
          ok: true,
          body: { success: true, data: { employeeCode: 'ML-2022-084' } },
        },
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('MHC: cập nhật CLB đủ điều kiện và chặn nhân viên vào quản trị', async () => {
    const { app } = setup()
    const employeeToken = await login(app, 'ML-2022-084')
    const employeeAuth = { Authorization: `Bearer ${employeeToken}` }
    expect((await request(app).get('/api/admin/mhc/members').set(employeeAuth)).status).toBe(403)

    const hrToken = await login(app, 'ML-HR-001')
    const updated = await request(app)
      .patch('/api/admin/mhc/clubs/sach-tra')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ mhcEligible: true })
    expect(updated.status).toBe(200)

    const me = await request(app).get('/api/mhc/me').set(employeeAuth)
    expect(
      (
        me.body as {
          data: { eligibleClubs: Array<{ id: string }> }
        }
      ).data.eligibleClubs.some((club) => club.id === 'sach-tra'),
    ).toBe(true)
  })

  it('chỉ được đọc lời cảm ơn của chính mình', async () => {
    const { app } = setup()
    const token = await login(app, 'ML-2022-084')
    const auth = { Authorization: `Bearer ${token}` }

    const own = await request(app).get('/api/appreciations/ML-2022-084').set(auth)
    expect(own.status).toBe(200)
    expect(
      (own.body as { data: Array<{ id: string }> }).data.some((item) => item.id === 'thanks-1'),
    ).toBe(true)

    const other = await request(app).get('/api/appreciations/MLG00033').set(auth)
    expect(other.status).toBe(403)
    expect((other.body as { error: string }).error).toBe('FORBIDDEN')
  })
})
