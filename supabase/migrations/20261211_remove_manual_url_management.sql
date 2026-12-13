-- Apply after 20261211_admin_direct_datasets.sql.
-- Remove only manual list/CRUD RPCs. Report review and its dataset writer stay.
-- Does not delete or modify any URL, report, account, or table.
BEGIN;
DROP FUNCTION IF EXISTS public.scamshield_dataset_list(uuid,text,integer,integer);
DROP FUNCTION IF EXISTS public.scamshield_dataset_mutate(uuid,text,text,bigint,text,text);
NOTIFY pgrst, 'reload schema';
COMMIT;
