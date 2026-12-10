-- Apply after 20261207_admin_contract.sql. Safe to rerun; preserves old rows/roles.
BEGIN;
ALTER TABLE public.scamshield_reports ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.scamshield_scans ALTER COLUMN user_id DROP NOT NULL;
COMMENT ON COLUMN public.scamshield_reports.user_id IS
    'NULL for anonymous Client reports; populated only on legacy account-owned reports.';
COMMENT ON COLUMN public.scamshield_scans.user_id IS
    'NULL for anonymous server activity logs. Client history is stored locally, not retrieved from this table.';
-- Foreign keys, RLS, grants and Admin review RPC are intentionally retained.
NOTIFY pgrst, 'reload schema';
COMMIT;
