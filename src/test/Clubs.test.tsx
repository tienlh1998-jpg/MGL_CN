import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AppRoutes } from '@/app/router'
import { clearSession } from '@/features/auth/auth-storage'
import { clearClubMemberships } from '@/features/clubs'
import { clearCommunityStorage } from '@/features/community'
import { renderWithProviders } from '@/test/utils'

afterEach(() => {
  clearClubMemberships()
  clearCommunityStorage()
  clearSession()
})

describe('Clubs — khám phá và chi tiết', () => {
  it('render danh sách CLB và card điều hướng đúng', async () => {
    renderWithProviders(<AppRoutes />, { route: '/clubs', authed: true })

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Câu lạc bộ & Hội nhóm đam mê' }),
    ).toBeInTheDocument()
    const link = await screen.findByRole('link', {
      name: 'Xem chi tiết CLB Sách & Trà Mỹ Lan',
    })
    expect(link).toHaveAttribute('href', '/clubs/sach-tra')
    expect(screen.getByText('6 câu lạc bộ phù hợp')).toBeInTheDocument()

    await userEvent.click(link)
    expect(
      await screen.findByRole('heading', { level: 1, name: 'CLB Sách & Trà Mỹ Lan' }),
    ).toBeInTheDocument()
  })

  it('tìm kiếm và lọc danh mục hoạt động', async () => {
    renderWithProviders(<AppRoutes />, { route: '/clubs', authed: true })
    await screen.findByRole('heading', { level: 1, name: 'Câu lạc bộ & Hội nhóm đam mê' })

    await userEvent.type(screen.getByRole('searchbox', { name: 'Tìm kiếm câu lạc bộ' }), 'cầu lông')
    expect(await screen.findByText('1 câu lạc bộ phù hợp')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Xem chi tiết CLB Cầu lông Chiến Binh' }),
    ).toBeInTheDocument()

    await userEvent.clear(screen.getByRole('searchbox', { name: 'Tìm kiếm câu lạc bộ' }))
    await userEvent.click(screen.getByRole('button', { name: 'Thiện nguyện' }))
    expect(
      await screen.findByRole('link', {
        name: 'Xem chi tiết Mỹ Lan Green Life & Thiện Nguyện',
      }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: 'Xem chi tiết CLB Sách & Trà Mỹ Lan' }),
    ).not.toBeInTheDocument()
  })

  it('direct route chi tiết render thông tin CLB và feed liên quan', async () => {
    renderWithProviders(<AppRoutes />, { route: '/clubs/sach-tra', authed: true })

    expect(
      await screen.findByRole('heading', { level: 1, name: 'CLB Sách & Trà Mỹ Lan' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Chị Nguyên Nguyễn')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: /Recap buổi trà đàm/ })).toBeInTheDocument()
  })

  it('tham gia CLB cập nhật số thành viên và giữ trạng thái sau reload', async () => {
    const first = renderWithProviders(<AppRoutes />, { route: '/clubs/sach-tra', authed: true })
    await screen.findByRole('heading', { level: 1, name: 'CLB Sách & Trà Mỹ Lan' })
    expect(screen.getByText('112 thành viên')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Đăng ký tham gia CLB' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Gửi yêu cầu' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Đang tham gia (Rời CLB)' })).toBeInTheDocument(),
    )
    expect(screen.getByText('113 thành viên')).toBeInTheDocument()

    first.unmount()
    renderWithProviders(<AppRoutes />, { route: '/clubs/sach-tra', authed: true })
    await screen.findByRole('heading', { level: 1, name: 'CLB Sách & Trà Mỹ Lan' })
    expect(await screen.findByRole('button', { name: 'Đang tham gia (Rời CLB)' })).toBeInTheDocument()
    expect(screen.getByText('113 thành viên')).toBeInTheDocument()
  })

  it('rời CLB cần xác nhận, hủy thì vẫn giữ thành viên', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderWithProviders(<AppRoutes />, { route: '/clubs/sach-tra', authed: true })
    await screen.findByRole('heading', { level: 1, name: 'CLB Sách & Trà Mỹ Lan' })

    await userEvent.click(screen.getByRole('button', { name: 'Đăng ký tham gia CLB' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Gửi yêu cầu' }))
    const leaveButton = await screen.findByRole('button', { name: 'Đang tham gia (Rời CLB)' })

    await userEvent.click(leaveButton)
    expect(screen.getByRole('button', { name: 'Đang tham gia (Rời CLB)' })).toBeInTheDocument()
    expect(screen.getByText('113 thành viên')).toBeInTheDocument()

    confirmSpy.mockReturnValue(true)
    await userEvent.click(screen.getByRole('button', { name: 'Đang tham gia (Rời CLB)' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Đăng ký tham gia CLB' })).toBeInTheDocument(),
    )
    expect(screen.getByText('112 thành viên')).toBeInTheDocument()
    confirmSpy.mockRestore()
  })

  it('khối gợi ý CLB theo đồng nghiệp cùng phòng ban', async () => {
    renderWithProviders(<AppRoutes />, { route: '/clubs', authed: true })

    expect(
      await screen.findByRole('heading', { name: 'Đồng nghiệp của bạn cũng tham gia' }),
    ).toBeInTheDocument()
    const suggestions = screen.getAllByRole('link', { name: /đồng nghiệp/ })
    expect(suggestions).toHaveLength(4)
    expect(suggestions[0]).toHaveAccessibleName(/CLB Sách & Trà Mỹ Lan.*14.*đồng nghiệp/)
    // CLB đã tham gia không xuất lại trong khối gợi ý.
    expect(suggestions.some((item) => /Cầu lông/.test(item.textContent ?? ''))).toBe(false)
  })

  it('gửi đề xuất CLB mới và hiện trạng thái tiếp nhận', async () => {
    renderWithProviders(<AppRoutes />, { route: '/clubs/propose', authed: true })
    await screen.findByRole('heading', { level: 1, name: 'Đề xuất thành lập CLB mới' })

    // Label có dấu * aria-hidden nên textContent dài hơn tên trường, phải khớp một phần.
    await userEvent.type(
      screen.getByLabelText(/Tên câu lạc bộ đề xuất/),
      'CLB Cờ vua Mỹ Lan',
    )
    await userEvent.type(
      screen.getByLabelText(/Mục tiêu và giá trị mang lại/),
      'Tạo sân chơi trí tuệ và kết nối đồng nghiệp.',
    )
    await userEvent.type(
      screen.getByLabelText(/Hoạt động dự kiến/),
      'Sinh hoạt hai tuần một lần và tổ chức giải nội bộ.',
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Gửi đề xuất đến Ban Văn hóa Doanh nghiệp' }),
    )

    expect(
      await screen.findByRole('heading', { name: 'Đã gửi đề xuất thành lập CLB' }),
    ).toBeInTheDocument()
  })
})
