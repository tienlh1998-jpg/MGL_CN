export type ApiMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

export type ApiGroup =
  | 'Health'
  | 'Auth'
  | 'Events & vé'
  | 'CLB & lịch'
  | 'Cộng đồng'
  | 'Gắn kết'
  | 'Tìm kiếm'
  | 'Hội MHC'
  | 'Quản trị'
  | 'Quản trị MHC'
  | 'Kiểm thử nội bộ (Dev Only)'

export interface ApiPathParam {
  name: string
  example: string
  description?: string
}

export interface ApiQueryParam {
  name: string
  example: string
  description?: string
}

export interface ApiEndpoint {
  id: string
  group: ApiGroup
  method: ApiMethod
  /** Path tương đối với API base (/api) — ví dụ /events */
  path: string
  title: string
  description: string
  auth?: boolean
  roles?: string[]
  pathParams?: ApiPathParam[]
  queryParams?: ApiQueryParam[]
  body?: string
}

export const API_GROUPS: ApiGroup[] = [
  'Health',
  'Auth',
  'Events & vé',
  'CLB & lịch',
  'Cộng đồng',
  'Gắn kết',
  'Tìm kiếm',
  'Hội MHC',
  'Quản trị',
  'Quản trị MHC',
  'Kiểm thử nội bộ (Dev Only)',
]

