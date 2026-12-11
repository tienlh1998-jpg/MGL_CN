ALTER TABLE clubs ADD COLUMN IF NOT EXISTS is_mhc_club INTEGER NOT NULL DEFAULT 0;
UPDATE clubs SET is_mhc_club = 1 WHERE id = 'club-mhc';

INSERT INTO schema_migrations (version, name, applied_at)
VALUES (23, 'club_is_mhc_club', NOW())
ON CONFLICT (version) DO NOTHING;
