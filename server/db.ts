import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { SqliteDatabase } from './data-store.js'
import { MHC_CLUB_ID } from './mhc.js'
import { defaultEmployeeNavVisibility, EMPLOYEE_NAV_KEYS } from './navigation-defaults.js'

export interface DatabaseOptions {
  path?: string
  seed?: boolean
}

export function createSqliteDatabase(options: DatabaseOptions = {}) {
  const database = new DatabaseSync(options.path ?? ':memory:')
  database.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      employee_id TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      department TEXT NOT NULL,
      job_title TEXT NOT NULL,
      site TEXT NOT NULL,
      company TEXT NOT NULL DEFAULT 'Mỹ Lan Group',
      roles TEXT NOT NULL,
      roles_override INTEGER NOT NULL DEFAULT 0,
      env_roles TEXT,
      password_hash TEXT NOT NULL,
      completed_onboarding INTEGER NOT NULL DEFAULT 1,
      onboarding_data TEXT,
      avatar_url TEXT,
      avatar_source TEXT NOT NULL DEFAULT 'MLG',
      cover_url TEXT
    );
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      location TEXT NOT NULL,
      capacity INTEGER NOT NULL CHECK (capacity > 0),
      registered_count INTEGER NOT NULL DEFAULT 0,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      image_url TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS clubs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      leader_name TEXT NOT NULL,
      member_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      image_url TEXT,
      logo_url TEXT,
      mhc_eligible INTEGER NOT NULL DEFAULT 0,
      is_mhc_club INTEGER NOT NULL DEFAULT 0,
      leader_user_id TEXT REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS registrations (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL,
      registered_at TEXT NOT NULL,
      checked_in_at TEXT,
      checked_in_by TEXT REFERENCES users(id),
      short_code TEXT,
      UNIQUE(event_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS refresh_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_refresh_sessions_user_id ON refresh_sessions(user_id);
    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      requester TEXT NOT NULL,
      detail TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      reviewed_by TEXT,
      reviewed_at TEXT,
      review_note TEXT,
      created_at TEXT NOT NULL,
      payload TEXT,
      created_club_id TEXT,
      club_provisioned INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS club_memberships (
      club_id TEXT NOT NULL REFERENCES clubs(id), user_id TEXT NOT NULL REFERENCES users(id),
      joined_at TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'SELF',
      club_role TEXT NOT NULL DEFAULT 'MEMBER',
      PRIMARY KEY (club_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS club_join_requests (
      id TEXT PRIMARY KEY,
      club_id TEXT NOT NULL REFERENCES clubs(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      note TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING',
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at TEXT,
      review_note TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_club_join_requests_club_status ON club_join_requests(club_id, status);
    CREATE INDEX IF NOT EXISTS idx_club_join_requests_user_club ON club_join_requests(user_id, club_id);
    CREATE TABLE IF NOT EXISTS club_chat_rooms (
      id TEXT PRIMARY KEY,
      club_id TEXT NOT NULL REFERENCES clubs(id),
      name TEXT NOT NULL,
      description TEXT,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_club_chat_rooms_club ON club_chat_rooms(club_id);
    CREATE TABLE IF NOT EXISTS club_chat_messages (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES club_chat_rooms(id),
      club_id TEXT NOT NULL REFERENCES clubs(id),
      sender_user_id TEXT NOT NULL REFERENCES users(id),
      content TEXT NOT NULL,
      image_url TEXT,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_club_chat_messages_room_time ON club_chat_messages(room_id, created_at);
    CREATE TABLE IF NOT EXISTS club_chat_reads (
      room_id TEXT NOT NULL REFERENCES club_chat_rooms(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      last_read_at TEXT NOT NULL,
      PRIMARY KEY (room_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS support_threads (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'OPEN',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS support_messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES support_threads(id),
      sender_user_id TEXT NOT NULL REFERENCES users(id),
      sender_is_admin INTEGER NOT NULL DEFAULT 0,
      content TEXT NOT NULL,
      image_url TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_support_messages_thread_time ON support_messages(thread_id, created_at);
    CREATE TABLE IF NOT EXISTS support_reads (
      thread_id TEXT NOT NULL REFERENCES support_threads(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      last_read_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS direct_threads (
      id TEXT PRIMARY KEY,
      user_a_id TEXT NOT NULL REFERENCES users(id),
      user_b_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (user_a_id, user_b_id)
    );
    CREATE INDEX IF NOT EXISTS idx_direct_threads_a ON direct_threads(user_a_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_direct_threads_b ON direct_threads(user_b_id, updated_at);
    CREATE TABLE IF NOT EXISTS direct_messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES direct_threads(id),
      sender_user_id TEXT NOT NULL REFERENCES users(id),
      content TEXT NOT NULL,
      image_url TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_direct_messages_thread_time ON direct_messages(thread_id, created_at);
    CREATE TABLE IF NOT EXISTS direct_reads (
      thread_id TEXT NOT NULL REFERENCES direct_threads(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      last_read_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS community_posts (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, author_name TEXT NOT NULL,
      author_department TEXT NOT NULL, author_user_id TEXT REFERENCES users(id),
      title TEXT NOT NULL, content TEXT NOT NULL,
      image_url TEXT, club_id TEXT, club_name TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS community_comments (
      id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES community_posts(id),
      author_name TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS community_likes (
      post_id TEXT NOT NULL REFERENCES community_posts(id), user_id TEXT NOT NULL REFERENCES users(id),
      PRIMARY KEY (post_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), category TEXT NOT NULL,
      title TEXT NOT NULL, description TEXT NOT NULL, href TEXT NOT NULL,
      action_label TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS appreciations (
      id TEXT PRIMARY KEY, from_name TEXT NOT NULL, to_employee_id TEXT NOT NULL,
      to_name TEXT NOT NULL, message TEXT NOT NULL, value TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1), email_notifications INTEGER NOT NULL,
      approval_digest INTEGER NOT NULL, automatic_checkin INTEGER NOT NULL,
      require_two_approvers INTEGER NOT NULL,
      portal_name TEXT NOT NULL DEFAULT 'Mỹ Lan Connect',
      support_email TEXT NOT NULL DEFAULT 'vanhoa@mylan.vn',
      helpdesk_phone TEXT NOT NULL DEFAULT '8888',
      timezone TEXT NOT NULL DEFAULT 'GMT+7 · Asia/Ho_Chi_Minh'
    );
    CREATE TABLE IF NOT EXISTS navigation_items (
      key TEXT PRIMARY KEY,
      position INTEGER NOT NULL,
      visible INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sso_login_codes (
      code_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sso_login_codes_expires_at ON sso_login_codes(expires_at);
    CREATE TABLE IF NOT EXISTS mhc_members (
      id TEXT PRIMARY KEY,
      user_id TEXT UNIQUE NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      joined_at TEXT NOT NULL,
      left_at TEXT,
      reason_in TEXT,
      reason_out TEXT,
      sport TEXT,
      notes TEXT,
      screening_year INTEGER,
      created_by TEXT REFERENCES users(id),
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mhc_club_assignments (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL REFERENCES mhc_members(id),
      club_id TEXT NOT NULL REFERENCES clubs(id),
      started_at TEXT NOT NULL,
      ended_at TEXT,
      assigned_by TEXT REFERENCES users(id),
      reason TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_mhc_assignments_member ON mhc_club_assignments(member_id);
    CREATE TABLE IF NOT EXISTS mhc_screening_records (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      year INTEGER NOT NULL,
      risk_level TEXT,
      eligible INTEGER NOT NULL DEFAULT 1,
      reason TEXT,
      screened_at TEXT NOT NULL,
      created_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mhc_screening_user ON mhc_screening_records(user_id);
    CREATE TABLE IF NOT EXISTS club_sessions (
      id TEXT PRIMARY KEY,
      club_id TEXT NOT NULL REFERENCES clubs(id),
      title TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      location TEXT NOT NULL,
      topic TEXT,
      coach TEXT,
      mhc_required INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'SCHEDULED',
      created_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_club_sessions_club_start ON club_sessions(club_id, starts_at);
    CREATE TABLE IF NOT EXISTS session_attendance (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES club_sessions(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL,
      reason TEXT,
      recorded_by TEXT REFERENCES users(id),
      recorded_at TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'MANUAL',
      UNIQUE(session_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_session_attendance_user ON session_attendance(user_id);
    CREATE TABLE IF NOT EXISTS mhc_meetings (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      location TEXT NOT NULL,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'SCHEDULED',
      created_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mhc_meetings_start ON mhc_meetings(starts_at);
    CREATE TABLE IF NOT EXISTS mhc_meeting_attendance (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL REFERENCES mhc_meetings(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL,
      reason TEXT,
      recorded_by TEXT REFERENCES users(id),
      recorded_at TEXT NOT NULL,
      UNIQUE(meeting_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_mhc_meeting_attendance_meeting ON mhc_meeting_attendance(meeting_id);
    CREATE TABLE IF NOT EXISTS mhc_training_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      training_date TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
      activity TEXT NOT NULL,
      location TEXT,
      notes TEXT,
      source TEXT NOT NULL DEFAULT 'SELF',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mhc_training_logs_user_date ON mhc_training_logs(user_id, training_date);
    CREATE TABLE IF NOT EXISTS mlg_sessions (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      employee_code TEXT NOT NULL,
      mlg_employee_id INTEGER,
      access_token_enc TEXT NOT NULL,
      refresh_token_enc TEXT,
      access_expires_at TEXT,
      refresh_expires_at TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mlg_sync_map (
      local_type TEXT NOT NULL,
      local_id TEXT NOT NULL,
      mlg_type TEXT NOT NULL,
      mlg_id TEXT,
      synced_at TEXT NOT NULL,
      PRIMARY KEY (local_type, local_id)
    );
    CREATE TABLE IF NOT EXISTS tournaments (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      scope TEXT NOT NULL CHECK (scope IN ('COMPANY','CLUB')),
      kind TEXT NOT NULL DEFAULT 'SPORTS_FESTIVAL'
        CHECK (kind IN ('SPORTS_FESTIVAL','FOLK_GAMES')),
      club_id TEXT REFERENCES clubs(id),
      location TEXT NOT NULL,
      registration_deadline TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'REGISTRATION'
        CHECK (status IN ('REGISTRATION','ONGOING','COMPLETED','CANCELLED')),
      image_url TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tournaments_scope ON tournaments(scope, club_id);
    CREATE TABLE IF NOT EXISTS tournament_sports (
      id TEXT PRIMARY KEY,
      tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      participant_type TEXT NOT NULL CHECK (participant_type IN ('INDIVIDUAL','TEAM')),
      format TEXT NOT NULL
        CHECK (format IN ('ROUND_ROBIN','KNOCKOUT','GROUP_KNOCKOUT','SWISS')),
      team_size INTEGER NOT NULL DEFAULT 1,
      max_participants INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tournament_sports_tournament ON tournament_sports(tournament_id);
    CREATE TABLE IF NOT EXISTS tournament_participants (
      id TEXT PRIMARY KEY,
      sport_id TEXT NOT NULL REFERENCES tournament_sports(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('INDIVIDUAL','TEAM')),
      user_id TEXT REFERENCES users(id),
      team_name TEXT,
      captain_user_id TEXT REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'APPROVED'
        CHECK (status IN ('PENDING','APPROVED','WITHDRAWN')),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tournament_participants_sport ON tournament_participants(sport_id);
    CREATE TABLE IF NOT EXISTS tournament_team_members (
      id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL REFERENCES tournament_participants(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      role TEXT NOT NULL DEFAULT 'MEMBER',
      added_at TEXT NOT NULL,
      UNIQUE(participant_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS tournament_matches (
      id TEXT PRIMARY KEY,
      sport_id TEXT NOT NULL REFERENCES tournament_sports(id) ON DELETE CASCADE,
      round INTEGER NOT NULL,
      group_name TEXT,
      match_no INTEGER NOT NULL,
      participant_a_id TEXT REFERENCES tournament_participants(id),
      participant_b_id TEXT REFERENCES tournament_participants(id),
      starts_at TEXT,
      location TEXT,
      score_a INTEGER,
      score_b INTEGER,
      status TEXT NOT NULL DEFAULT 'SCHEDULED'
        CHECK (status IN ('SCHEDULED','COMPLETED')),
      winner_id TEXT REFERENCES tournament_participants(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tournament_matches_sport ON tournament_matches(sport_id, round);
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT REFERENCES users(id),
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      detail TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
  `)

  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (1,?,?)')
    .run('initial_platform_schema', new Date().toISOString())
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (2,?,?)')
    .run('refresh_token_sessions', new Date().toISOString())

  // SQLite không hỗ trợ ADD COLUMN IF NOT EXISTS — kiểm tra pragma để nâng cấp DB cũ.
  const userColumns = database.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>
  if (!userColumns.some((column) => column.name === 'onboarding_data'))
    database.exec('ALTER TABLE users ADD COLUMN onboarding_data TEXT')
  if (!userColumns.some((column) => column.name === 'company'))
    database.exec("ALTER TABLE users ADD COLUMN company TEXT NOT NULL DEFAULT 'Mỹ Lan Group'")
  if (!userColumns.some((column) => column.name === 'avatar_url'))
    database.exec('ALTER TABLE users ADD COLUMN avatar_url TEXT')
  if (!userColumns.some((column) => column.name === 'avatar_source'))
    database.exec("ALTER TABLE users ADD COLUMN avatar_source TEXT NOT NULL DEFAULT 'MLG'")
  if (!userColumns.some((column) => column.name === 'cover_url'))
    database.exec('ALTER TABLE users ADD COLUMN cover_url TEXT')
  if (!userColumns.some((column) => column.name === 'roles_override'))
    database.exec('ALTER TABLE users ADD COLUMN roles_override INTEGER NOT NULL DEFAULT 0')
  if (!userColumns.some((column) => column.name === 'env_roles'))
    database.exec('ALTER TABLE users ADD COLUMN env_roles TEXT')
  const clubColumns = database.prepare('PRAGMA table_info(clubs)').all() as Array<{ name: string }>
  if (!clubColumns.some((column) => column.name === 'mhc_eligible'))
    database.exec('ALTER TABLE clubs ADD COLUMN mhc_eligible INTEGER NOT NULL DEFAULT 0')
  if (!clubColumns.some((column) => column.name === 'leader_user_id'))
    database.exec('ALTER TABLE clubs ADD COLUMN leader_user_id TEXT REFERENCES users(id)')
  const tournamentColumns = database.prepare('PRAGMA table_info(tournaments)').all() as Array<{
    name: string
  }>
  if (!tournamentColumns.some((column) => column.name === 'kind'))
    database.exec("ALTER TABLE tournaments ADD COLUMN kind TEXT NOT NULL DEFAULT 'SPORTS_FESTIVAL'")
  // DB tạo trước bản seed mã MLG thật vẫn giữ mã demo cũ; INSERT OR IGNORE ở seed không sửa được.
  const demoCodeUpdates = [
    ['user-mhc-1', 'ML-2020-033', 'MLG00033'],
    ['user-mhc-2', 'ML-2020-060', 'MLG00060'],
    ['user-mhc-3', 'ML-2019-052', 'MLG00532'],
    ['user-mhc-4', 'ML-2019-179', 'MLG00179'],
  ] as const
  for (const [userId, oldCode, newCode] of demoCodeUpdates)
    database
      .prepare('UPDATE OR IGNORE users SET employee_id=? WHERE id=? AND employee_id=?')
      .run(newCode, userId, oldCode)
  // Asset brand đã chuyển sang WebP; DB seed cũ vẫn trỏ tới file .png không còn tồn tại.
  database
    .prepare(
      "UPDATE community_posts SET image_url=REPLACE(image_url,'.png','.webp') WHERE image_url IN (?,?)",
    )
    .run('/assets/brand/community-default.png', '/assets/brand/event-default.png')
  const membershipColumns = database.prepare('PRAGMA table_info(club_memberships)').all() as Array<{
    name: string
  }>
  if (!membershipColumns.some((column) => column.name === 'source'))
    database.exec("ALTER TABLE club_memberships ADD COLUMN source TEXT NOT NULL DEFAULT 'SELF'")
  if (!membershipColumns.some((column) => column.name === 'club_role'))
    database.exec("ALTER TABLE club_memberships ADD COLUMN club_role TEXT NOT NULL DEFAULT 'MEMBER'")
  const registrationColumns = database.prepare('PRAGMA table_info(registrations)').all() as Array<{
    name: string
  }>
  if (!registrationColumns.some((column) => column.name === 'checked_in_at'))
    database.exec('ALTER TABLE registrations ADD COLUMN checked_in_at TEXT')
  if (!registrationColumns.some((column) => column.name === 'checked_in_by'))
    database.exec('ALTER TABLE registrations ADD COLUMN checked_in_by TEXT')
  if (!registrationColumns.some((column) => column.name === 'short_code'))
    database.exec('ALTER TABLE registrations ADD COLUMN short_code TEXT')
  const rowsWithoutShortCode = database
    .prepare('SELECT id FROM registrations WHERE short_code IS NULL')
    .all() as Array<{ id: string }>
  const existsShortCode = database.prepare('SELECT 1 FROM registrations WHERE short_code=?')
  const updateShortCode = database.prepare('UPDATE registrations SET short_code=? WHERE id=?')
  for (const row of rowsWithoutShortCode) {
    let shortCode = randomBytes(6).toString('hex').toUpperCase()
    while (existsShortCode.get(shortCode)) shortCode = randomBytes(6).toString('hex').toUpperCase()
    updateShortCode.run(shortCode, row.id)
  }
  database.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_registrations_short_code ON registrations(short_code)',
  )
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (3,?,?)')
    .run('registration_checkin_and_onboarding', new Date().toISOString())
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (4,?,?)')
    .run('single_sign_on_exchange_codes', new Date().toISOString())
  const mhcMigrationApplied = Boolean(
    database.prepare('SELECT 1 FROM schema_migrations WHERE version=5').get(),
  )
  if (!mhcMigrationApplied)
    database.prepare("UPDATE clubs SET mhc_eligible=1 WHERE category='SPORT'").run()
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (5,?,?)')
    .run('mhc_health_training', new Date().toISOString())
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (6,?,?)')
    .run('mhc_meetings_and_training_logs', new Date().toISOString())
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (7,?,?)')
    .run('mlg_api_sessions_and_sync_map', new Date().toISOString())
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (8,?,?)')
    .run('club_leader_user', new Date().toISOString())
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (9,?,?)')
    .run('user_profile_images', new Date().toISOString())
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (10,?,?)')
    .run('tournaments', new Date().toISOString())
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (11,?,?)')
    .run('registration_short_codes', new Date().toISOString())
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (12,?,?)')
    .run('role_source_tracking', new Date().toISOString())
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (13,?,?)')
    .run('club_activity_stats_and_tournament_kind', new Date().toISOString())
  const communityPostColumns = database
    .prepare('PRAGMA table_info(community_posts)')
    .all() as Array<{ name: string }>
  if (!communityPostColumns.some((column) => column.name === 'author_user_id'))
    database.exec('ALTER TABLE community_posts ADD COLUMN author_user_id TEXT REFERENCES users(id)')
  // Bài viết cũ chưa lưu author_user_id: chỉ backfill khi tên + phòng ban khớp duy nhất một user.
  database
    .prepare(
      `UPDATE community_posts
          SET author_user_id = (
            SELECT u.id FROM users u
             WHERE u.full_name=community_posts.author_name
               AND u.department=community_posts.author_department
             LIMIT 1
          )
        WHERE author_user_id IS NULL
          AND (
            SELECT COUNT(*) FROM users u
             WHERE u.full_name=community_posts.author_name
               AND u.department=community_posts.author_department
          ) = 1`,
    )
    .run()
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (14,?,?)')
    .run('community_post_author', new Date().toISOString())
  const navUpdatedAt = new Date().toISOString()
  const insertNavigationItem = database.prepare(
    'INSERT OR IGNORE INTO navigation_items (key,position,visible,updated_at) VALUES (?,?,?,?)',
  )
  EMPLOYEE_NAV_KEYS.forEach((key, position) =>
    insertNavigationItem.run(
      key,
      position,
      defaultEmployeeNavVisibility(key) ? 1 : 0,
      navUpdatedAt,
    ),
  )
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (15,?,?)')
    .run('employee_navigation_config', new Date().toISOString())
  const approvalColumns = database.prepare('PRAGMA table_info(approvals)').all() as Array<{
    name: string
  }>
  if (!approvalColumns.some((column) => column.name === 'payload'))
    database.exec('ALTER TABLE approvals ADD COLUMN payload TEXT')
  if (!approvalColumns.some((column) => column.name === 'created_club_id'))
    database.exec('ALTER TABLE approvals ADD COLUMN created_club_id TEXT REFERENCES clubs(id)')
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (16,?,?)')
    .run('approval_club_provisioning', new Date().toISOString())
  const addImageColumn = (table: 'events' | 'clubs' | 'tournaments') => {
    const columns = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
    if (!columns.some((column) => column.name === 'image_url'))
      database.exec(`ALTER TABLE ${table} ADD COLUMN image_url TEXT`)
  }
  addImageColumn('events')
  addImageColumn('clubs')
  addImageColumn('tournaments')
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (17,?,?)')
    .run('entity_cover_images', new Date().toISOString())
  const approvalColumnsAfterImages = database
    .prepare('PRAGMA table_info(approvals)')
    .all() as Array<{
    name: string
  }>
  if (!approvalColumnsAfterImages.some((column) => column.name === 'club_provisioned'))
    database.exec('ALTER TABLE approvals ADD COLUMN club_provisioned INTEGER NOT NULL DEFAULT 0')
  database
    .prepare('UPDATE approvals SET club_provisioned=1 WHERE created_club_id IS NOT NULL')
    .run()
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (18,?,?)')
    .run('approval_club_provisioned', new Date().toISOString())
  const clubLogoColumns = database.prepare('PRAGMA table_info(clubs)').all() as Array<{
    name: string
  }>
  if (!clubLogoColumns.some((column) => column.name === 'logo_url'))
    database.exec('ALTER TABLE clubs ADD COLUMN logo_url TEXT')
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (19,?,?)')
    .run('club_logo_image', new Date().toISOString())
  if (!clubLogoColumns.some((column) => column.name === 'visibility'))
    database.exec("ALTER TABLE clubs ADD COLUMN visibility TEXT NOT NULL DEFAULT 'PUBLIC'")
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (20,?,?)')
    .run('club_visibility', new Date().toISOString())
  if (!clubLogoColumns.some((column) => column.name === 'invite_code'))
    database.exec('ALTER TABLE clubs ADD COLUMN invite_code TEXT')
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (21,?,?)')
    .run('club_invite_code', new Date().toISOString())

  const likeColumns = database.prepare('PRAGMA table_info(community_likes)').all() as Array<{
    name: string
  }>
  if (!likeColumns.some((column) => column.name === 'reaction'))
    database.exec("ALTER TABLE community_likes ADD COLUMN reaction TEXT NOT NULL DEFAULT 'LOVE'")
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (22,?,?)')
    .run('community_like_reactions', new Date().toISOString())

  const settingsColumns = database.prepare('PRAGMA table_info(admin_settings)').all() as Array<{
    name: string
  }>
  if (!settingsColumns.some((column) => column.name === 'portal_name'))
    database.exec("ALTER TABLE admin_settings ADD COLUMN portal_name TEXT DEFAULT 'Mỹ Lan Connect'")
  if (!settingsColumns.some((column) => column.name === 'support_email'))
    database.exec("ALTER TABLE admin_settings ADD COLUMN support_email TEXT DEFAULT 'vanhoa@mylan.vn'")
  if (!settingsColumns.some((column) => column.name === 'helpdesk_phone'))
    database.exec("ALTER TABLE admin_settings ADD COLUMN helpdesk_phone TEXT DEFAULT '8888'")
  if (!settingsColumns.some((column) => column.name === 'timezone'))
    database.exec("ALTER TABLE admin_settings ADD COLUMN timezone TEXT DEFAULT 'GMT+7 · Asia/Ho_Chi_Minh'")
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (20,?,?)')
    .run('admin_settings_org_info', new Date().toISOString())

  const approvalNoteColumns = database.prepare('PRAGMA table_info(approvals)').all() as Array<{
    name: string
  }>
  if (!approvalNoteColumns.some((column) => column.name === 'review_note'))
    database.exec('ALTER TABLE approvals ADD COLUMN review_note TEXT')
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (21,?,?)')
    .run('approval_review_note', new Date().toISOString())

  const clubMhcFlagColumns = database.prepare('PRAGMA table_info(clubs)').all() as Array<{
    name: string
  }>
  if (!clubMhcFlagColumns.some((column) => column.name === 'is_mhc_club')) {
    database.exec('ALTER TABLE clubs ADD COLUMN is_mhc_club INTEGER NOT NULL DEFAULT 0')
    database
      .prepare('UPDATE clubs SET is_mhc_club = 1 WHERE id = ?')
      .run(MHC_CLUB_ID)
  }
  database
    .prepare('INSERT OR IGNORE INTO schema_migrations (version,name,applied_at) VALUES (23,?,?)')
    .run('club_is_mhc_club', new Date().toISOString())

  if (options.seed !== false) seedDatabase(database)
  database
    .prepare('DELETE FROM refresh_sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL')
    .run(new Date().toISOString())
  return database
}

export function createDatabase(options: DatabaseOptions = {}) {
  return new SqliteDatabase(createSqliteDatabase(options))
}

function seedDatabase(database: DatabaseSync) {
  const userCount = database.prepare('SELECT COUNT(*) AS count FROM users').get() as {
    count: number
  }
  if (userCount.count > 0) {
    seedMhcDemo(database)
    return
  }

  const insertUser = database.prepare(`INSERT INTO users
    (id, employee_id, full_name, email, department, job_title, site, roles, password_hash, completed_onboarding)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  insertUser.run(
    'user-employee',
    'ML-2022-084',
    'Nguyễn Minh Anh',
    'minhanh@mylan.vn',
    'Ban Chuyển đổi số & Truyền thông nội bộ',
    'Product Designer',
    'KCN Long Đức, Trà Vinh',
    JSON.stringify(['EMPLOYEE']),
    'mock',
    0,
  )
  insertUser.run(
    'user-hr',
    'ML-HR-001',
    'Trần Thu Hà',
    'thuha@mylan.vn',
    'Ban Văn hóa Doanh nghiệp',
    'HR Culture Manager',
    'KCN Long Đức, Trà Vinh',
    JSON.stringify(['EMPLOYEE', 'HR', 'MHC_MANAGER']),
    'mock',
    1,
  )

  const insertEvent = database.prepare(`INSERT INTO events
    (id, title, category, start_at, end_at, location, capacity, registered_count, description, status, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  insertEvent.run(
    'api-cau-long-2026',
    'Giải cầu lông Mỹ Lan Open 2026',
    'SPORTS',
    '2026-11-21T07:30:00+07:00',
    '2026-11-21T16:30:00+07:00',
    'Nhà thi đấu Đa năng Mỹ Lan',
    96,
    80,
    'Giải đấu nội bộ kết nối các khối.',
    'PUBLISHED',
    'user-hr',
    '2026-09-10T08:00:00+07:00',
  )
  insertEvent.run(
    'api-ai-workshop-2026',
    'Workshop ứng dụng Generative AI',
    'LEARNING',
    '2026-12-04T14:00:00+07:00',
    '2026-12-04T16:30:00+07:00',
    'Hội trường Sen Trắng',
    50,
    38,
    'Ứng dụng AI an toàn trong công việc.',
    'PUBLISHED',
    'user-hr',
    '2026-09-18T08:00:00+07:00',
  )

  const insertApproval = database.prepare(
    'INSERT INTO approvals (id, type, title, requester, detail, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
  insertApproval.run(
    'approval-club-chess',
    'CLUB',
    'CLB Cờ vua & Tư duy chiến thuật',
    'Đỗ Hoàng Minh',
    '12 thành viên sáng lập',
    'PENDING',
    '2026-09-24T08:10:00+07:00',
  )
  insertApproval.run(
    'approval-budget',
    'BUDGET',
    'Kinh phí quý IV · CLB Cầu lông',
    'Lê Hữu Phước',
    '12.500.000 VNĐ',
    'PENDING',
    '2026-09-24T07:20:00+07:00',
  )

  const insertClub = database.prepare(
    'INSERT INTO clubs (id,name,category,description,leader_name,member_count,status,mhc_eligible) VALUES (?,?,?,?,?,?,?,?)',
  )
  insertClub.run(
    'cau-long-chien-binh',
    'CLB Cầu lông Chiến Binh',
    'SPORT',
    'Rèn luyện thể lực và tinh thần đồng đội.',
    'Đỗ Hoàng Minh',
    78,
    'ACTIVE',
    1,
  )
  insertClub.run(
    'sach-tra',
    'CLB Sách & Trà Mỹ Lan',
    'LEARNING',
    'Không gian đọc sách và kết nối chân thành.',
    'Nguyên Nguyễn',
    112,
    'ACTIVE',
    0,
  )
  insertClub.run(
    'eco-run',
    'Mỹ Lan Eco Run Club',
    'SPORT',
    'Chạy bộ 5 km, 10 km và bán marathon quanh KCN Long Đức.',
    'Phạm Quốc An',
    145,
    'ACTIVE',
    1,
  )
  insertClub.run(
    'bong-da',
    'CLB Bóng đá Mỹ Lan',
    'SPORT',
    'Sân chơi bóng đá phong trào và giải nội bộ hằng quý.',
    'Nguyễn Văn Hùng',
    120,
    'ACTIVE',
    1,
  )
  database
    .prepare('INSERT INTO club_memberships (club_id,user_id,joined_at) VALUES (?,?,?)')
    .run('cau-long-chien-binh', 'user-employee', '2026-09-01T08:00:00+07:00')

  const insertPost = database.prepare(
    'INSERT INTO community_posts (id,kind,author_name,author_department,title,content,image_url,club_id,club_name,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
  )
  insertPost.run(
    'post-green',
    'RECAP',
    'Mỹ Lan Green Life',
    'CLB Green Life',
    'Hành trình 48 giờ tại Rừng ngập mặn Duyên Hải',
    'Cảm ơn 128 đồng nghiệp đã cùng tham gia hành trình phủ xanh Trà Vinh.',
    '/assets/brand/community-default.webp',
    'green-life',
    'Mỹ Lan Green Life',
    '2026-09-22T08:30:00+07:00',
  )
  insertPost.run(
    'post-production',
    'STORY',
    'Phòng Sản xuất Quang điện',
    'Khối Sản xuất',
    'Nụ cười tan ca',
    'Thành quả hôm nay đến từ sự phối hợp và tinh thần không bỏ cuộc.',
    '/assets/brand/event-default.webp',
    null,
    null,
    '2026-09-21T16:20:00+07:00',
  )
  database
    .prepare('INSERT INTO community_likes (post_id,user_id) VALUES (?,?)')
    .run('post-production', 'user-employee')

  const insertNotification = database.prepare(
    'INSERT INTO notifications (id,user_id,category,title,description,href,action_label,is_read,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
  )
  insertNotification.run(
    'notification-1',
    'user-employee',
    'APPRECIATION',
    'Đặng Quốc Bảo đã gửi lời cảm ơn bạn',
    'Cảm ơn bạn đã hỗ trợ đội truyền thông.',
    '/profile#appreciations',
    'Xem lời cảm ơn',
    0,
    '2026-09-24T10:45:00+07:00',
  )
  insertNotification.run(
    'notification-2',
    'user-employee',
    'EVENT',
    'Nhắc nhở sự kiện sắp diễn ra',
    'Sự kiện bắt đầu lúc 15:00.',
    '/events/api-ai-workshop-2026',
    'Xem chi tiết',
    0,
    '2026-09-24T10:15:00+07:00',
  )
  database
    .prepare(
      'INSERT INTO appreciations (id,from_name,to_employee_id,to_name,message,value,created_at) VALUES (?,?,?,?,?,?,?)',
    )
    .run(
      'thanks-1',
      'Chú Ba Tám',
      'ML-2022-084',
      'Nguyễn Minh Anh',
      'Cảm ơn cháu đã luôn chủ động hỗ trợ đồng nghiệp.',
      'Tận tâm & Sáng tạo',
      '2026-09-20T09:00:00+07:00',
    )
  database
    .prepare(
      'INSERT INTO admin_settings (id,email_notifications,approval_digest,automatic_checkin,require_two_approvers) VALUES (1,1,1,1,0)',
    )
    .run()
  seedMhcDemo(database)
}

function seedMhcDemo(database: DatabaseSync) {
  if (process.env.SEED_MHC_DEMO === 'false') return

  const insertUser = database.prepare(`INSERT OR IGNORE INTO users
    (id, employee_id, full_name, email, department, job_title, site, company, roles, password_hash, completed_onboarding)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const demoUsers = [
    [
      'user-mhc-1',
      'MLG00033',
      'Hàn Thanh Nhân',
      'thanhnhan@mylan.vn',
      'MDS - Sale',
      'Nhân viên Kinh doanh',
      'KCN Long Đức, Trà Vinh',
      'Mỹ Lan Group',
    ],
    [
      'user-mhc-2',
      'MLG00060',
      'Lý Hùng',
      'lyhung@mylan.vn',
      'IT',
      'Chuyên viên IT',
      'KCN Long Đức, Trà Vinh',
      'Mỹ Lan Group',
    ],
    [
      'user-mhc-3',
      'MLG00532',
      'Lê Minh Trung',
      'minhtrung@mylan.vn',
      'IT',
      'Nhân viên IT',
      'KCN Long Đức, Trà Vinh',
      'Mỹ Lan Group',
    ],
    [
      'user-mhc-4',
      'MLG00179',
      'Phan Thanh Vân',
      'thanhvan@mylan.vn',
      'IT',
      'Trưởng nhóm IT',
      'KCN Long Đức, Trà Vinh',
      'Mỹ Lan Group',
    ],
  ] as const
  for (const user of demoUsers) insertUser.run(...user, JSON.stringify(['EMPLOYEE']), 'mock', 1)

  const insertClub = database.prepare(
    `INSERT OR IGNORE INTO clubs (id,name,category,description,leader_name,member_count,status,mhc_eligible)
     VALUES (?,?,?,?,?,?,?,?)`,
  )
  insertClub.run(
    'eco-run',
    'Mỹ Lan Eco Run Club',
    'SPORT',
    'Chạy bộ 5 km, 10 km và bán marathon quanh KCN Long Đức.',
    'Phạm Quốc An',
    145,
    'ACTIVE',
    1,
  )
  insertClub.run(
    'bong-da',
    'CLB Bóng đá Mỹ Lan',
    'SPORT',
    'Sân chơi bóng đá phong trào và giải nội bộ hằng quý.',
    'Nguyễn Văn Hùng',
    120,
    'ACTIVE',
    1,
  )
  database
    .prepare(
      'UPDATE clubs SET leader_user_id=?,leader_name=? WHERE id=? AND leader_user_id IS NULL',
    )
    .run('user-mhc-1', 'Hàn Thanh Nhân', 'cau-long-chien-binh')
  database
    .prepare('UPDATE users SET roles=? WHERE id=? AND roles=?')
    .run(JSON.stringify(['EMPLOYEE', 'CLUB_LEADER']), 'user-mhc-1', JSON.stringify(['EMPLOYEE']))

  const insertMembership = database.prepare(
    'INSERT OR IGNORE INTO club_memberships (club_id,user_id,joined_at,source) VALUES (?,?,?,?)',
  )
  const memberships = [
    ['cau-long-chien-binh', 'user-mhc-1'],
    ['cau-long-chien-binh', 'user-mhc-2'],
    ['bong-da', 'user-mhc-3'],
    ['cau-long-chien-binh', 'user-mhc-4'],
  ] as const
  for (const [clubId, userId] of memberships)
    insertMembership.run(clubId, userId, '2026-05-25T08:00:00+07:00', 'MHC')

  const insertMember = database.prepare(`INSERT OR IGNORE INTO mhc_members
    (id,user_id,status,joined_at,left_at,reason_in,reason_out,sport,notes,screening_year,created_by,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
  const members = [
    [
      'mhc-1',
      'user-mhc-1',
      'ACTIVE',
      '2026-05-25T08:00:00+07:00',
      null,
      'Viêm gan',
      null,
      'Đá bóng',
      '22',
      2026,
      'user-hr',
      '2026-09-01T08:00:00+07:00',
    ],
    [
      'mhc-2',
      'user-mhc-2',
      'ACTIVE',
      '2014-05-21T08:00:00+07:00',
      null,
      'Mỡ máu',
      null,
      'Tennis',
      null,
      2026,
      'user-hr',
      '2026-09-01T08:00:00+07:00',
    ],
    [
      'mhc-3',
      'user-mhc-3',
      'LEFT',
      '2020-10-09T08:00:00+07:00',
      '2026-10-21T08:00:00+07:00',
      'Mỡ máu',
      'Chuyển công tác',
      'Đá cầu',
      'ok',
      2026,
      'user-hr',
      '2026-10-21T08:00:00+07:00',
    ],
    [
      'mhc-4',
      'user-mhc-4',
      'ACTIVE',
      '2016-10-17T08:00:00+07:00',
      null,
      'Mỡ máu',
      null,
      'Chạy bộ',
      'ok',
      2026,
      'user-hr',
      '2026-09-01T08:00:00+07:00',
    ],
    [
      'mhc-employee',
      'user-employee',
      'ACTIVE',
      '2026-10-01T08:00:00+07:00',
      null,
      'Mỡ máu nhẹ',
      null,
      'Cầu lông',
      'Cần duy trì 3 buổi/tuần',
      2026,
      'user-hr',
      '2026-10-01T08:00:00+07:00',
    ],
  ] as const
  for (const member of members) insertMember.run(...member)

  const insertScreening = database.prepare(`INSERT OR IGNORE INTO mhc_screening_records
    (id,user_id,year,risk_level,eligible,reason,screened_at,created_by,created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`)
  const screenings = [
    ['screening-1', 'user-mhc-1', 2026, 'HIGH', 1, 'Viêm gan', '2026-05-20T08:00:00+07:00'],
    ['screening-2', 'user-mhc-2', 2026, 'MEDIUM', 1, 'Mỡ máu', '2026-05-20T08:00:00+07:00'],
    ['screening-3', 'user-mhc-3', 2026, 'MEDIUM', 1, 'Mỡ máu', '2026-05-20T08:00:00+07:00'],
    ['screening-4', 'user-mhc-4', 2026, 'MEDIUM', 1, 'Mỡ máu', '2026-05-20T08:00:00+07:00'],
    [
      'screening-employee',
      'user-employee',
      2026,
      'LOW',
      1,
      'Mỡ máu nhẹ',
      '2026-10-01T08:00:00+07:00',
    ],
  ] as const
  for (const screening of screenings)
    insertScreening.run(...screening, 'user-hr', '2026-10-01T08:00:00+07:00')

  const insertAssignment = database.prepare(`INSERT OR IGNORE INTO mhc_club_assignments
    (id,member_id,club_id,started_at,ended_at,assigned_by,reason) VALUES (?,?,?,?,?,?,?)`)
  insertAssignment.run(
    'assignment-1',
    'mhc-1',
    'cau-long-chien-binh',
    '2026-05-25T08:00:00+07:00',
    null,
    'user-hr',
    null,
  )
  insertAssignment.run(
    'assignment-2',
    'mhc-2',
    'cau-long-chien-binh',
    '2014-05-21T08:00:00+07:00',
    null,
    'user-hr',
    null,
  )
  insertAssignment.run(
    'assignment-3',
    'mhc-3',
    'bong-da',
    '2020-10-09T08:00:00+07:00',
    '2026-10-21T08:00:00+07:00',
    'user-hr',
    'Chuyển công tác',
  )
  insertAssignment.run(
    'assignment-4',
    'mhc-4',
    'cau-long-chien-binh',
    '2016-10-17T08:00:00+07:00',
    null,
    'user-hr',
    null,
  )

  const insertSession = database.prepare(`INSERT OR IGNORE INTO club_sessions
    (id,club_id,title,starts_at,ends_at,location,topic,coach,mhc_required,status,created_by,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
  const sessions = [
    [
      'session-cau-long-1006',
      'cau-long-chien-binh',
      'Sinh hoạt CLB Cầu lông Chiến Binh',
      '2026-10-06T17:45:00+07:00',
      '2026-10-06T19:15:00+07:00',
      'Nhà thi đấu đa năng Mỹ Lan',
      'Kỹ thuật cầu lông cơ bản',
      'Đỗ Hoàng Minh',
      1,
      'COMPLETED',
    ],
    [
      'session-cau-long-1022',
      'cau-long-chien-binh',
      'Sinh hoạt CLB Cầu lông Chiến Binh',
      '2026-10-22T17:45:00+07:00',
      '2026-10-22T19:15:00+07:00',
      'Nhà thi đấu đa năng Mỹ Lan',
      'Chiến thuật đánh đôi',
      'Đỗ Hoàng Minh',
      1,
      'COMPLETED',
    ],
    [
      'session-cau-long-1029',
      'cau-long-chien-binh',
      'Rèn luyện sức khỏe · CLB Cầu lông Chiến Binh',
      '2026-10-29T17:45:00+07:00',
      '2026-10-29T19:15:00+07:00',
      'Nhà thi đấu đa năng Mỹ Lan',
      'Thể lực và phản xạ',
      'Đỗ Hoàng Minh',
      1,
      'SCHEDULED',
    ],
    [
      'session-cau-long-1105',
      'cau-long-chien-binh',
      'Rèn luyện sức khỏe · CLB Cầu lông Chiến Binh',
      '2026-11-05T17:45:00+07:00',
      '2026-11-05T19:15:00+07:00',
      'Nhà thi đấu đa năng Mỹ Lan',
      'Thi đấu nội bộ',
      'Đỗ Hoàng Minh',
      1,
      'SCHEDULED',
    ],
    [
      'session-eco-run-1025',
      'eco-run',
      'Chạy bộ sức khỏe · Eco Run Club',
      '2026-10-25T06:00:00+07:00',
      '2026-10-25T07:15:00+07:00',
      'Cổng KCN Long Đức',
      'Chạy 5 km',
      'Phạm Quốc An',
      1,
      'SCHEDULED',
    ],
    [
      'session-eco-run-1101',
      'eco-run',
      'Chạy bộ sức khỏe · Eco Run Club',
      '2026-11-01T06:00:00+07:00',
      '2026-11-01T07:30:00+07:00',
      'Cổng KCN Long Đức',
      'Chạy 10 km',
      'Phạm Quốc An',
      1,
      'SCHEDULED',
    ],
    [
      'session-bong-da-1027',
      'bong-da',
      'Rèn luyện sức khỏe · CLB Bóng đá Mỹ Lan',
      '2026-10-27T17:30:00+07:00',
      '2026-10-27T19:00:00+07:00',
      'Sân bóng KCN Long Đức',
      'Chiến thuật 5-3-2',
      'Nguyễn Văn Hùng',
      1,
      'SCHEDULED',
    ],
    [
      'session-sach-tra-1030',
      'sach-tra',
      'Sinh hoạt CLB Sách & Trà Mỹ Lan',
      '2026-10-30T18:30:00+07:00',
      '2026-10-30T20:00:00+07:00',
      'Tầng Thư viện, Tòa Innovation',
      'Sách & Trà tháng 10',
      'Nguyên Nguyễn',
      0,
      'SCHEDULED',
    ],
  ] as const
  for (const session of sessions)
    insertSession.run(...session, 'user-hr', '2026-10-01T08:00:00+07:00')

  const insertAttendance = database.prepare(`INSERT OR IGNORE INTO session_attendance
    (id,session_id,user_id,status,reason,recorded_at,source,recorded_by)
    VALUES (?,?,?,?,?,?,?,?)`)
  const attendance = [
    [
      'attendance-1',
      'session-cau-long-1006',
      'user-mhc-1',
      'PRESENT',
      null,
      '2026-10-06T18:05:00+07:00',
      'QR',
    ],
    [
      'attendance-2',
      'session-cau-long-1006',
      'user-mhc-2',
      'ABSENT',
      'Bận công tác',
      '2026-10-06T19:30:00+07:00',
      'MANUAL',
    ],
    [
      'attendance-3',
      'session-cau-long-1006',
      'user-mhc-4',
      'EXCUSED',
      'Khám bệnh',
      '2026-10-06T10:00:00+07:00',
      'SELF',
    ],
    [
      'attendance-4',
      'session-cau-long-1022',
      'user-mhc-1',
      'PRESENT',
      null,
      '2026-10-22T18:02:00+07:00',
      'QR',
    ],
    [
      'attendance-5',
      'session-cau-long-1022',
      'user-mhc-2',
      'PRESENT',
      null,
      '2026-10-22T18:05:00+07:00',
      'QR',
    ],
    [
      'attendance-6',
      'session-cau-long-1022',
      'user-mhc-4',
      'PRESENT',
      null,
      '2026-10-22T18:08:00+07:00',
      'QR',
    ],
  ] as const
  for (const record of attendance) insertAttendance.run(...record, 'user-hr')

  const insertMeeting = database.prepare(`INSERT OR IGNORE INTO mhc_meetings
    (id,title,starts_at,ends_at,location,notes,status,created_by,created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`)
  const meetings = [
    [
      'meeting-mhc-2026-09-25',
      'Họp Hội MHC tháng 9/2026',
      '2026-09-25T17:30:00+07:00',
      '2026-09-25T18:30:00+07:00',
      'Phòng họp 2 - Tòa nhà Mỹ Lan',
      'Tổng kết hoạt động rèn luyện tháng 9',
      'COMPLETED',
    ],
    [
      'meeting-mhc-2026-10-30',
      'Họp Hội MHC tháng 10/2026',
      '2026-10-30T17:30:00+07:00',
      '2026-10-30T18:30:00+07:00',
      'Phòng họp 2 - Tòa nhà Mỹ Lan',
      'Báo cáo kết quả rèn luyện tháng 10 và kế hoạch tháng 11',
      'SCHEDULED',
    ],
    [
      'meeting-mhc-2026-11-27',
      'Họp Hội MHC tháng 11/2026',
      '2026-11-27T17:30:00+07:00',
      '2026-11-27T18:30:00+07:00',
      'Phòng họp 2 - Tòa nhà Mỹ Lan',
      'Tổng kết năm và định hướng hoạt động 2027',
      'SCHEDULED',
    ],
  ] as const
  for (const meeting of meetings)
    insertMeeting.run(...meeting, 'user-hr', '2026-10-01T08:00:00+07:00')

  const insertMeetingAttendance = database.prepare(`INSERT OR IGNORE INTO mhc_meeting_attendance
    (id,meeting_id,user_id,status,reason,recorded_by,recorded_at)
    VALUES (?,?,?,?,?,?,?)`)
  const meetingAttendance = [
    [
      'meeting-attendance-1',
      'meeting-mhc-2026-09-25',
      'user-mhc-1',
      'PRESENT',
      null,
      'user-hr',
      '2026-09-25T18:35:00+07:00',
    ],
    [
      'meeting-attendance-2',
      'meeting-mhc-2026-09-25',
      'user-mhc-2',
      'PRESENT',
      null,
      'user-hr',
      '2026-09-25T18:35:00+07:00',
    ],
    [
      'meeting-attendance-3',
      'meeting-mhc-2026-09-25',
      'user-mhc-4',
      'ABSENT',
      'Khám bệnh',
      'user-hr',
      '2026-09-25T18:35:00+07:00',
    ],
  ] as const
  for (const record of meetingAttendance) insertMeetingAttendance.run(...record)

  const insertTrainingLog = database.prepare(`INSERT OR IGNORE INTO mhc_training_logs
    (id,user_id,training_date,duration_minutes,activity,location,notes,source,created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`)
  const trainingLogs = [
    [
      'training-log-1',
      'user-mhc-1',
      '2026-10-20',
      45,
      'Chạy bộ tại nhà',
      'Nhà riêng',
      'Chạy bộ 5 km quanh khu dân cư',
      'SELF',
      '2026-10-20T19:00:00+07:00',
    ],
    [
      'training-log-2',
      'user-mhc-1',
      '2026-10-22',
      30,
      'Tập thể lực',
      'Nhà riêng',
      'Bài tập cơ bản 30 phút',
      'SELF',
      '2026-10-22T19:30:00+07:00',
    ],
    [
      'training-log-3',
      'user-mhc-2',
      '2026-10-21',
      60,
      'Đạp xe',
      'Công viên Long Đức',
      'Đạp xe 12 km',
      'SELF',
      '2026-10-21T06:30:00+07:00',
    ],
    [
      'training-log-4',
      'user-mhc-4',
      '2026-10-23',
      40,
      'Yoga',
      'Nhà riêng',
      'Yoga giãn cơ và hít thở',
      'SELF',
      '2026-10-23T20:00:00+07:00',
    ],
    [
      'training-log-employee',
      'user-employee',
      '2026-10-24',
      30,
      'Đi bộ nhanh',
      'Khu dân cư',
      'Đi bộ 30 phút',
      'SELF',
      '2026-10-24T18:00:00+07:00',
    ],
  ] as const
  for (const record of trainingLogs) insertTrainingLog.run(...record)

  const insertNotification = database.prepare(
    `INSERT OR IGNORE INTO notifications
     (id,user_id,category,title,description,href,action_label,is_read,created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  )
  insertNotification.run(
    'notification-mhc-select-clb',
    'user-employee',
    'MHC',
    'Bạn cần chọn CLB rèn luyện MHC',
    'Hội MHC yêu cầu mỗi hội viên chọn 01 CLB thể thao để ghi nhận lịch rèn luyện.',
    '/mhc/select-club',
    'Chọn CLB ngay',
    0,
    '2026-10-01T08:00:00+07:00',
  )
  insertNotification.run(
    'notification-mhc-session',
    'user-mhc-1',
    'MHC',
    'Buổi rèn luyện sắp diễn ra',
    'CLB Cầu lông Chiến Binh · 29/10/2026 lúc 17:45 tại Nhà thi đấu đa năng.',
    '/mhc',
    'Xem lịch rèn luyện',
    0,
    '2026-10-23T08:00:00+07:00',
  )
}

export type { AppDatabase } from './data-store.js'