export const API_ENDPOINTS: ApiEndpoint[] = [
  {
    id: 'health',
    group: 'Health',
    method: 'GET',
    path: '/health',
    title: 'Health check',
    description: 'Kiểm tra API server đang chạy.',
    auth: false,
  },
  {
    id: 'health-ready',
    group: 'Health',
    method: 'GET',
    path: '/health/ready',
    title: 'Readiness check',
    description: 'Kiểm tra database, integrity và schema version hiện tại.',
    auth: false,
  },
  {
    id: 'auth-mock-login',
    group: 'Kiểm thử nội bộ (Dev Only)',
    method: 'POST',
    path: '/auth/mock-login',
    title: 'Đăng nhập thử nghiệm (Mock / Dev Only)',
    description:
      '[CHỈ DÙNG TRONG DEV/KIỂM THỬ NỘI BỘ] Đăng nhập trực tiếp bằng mã nhân viên mà không cần mật khẩu. Bị vô hiệu hóa hoàn toàn trên môi trường Production.',
    auth: false,
    body: `{
  "employeeId": "MLG00890"
}`,
  },
  {
    id: 'auth-request-otp',
    group: 'Auth',
    method: 'POST',
    path: '/auth/request-otp',
    title: 'Gửi OTP',
    description: 'Giả lập gửi OTP; kiểm tra mã nhân viên tồn tại.',
    auth: false,
    body: `{
  "employeeId": "ML-2022-084"
}`,
  },
  {
    id: 'auth-verify-otp',
    group: 'Auth',
    method: 'POST',
    path: '/auth/verify-otp',
    title: 'Xác thực OTP',
    description: 'OTP dev cố định: 202626.',
    auth: false,
    body: `{
  "employeeId": "ML-2022-084",
  "otp": "202626"
}`,
  },
  {
    id: 'auth-refresh',
    group: 'Auth',
    method: 'POST',
    path: '/auth/refresh',
    title: 'Refresh token',
    description: 'Xoay refresh token HttpOnly và cấp access token mới.',
    auth: false,
  },
  {
    id: 'auth-logout',
    group: 'Auth',
    method: 'POST',
    path: '/auth/logout',
    title: 'Đăng xuất',
    description: 'Thu hồi refresh session và xóa cookie.',
    auth: false,
  },
  {
    id: 'auth-onboarding',
    group: 'Auth',
    method: 'POST',
    path: '/auth/onboarding',
    title: 'Lưu onboarding',
    description: 'Lưu sở thích, khung giờ, thông báo và ghi danh CLB đã chọn.',
    body: `{
  "interests": ["Sách & Trà", "Cầu lông & Thể thao", "AI & Công nghệ"],
  "timeSlots": ["Sau giờ làm"],
  "communitySuggestions": ["club-cau-long"],
  "notifications": {
    "eventReminders": true,
    "clubUpdates": true,
    "appreciationFromColleagues": true,
    "syncTeamsCalendar": false
  }
}`,
  },
  {
    id: 'auth-ms-status',
    group: 'Auth',
    method: 'GET',
    path: '/auth/microsoft/status',
    title: 'Trạng thái Microsoft SSO',
    description: 'Cho biết server đã cấu hình Entra ID hay chưa.',
    auth: false,
  },
  {
    id: 'auth-ms-exchange',
    group: 'Auth',
    method: 'POST',
    path: '/auth/microsoft/exchange',
    title: 'Đổi mã SSO',
    description: 'Đổi mã trao đổi một lần (60 giây) thành session.',
    auth: false,
    body: `{
  "code": "mã-trao-đổi-từ-callback"
}`,
  },
  {
    id: 'events-list',
    group: 'Events & vé',
    method: 'GET',
    path: '/events',
    title: 'Danh sách sự kiện',
    description: 'Toàn bộ sự kiện, sắp xếp theo thời gian bắt đầu.',
  },
  {
    id: 'events-detail',
    group: 'Events & vé',
    method: 'GET',
    path: '/events/:id',
    title: 'Chi tiết sự kiện',
    description: 'Lấy một sự kiện theo ID.',
    pathParams: [{ name: 'id', example: 'api-cau-long-2026' }],
  },
  {
    id: 'events-create',
    group: 'Events & vé',
    method: 'POST',
    path: '/events',
    title: 'Tạo sự kiện',
    description: 'HR/ADMIN tạo sự kiện mới.',
    roles: ['HR', 'ADMIN'],
    body: `{
  "title": "Ngày hội sáng tạo Mỹ Lan 2026",
  "category": "CULTURE",
  "startAt": "2026-11-20T08:00:00+07:00",
  "endAt": "2026-11-20T17:00:00+07:00",
  "location": "Tòa Innovation",
  "capacity": 200,
  "description": "Ngày hội chia sẻ các sáng kiến nội bộ nổi bật.",
  "status": "PUBLISHED"
}`,
  },
  {
    id: 'events-register',
    group: 'Events & vé',
    method: 'POST',
    path: '/events/:id/register',
    title: 'Đăng ký sự kiện',
    description: 'Đăng ký idempotent; chặn đăng ký trùng.',
    pathParams: [{ name: 'id', example: 'api-cau-long-2026' }],
  },
  {
    id: 'registrations-me',
    group: 'Events & vé',
    method: 'GET',
    path: '/registrations/me',
    title: 'Vé của tôi',
    description: 'Danh sách đăng ký và trạng thái vé của tài khoản hiện tại.',
  },
  {
    id: 'registrations-cancel',
    group: 'Events & vé',
    method: 'DELETE',
    path: '/registrations/:id',
    title: 'Hủy đăng ký',
    description: 'Chuyển vé sang CANCELLED và giảm số chỗ đã đăng ký.',
    pathParams: [{ name: 'id', example: 'registration-xxxxxxxx', description: 'ID đăng ký' }],
  },
  {
    id: 'registrations-checkin',
    group: 'Events & vé',
    method: 'POST',
    path: '/registrations/:id/checkin',
    title: 'Check-in theo ID vé',
    description: 'HR/ADMIN xác nhận điểm danh sự kiện.',
    roles: ['HR', 'ADMIN'],
    pathParams: [{ name: 'id', example: 'registration-xxxxxxxx' }],
  },
  {
    id: 'admin-checkin',
    group: 'Events & vé',
    method: 'POST',
    path: '/admin/checkin',
    title: 'Check-in bằng mã QR',
    description: 'Quét/nhập mã QR; chặn quét trùng và vé đã hủy.',
    roles: ['HR', 'ADMIN'],
    body: `{
  "code": "mylan-connect://ticket/registration-xxxxxxxx"
}`,
  },
  {
    id: 'clubs-list',
    group: 'CLB & lịch',
    method: 'GET',
    path: '/clubs',
    title: 'Danh sách CLB',
    description: 'Trạng thái tham gia và mhc_eligible của từng CLB.',
  },
  {
    id: 'clubs-colleague-suggestions',
    group: 'CLB & lịch',
    method: 'GET',
    path: '/clubs/suggestions',
    title: 'Gợi ý CLB theo phòng ban',
    description:
      'Số đồng nghiệp cùng phòng ban đang sinh hoạt ở từng CLB; loại CLB riêng tư và CLB Hội MHC.',
  },
  {
    id: 'clubs-detail',
    group: 'CLB & lịch',
    method: 'GET',
    path: '/clubs/:id',
    title: 'Chi tiết CLB',
    description: 'Một CLB kèm trạng thái tham gia của người dùng; CLB riêng tư trả 404.',
    pathParams: [{ name: 'id', example: 'cau-long-chien-binh' }],
  },
  {
    id: 'clubs-join-request',
    group: 'CLB & lịch',
    method: 'POST',
    path: '/clubs/:id/join-request',
    title: 'Xin gia nhập CLB',
    description: 'Tạo yêu cầu tham gia cho Ban chủ nhiệm duyệt; gửi lại khi đang chờ không tạo bản trùng.',
    pathParams: [{ name: 'id', example: 'cau-long-chien-binh' }],
    body: `{
  "note": "Mình rảnh tối Thứ Năm, muốn tham gia sinh hoạt đều."
}`,
  },
  {
    id: 'clubs-join-request-cancel',
    group: 'CLB & lịch',
    method: 'DELETE',
    path: '/clubs/:id/join-request',
    title: 'Hủy yêu cầu tham gia',
    description: 'Rút lại yêu cầu đang chờ duyệt.',
    pathParams: [{ name: 'id', example: 'cau-long-chien-binh' }],
  },
  {
    id: 'clubs-leave',
    group: 'CLB & lịch',
    method: 'DELETE',
    path: '/clubs/:id/membership',
    title: 'Rời CLB',
    description: 'Thu hồi tư cách thành viên; Trưởng CLB và CLB Hội MHC không thể tự rời.',
    pathParams: [{ name: 'id', example: 'cau-long-chien-binh' }],
  },
  {
    id: 'clubs-proposal',
    group: 'CLB & lịch',
    method: 'POST',
    path: '/clubs/proposals',
    title: 'Đề xuất thành lập CLB',
    description: 'Gửi yêu cầu thành lập CLB mới.',
    body: `{
  "name": "CLB Cờ vua Mỹ Lan",
  "purpose": "Rèn luyện tư duy chiến thuật và kết nối đồng nghiệp.",
  "activities": "Sinh hoạt tối Thứ Tư hằng tuần và giải nội bộ.",
  "expectedMembers": 20,
  "category": "LEARNING",
  "proposerName": "Nguyễn Minh Anh"
}`,
  },
  {
    id: 'clubs-sessions',
    group: 'CLB & lịch',
    method: 'GET',
    path: '/clubs/sessions',
    title: 'Lịch sinh hoạt / rèn luyện',
    description: 'Buổi tập của các CLB đã tham gia và CLB MHC được phân.',
    queryParams: [
      { name: 'from', example: '2026-10-01T00:00:00+07:00' },
      { name: 'to', example: '2026-10-31T23:59:59+07:00' },
      { name: 'clubId', example: 'cau-long-chien-binh' },
    ],
  },
  {
    id: 'community-posts',
    group: 'Cộng đồng',
    method: 'GET',
    path: '/community/posts',
    title: 'Feed cộng đồng',
    description: 'Bài viết kèm lượt thích, bình luận và trạng thái like của bạn.',
  },
  {
    id: 'community-create',
    group: 'Cộng đồng',
    method: 'POST',
    path: '/community/posts',
    title: 'Đăng bài',
    description: 'Tạo bài chia sẻ cộng đồng.',
    body: `{
  "authorName": "Nguyễn Minh Anh",
  "authorDepartment": "Chuyển đổi số & Truyền thông nội bộ",
  "content": "Một ngày làm việc nhiều năng lượng."
}`,
  },
  {
    id: 'community-like',
    group: 'Cộng đồng',
    method: 'POST',
    path: '/community/posts/:id/like',
    title: 'Like / bỏ like',
    description: 'Bật/tắt lượt thích bài viết.',
    pathParams: [{ name: 'id', example: 'post-green' }],
  },
  {
    id: 'community-comment',
    group: 'Cộng đồng',
    method: 'POST',
    path: '/community/posts/:id/comments',
    title: 'Bình luận',
    description: 'Thêm bình luận vào bài viết.',
    pathParams: [{ name: 'id', example: 'post-green' }],
    body: `{
  "authorName": "Nguyễn Minh Anh",
  "content": "Cảm ơn mọi người!"
}`,
  },
  {
    id: 'notifications-list',
    group: 'Gắn kết',
    method: 'GET',
    path: '/notifications',
    title: 'Thông báo',
    description: 'Thông báo của tài khoản hiện tại, mới nhất trước.',
  },
  {
    id: 'notifications-read',
    group: 'Gắn kết',
    method: 'PATCH',
    path: '/notifications/:id/read',
    title: 'Đánh dấu đã đọc',
    description: 'Đánh dấu một thông báo đã đọc.',
    pathParams: [{ name: 'id', example: 'notification-1' }],
  },
  {
    id: 'notifications-read-all',
    group: 'Gắn kết',
    method: 'PATCH',
    path: '/notifications/read-all',
    title: 'Đọc tất cả',
    description: 'Đánh dấu toàn bộ thông báo đã đọc.',
  },
  {
    id: 'appreciations-list',
    group: 'Gắn kết',
    method: 'GET',
    path: '/appreciations/:employeeId',
    title: 'Lời cảm ơn của nhân viên',
    description: 'Danh sách lời cảm ơn gửi đến mã nhân viên.',
    pathParams: [{ name: 'employeeId', example: 'ML-2022-084' }],
  },
  {
    id: 'appreciations-create',
    group: 'Gắn kết',
    method: 'POST',
    path: '/appreciations',
    title: 'Gửi lời cảm ơn',
    description: 'Ghi nhận đóng góp của đồng nghiệp.',
    body: `{
  "fromName": "Nguyễn Minh Anh",
  "toEmployeeId": "ML-HR-001",
  "toName": "Trần Thu Hà",
  "message": "Cảm ơn chị đã hỗ trợ chương trình văn hóa.",
  "value": "Tận tâm & Hợp tác"
}`,
  },
  {
    id: 'search',
    group: 'Tìm kiếm',
    method: 'GET',
    path: '/search',
    title: 'Tìm kiếm toàn cục',
    description: 'Tìm sự kiện, CLB, bài viết và đồng nghiệp.',
    queryParams: [{ name: 'q', example: 'cầu lông' }],
  },
  {
    id: 'colleagues',
    group: 'Tìm kiếm',
    method: 'GET',
    path: '/users/colleagues',
    title: 'Danh bạ đồng nghiệp',
    description: 'Tìm đồng nghiệp theo tên, mã, phòng ban.',
    queryParams: [{ name: 'q', example: 'Trần' }],
  },
  {
    id: 'mhc-me',
    group: 'Hội MHC',
    method: 'GET',
    path: '/mhc/me',
    title: 'Hồ sơ Hội MHC của tôi',
    description: 'Trạng thái hội viên, CLB, buổi tập, điểm danh và điểm rèn luyện.',
  },
  {
    id: 'mhc-assign-club',
    group: 'Hội MHC',
    method: 'POST',
    path: '/mhc/assign-club',
    title: 'Chọn CLB rèn luyện',
    description: 'Bắt buộc với hội viên MHC đang hoạt động; giữ lịch sử khi đổi CLB.',
    body: `{
  "clubId": "cau-long-chien-binh",
  "reason": "Phù hợp lịch làm việc"
}`,
  },
  {
    id: 'mhc-absence',
    group: 'Hội MHC',
    method: 'POST',
    path: '/mhc/sessions/:id/absence',
    title: 'Báo vắng buổi tập',
    description: 'Hội viên báo vắng buổi thuộc CLB được phân.',
    pathParams: [{ name: 'id', example: 'session-cau-long-1029' }],
    body: `{
  "reason": "Bận việc gia đình"
}`,
  },
  {
    id: 'admin-metrics',
    group: 'Quản trị',
    method: 'GET',
    path: '/admin/metrics',
    title: 'Metrics tổng quan',
    description: 'KPI, xu hướng, khối ban, CLB và hàng đợi phê duyệt.',
    roles: ['HR', 'ADMIN'],
  },
  {
    id: 'admin-reports',
    group: 'Quản trị',
    method: 'GET',
    path: '/admin/reports',
    title: 'Báo cáo JSON',
    description: 'Báo cáo gắn kết từ dữ liệu thật.',
    roles: ['HR', 'ADMIN'],
    queryParams: [{ name: 'year', example: '2026' }],
  },
  {
    id: 'admin-reports-export',
    group: 'Quản trị',
    method: 'GET',
    path: '/admin/reports/export',
    title: 'Xuất báo cáo CSV',
    description: 'Tải CSV báo cáo gắn kết.',
    roles: ['HR', 'ADMIN'],
    queryParams: [{ name: 'year', example: '2026' }],
  },
  {
    id: 'admin-approvals',
    group: 'Quản trị',
    method: 'GET',
    path: '/admin/approvals',
    title: 'Yêu cầu chờ duyệt',
    description: 'Danh sách approvals.',
    roles: ['HR', 'ADMIN'],
  },
  {
    id: 'admin-approval-update',
    group: 'Quản trị',
    method: 'PATCH',
    path: '/admin/approvals/:id',
    title: 'Duyệt / từ chối',
    description: 'Cập nhật trạng thái yêu cầu.',
    roles: ['HR', 'ADMIN'],
    pathParams: [{ name: 'id', example: 'approval-club-chess' }],
    body: `{
  "status": "APPROVED"
}`,
  },
  {
    id: 'admin-settings',
    group: 'Quản trị',
    method: 'GET',
    path: '/admin/settings',
    title: 'Cài đặt hệ thống',
    description: 'Đọc cấu hình thông báo, check-in và phê duyệt.',
    roles: ['HR', 'ADMIN'],
  },
  {
    id: 'admin-settings-update',
    group: 'Quản trị',
    method: 'PUT',
    path: '/admin/settings',
    title: 'Lưu cài đặt',
    description: 'Cập nhật cấu hình hệ thống.',
    roles: ['HR', 'ADMIN'],
    body: `{
  "emailNotifications": true,
  "approvalDigest": true,
  "automaticCheckin": true,
  "requireTwoApprovers": false
}`,
  },
  {
    id: 'admin-users',
    group: 'Quản trị',
    method: 'GET',
    path: '/admin/users',
    title: 'Danh sách người dùng',
    description: 'Tài khoản và vai trò.',
    roles: ['HR', 'ADMIN'],
  },
  {
    id: 'admin-user-roles',
    group: 'Quản trị',
    method: 'PATCH',
    path: '/admin/users/:id/roles',
    title: 'Cập nhật vai trò',
    description: 'Gán lại danh sách vai trò.',
    roles: ['HR', 'ADMIN'],
    pathParams: [{ name: 'id', example: 'user-employee' }],
    body: `{
  "roles": ["EMPLOYEE"]
}`,
  },
  {
    id: 'admin-mhc-members',
    group: 'Quản trị MHC',
    method: 'GET',
    path: '/admin/mhc/members',
    title: 'Danh sách hội viên MHC',
    description: 'Tìm/lọc hội viên; dữ liệu sức khỏe được che nếu thiếu role MHC_MANAGER.',
    roles: ['HR', 'ADMIN', 'MHC_MANAGER'],
    queryParams: [
      { name: 'q', example: 'Hàn' },
      { name: 'status', example: 'ACTIVE' },
      { name: 'clubId', example: 'cau-long-chien-binh' },
    ],
  },
  {
    id: 'admin-mhc-member-create',
    group: 'Quản trị MHC',
    method: 'POST',
    path: '/admin/mhc/members',
    title: 'Thêm hội viên MHC',
    description: 'Thêm nhân viên sau đợt sàng lọc; có thể phân CLB ngay.',
    roles: ['HR', 'ADMIN', 'MHC_MANAGER'],
    body: `{
  "employeeId": "ML-HR-001",
  "reasonIn": "Căng thẳng kéo dài",
  "sport": "Yoga",
  "screeningYear": 2026,
  "riskLevel": "LOW",
  "screeningReason": "Căng thẳng kéo dài",
  "clubId": "eco-run"
}`,
  },
  {
    id: 'admin-mhc-member-update',
    group: 'Quản trị MHC',
    method: 'PATCH',
    path: '/admin/mhc/members/:id',
    title: 'Cập nhật hội viên MHC',
    description: 'Đổi trạng thái, CLB, môn thể thao, ghi chú hoặc dữ liệu sàng lọc.',
    roles: ['HR', 'ADMIN', 'MHC_MANAGER'],
    pathParams: [{ name: 'id', example: 'mhc-employee' }],
    body: `{
  "status": "LEFT",
  "reasonOut": "Đã ổn định sức khỏe"
}`,
  },
  {
    id: 'admin-mhc-sessions',
    group: 'Quản trị MHC',
    method: 'GET',
    path: '/admin/mhc/sessions',
    title: 'Lịch rèn luyện MHC',
    description: 'Danh sách buổi tập và số lượng điểm danh.',
    roles: ['HR', 'ADMIN', 'MHC_MANAGER'],
    queryParams: [
      { name: 'from', example: '2026-10-01T00:00:00+07:00' },
      { name: 'to', example: '2026-10-31T23:59:59+07:00' },
      { name: 'clubId', example: 'cau-long-chien-binh' },
    ],
  },
  {
    id: 'admin-mhc-session-create',
    group: 'Quản trị MHC',
    method: 'POST',
    path: '/admin/mhc/sessions',
    title: 'Tạo buổi tập',
    description: 'Tạo buổi sinh hoạt; gắn cờ bắt buộc với hội viên MHC.',
    roles: ['HR', 'ADMIN', 'MHC_MANAGER'],
    body: `{
  "clubId": "eco-run",
  "title": "Chạy bộ cuối tuần",
  "startsAt": "2026-11-08T06:00:00+07:00",
  "endsAt": "2026-11-08T07:30:00+07:00",
  "location": "Cổng KCN Long Đức",
  "topic": "Chạy 10 km",
  "coach": "Phạm Quốc An",
  "mhcRequired": true
}`,
  },
  {
    id: 'admin-mhc-session-update',
    group: 'Quản trị MHC',
    method: 'PATCH',
    path: '/admin/mhc/sessions/:id',
    title: 'Cập nhật buổi tập',
    description: 'Đổi thời gian, trạng thái hoặc cờ bắt buộc.',
    roles: ['HR', 'ADMIN', 'MHC_MANAGER'],
    pathParams: [{ name: 'id', example: 'session-cau-long-1029' }],
    body: `{
  "status": "CANCELLED"
}`,
  },
  {
    id: 'admin-mhc-attendance-list',
    group: 'Quản trị MHC',
    method: 'GET',
    path: '/admin/mhc/sessions/:id/attendance',
    title: 'Danh sách điểm danh',
    description: 'Hội viên được phân vào CLB của buổi tập và trạng thái điểm danh.',
    roles: ['HR', 'ADMIN', 'MHC_MANAGER'],
    pathParams: [{ name: 'id', example: 'session-cau-long-1029' }],
  },
  {
    id: 'admin-mhc-attendance-mark',
    group: 'Quản trị MHC',
    method: 'POST',
    path: '/admin/mhc/sessions/:id/attendance',
    title: 'Điểm danh',
    description: 'Ghi nhận có mặt/vắng/có phép theo mã nhân viên.',
    roles: ['HR', 'ADMIN', 'MHC_MANAGER'],
    pathParams: [{ name: 'id', example: 'session-cau-long-1029' }],
    body: `{
  "employeeId": "MLG00033",
  "status": "PRESENT",
  "source": "QR"
}`,
  },
  {
    id: 'admin-mhc-attendance-update',
    group: 'Quản trị MHC',
    method: 'PATCH',
    path: '/admin/mhc/attendance/:id',
    title: 'Sửa điểm danh',
    description: 'Cập nhật trạng thái và lý do của một bản ghi điểm danh.',
    roles: ['HR', 'ADMIN', 'MHC_MANAGER'],
    pathParams: [{ name: 'id', example: 'attendance-1' }],
    body: `{
  "status": "EXCUSED",
  "reason": "Khám bệnh"
}`,
  },
  {
    id: 'admin-mhc-absences',
    group: 'Quản trị MHC',
    method: 'GET',
    path: '/admin/mhc/absences',
    title: 'Vắng họp MHC',
    description: 'Danh sách vắng và vắng có phép.',
    roles: ['HR', 'ADMIN', 'MHC_MANAGER'],
    queryParams: [
      { name: 'from', example: '2026-10-01T00:00:00+07:00' },
      { name: 'to', example: '2026-10-31T23:59:59+07:00' },
      { name: 'status', example: 'ABSENT' },
    ],
  },
  {
    id: 'admin-mhc-reports',
    group: 'Quản trị MHC',
    method: 'GET',
    path: '/admin/mhc/reports',
    title: 'Báo cáo MHC',
    description: 'Thống kê hội viên, vắng họp, công ty, CLB và điểm danh.',
    roles: ['HR', 'ADMIN', 'MHC_MANAGER'],
    queryParams: [{ name: 'year', example: '2026' }],
  },
  {
    id: 'admin-mhc-export',
    group: 'Quản trị MHC',
    method: 'GET',
    path: '/admin/mhc/export',
    title: 'Xuất CSV MHC',
    description: 'Xuất danh sách hội viên; cột sức khỏe chỉ có với MHC_MANAGER.',
    roles: ['HR', 'ADMIN', 'MHC_MANAGER'],
    queryParams: [{ name: 'year', example: '2026' }],
  },
  {
    id: 'admin-mhc-import',
    group: 'Quản trị MHC',
    method: 'POST',
    path: '/admin/mhc/import',
    title: 'Import hội viên',
    description: 'Import danh sách từ đợt sàng lọc; chỉ MHC_MANAGER.',
    roles: ['MHC_MANAGER'],
    body: `{
  "rows": [
    {
      "employeeId": "ML-9999-002",
      "reasonIn": "Mỡ máu",
      "sport": "Chạy bộ",
      "screeningYear": 2026,
      "riskLevel": "MEDIUM",
      "screeningReason": "Mỡ máu",
      "clubId": "eco-run"
    }
  ]
}`,
  },
  {
    id: 'admin-mhc-audit',
    group: 'Quản trị MHC',
    method: 'GET',
    path: '/admin/mhc/audit',
    title: 'Nhật ký dữ liệu MHC',
    description: 'Audit các thao tác thêm/sửa/điểm danh/import/export.',
    roles: ['ADMIN', 'MHC_MANAGER'],
    queryParams: [{ name: 'limit', example: '50' }],
  },
  {
    id: 'admin-mhc-club-eligibility',
    group: 'Quản trị MHC',
    method: 'PATCH',
    path: '/admin/mhc/clubs/:id',
    title: 'Bật/tắt CLB đủ điều kiện',
    description: 'Đánh dấu CLB được chọn làm CLB rèn luyện MHC.',
    roles: ['HR', 'ADMIN', 'MHC_MANAGER'],
    pathParams: [{ name: 'id', example: 'sach-tra' }],
    body: `{
  "mhcEligible": true
}`,
  },
]

export function findEndpoint(id: string): ApiEndpoint | undefined {
  return API_ENDPOINTS.find((endpoint) => endpoint.id === id)
}
