-- Admin contract, with shared owner-bound Client storage. Safe to rerun.
-- Does not change existing phishing_urls/safe_urls or their policies.
BEGIN;

CREATE TABLE IF NOT EXISTS public.scamshield_profiles (
    id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name text NOT NULL DEFAULT '' CHECK (length(full_name) <= 100),
    role text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.scamshield_profiles ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.scamshield_scans (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.scamshield_profiles(id) ON DELETE CASCADE,
    url text NOT NULL CHECK (length(url) BETWEEN 1 AND 2048),
    result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS scamshield_scans_owner_date ON public.scamshield_scans(user_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS public.scamshield_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.scamshield_profiles(id) ON DELETE CASCADE,
    url text NOT NULL CHECK (length(url) BETWEEN 1 AND 2048),
    reason text NOT NULL CHECK (length(reason) BETWEEN 5 AND 2000),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reviewed', 'rejected')),
    admin_note text NOT NULL DEFAULT '' CHECK (length(admin_note) <= 2000),
    reviewed_by uuid REFERENCES public.scamshield_profiles(id) ON DELETE SET NULL,
    reviewed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((status = 'pending' AND reviewed_at IS NULL) OR (status <> 'pending' AND reviewed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS scamshield_reports_owner_date ON public.scamshield_reports(user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS scamshield_reports_status_date ON public.scamshield_reports(status, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS public.scamshield_url_rules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    url text NOT NULL CHECK (length(url) BETWEEN 1 AND 2048),
    verdict text NOT NULL CHECK (verdict IN ('blacklist', 'whitelist')),
    reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 1000),
    is_active boolean NOT NULL DEFAULT true,
    created_by uuid REFERENCES public.scamshield_profiles(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS scamshield_active_url_rule ON public.scamshield_url_rules(url) WHERE is_active;

-- All access goes through FastAPI. No browser-side access, even for logged-in users.
ALTER TABLE public.scamshield_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scamshield_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scamshield_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scamshield_url_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scamshield_profiles, public.scamshield_scans,
    public.scamshield_reports, public.scamshield_url_rules FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scamshield_profiles, public.scamshield_scans,
    public.scamshield_reports, public.scamshield_url_rules TO service_role;

CREATE SCHEMA IF NOT EXISTS scamshield_app_internal;
REVOKE ALL ON SCHEMA scamshield_app_internal FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION scamshield_app_internal.create_profile()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    INSERT INTO public.scamshield_profiles(id, full_name)
    VALUES (NEW.id, left(coalesce(NEW.raw_user_meta_data->>'full_name', ''), 100))
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION scamshield_app_internal.create_profile() FROM PUBLIC, anon, authenticated;
DO $guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'scamshield_create_profile' AND tgrelid = 'auth.users'::regclass) THEN
CREATE TRIGGER scamshield_create_profile AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION scamshield_app_internal.create_profile();
END IF; END $guard$;

-- Existing Auth users also receive a user profile. Metadata never sets role/active.
INSERT INTO public.scamshield_profiles(id, full_name)
SELECT id, left(coalesce(raw_user_meta_data->>'full_name', ''), 100) FROM auth.users
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION scamshield_app_internal.touch_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION scamshield_app_internal.touch_updated_at() FROM PUBLIC, anon, authenticated;
DO $guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'scamshield_profile_updated' AND tgrelid = 'public.scamshield_profiles'::regclass) THEN
CREATE TRIGGER scamshield_profile_updated BEFORE UPDATE ON public.scamshield_profiles
FOR EACH ROW EXECUTE FUNCTION scamshield_app_internal.touch_updated_at();
END IF; END $guard$;
DO $guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'scamshield_report_updated' AND tgrelid = 'public.scamshield_reports'::regclass) THEN
CREATE TRIGGER scamshield_report_updated BEFORE UPDATE ON public.scamshield_reports
FOR EACH ROW EXECUTE FUNCTION scamshield_app_internal.touch_updated_at();
END IF; END $guard$;
DO $guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'scamshield_rule_updated' AND tgrelid = 'public.scamshield_url_rules'::regclass) THEN
CREATE TRIGGER scamshield_rule_updated BEFORE UPDATE ON public.scamshield_url_rules
FOR EACH ROW EXECUTE FUNCTION scamshield_app_internal.touch_updated_at();
END IF; END $guard$;

CREATE OR REPLACE FUNCTION public.scamshield_admin_stats()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
SELECT jsonb_build_object(
    'users', (SELECT count(*) FROM public.scamshield_profiles),
    'active_users', (SELECT count(*) FROM public.scamshield_profiles WHERE is_active),
    'scans', (SELECT count(*) FROM public.scamshield_scans),
    'phishing_scans', (SELECT count(*) FROM public.scamshield_scans
                      WHERE result->>'status' IN ('Phishing', 'Phishing/Malicious')),
    'pending_reports', (SELECT count(*) FROM public.scamshield_reports WHERE status = 'pending'),
    'reports', (SELECT count(*) FROM public.scamshield_reports),
    'blacklist', (SELECT count(*) FROM public.scamshield_url_rules WHERE is_active AND verdict = 'blacklist'),
    'whitelist', (SELECT count(*) FROM public.scamshield_url_rules WHERE is_active AND verdict = 'whitelist')
);
$$;
REVOKE ALL ON FUNCTION public.scamshield_admin_stats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scamshield_admin_stats() TO service_role;

ALTER TABLE public.scamshield_url_rules ADD COLUMN IF NOT EXISTS updated_by uuid
    REFERENCES public.scamshield_profiles(id) ON DELETE SET NULL;
ALTER TABLE public.scamshield_reports ADD COLUMN IF NOT EXISTS decision text
    CHECK (decision IN ('blacklist', 'reject'));
ALTER TABLE public.scamshield_reports ADD COLUMN IF NOT EXISTS rule_id uuid
    REFERENCES public.scamshield_url_rules(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS scamshield_scans_date ON public.scamshield_scans(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS scamshield_rules_date ON public.scamshield_url_rules(created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION public.scamshield_review_report(
    p_report_id uuid, p_admin_id uuid, p_decision text, p_note text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    report public.scamshield_reports%ROWTYPE;
    saved_rule_id uuid;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.scamshield_profiles
                   WHERE id = p_admin_id AND role = 'admin' AND is_active) THEN
        RAISE EXCEPTION 'ADMIN_REQUIRED';
    END IF;
    IF p_decision IS NULL OR p_decision NOT IN ('blacklist', 'reject') OR length(coalesce(p_note, '')) > 2000 THEN
        RAISE EXCEPTION 'INVALID_REVIEW';
    END IF;
    SELECT * INTO report FROM public.scamshield_reports WHERE id = p_report_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'REPORT_NOT_FOUND'; END IF;
    IF report.status <> 'pending' THEN RAISE EXCEPTION 'REPORT_ALREADY_REVIEWED'; END IF;

    IF p_decision = 'blacklist' THEN
        INSERT INTO public.scamshield_url_rules(url, verdict, reason, created_by, updated_by)
        VALUES (report.url, 'blacklist',
            CASE WHEN length(trim(coalesce(p_note,''))) >= 3 THEN left(trim(p_note),1000)
                 ELSE left(report.reason,1000) END, p_admin_id, p_admin_id)
        ON CONFLICT (url) WHERE is_active DO UPDATE
            SET verdict = 'blacklist', reason = EXCLUDED.reason,
                updated_by = EXCLUDED.updated_by, updated_at = now()
        RETURNING id INTO saved_rule_id;
    END IF;

    UPDATE public.scamshield_reports
       SET status = CASE WHEN p_decision = 'blacklist' THEN 'reviewed' ELSE 'rejected' END,
           decision = p_decision, admin_note = coalesce(p_note,''), rule_id = saved_rule_id,
           reviewed_by = p_admin_id, reviewed_at = now()
     WHERE id = p_report_id RETURNING * INTO report;
    RETURN to_jsonb(report);
END;
$$;
REVOKE ALL ON FUNCTION public.scamshield_review_report(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scamshield_review_report(uuid,uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.scamshield_admin_stats()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
SELECT jsonb_build_object(
    'scans', count(*),
    'safe_scans', count(*) FILTER (WHERE result->>'status' = 'Safe'),
    'phishing_scans', count(*) FILTER (WHERE result->>'status' IN ('Phishing','Phishing/Malicious')),
    'error_scans', count(*) FILTER (WHERE result->>'status' = 'Error'),
    'scans_24h', count(*) FILTER (WHERE created_at >= now() - interval '24 hours'),
    'users', (SELECT count(*) FROM public.scamshield_profiles),
    'active_users', (SELECT count(*) FROM public.scamshield_profiles WHERE is_active),
    'pending_reports', (SELECT count(*) FROM public.scamshield_reports WHERE status = 'pending'),
    'reports', (SELECT count(*) FROM public.scamshield_reports),
    'blacklist', (SELECT count(*) FROM public.scamshield_url_rules WHERE is_active AND verdict = 'blacklist'),
    'whitelist', (SELECT count(*) FROM public.scamshield_url_rules WHERE is_active AND verdict = 'whitelist')
) FROM public.scamshield_scans;
$$;
REVOKE ALL ON FUNCTION public.scamshield_admin_stats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scamshield_admin_stats() TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
