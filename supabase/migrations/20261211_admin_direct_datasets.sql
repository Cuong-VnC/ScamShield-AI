-- Add isolated dataset RPCs for the local Admin. Existing web RPCs stay unchanged.
-- Does not drop tables or copy legacy rules. Apply after the two 20261207 migrations.
BEGIN;
CREATE SCHEMA IF NOT EXISTS scamshield_app_internal;
GRANT USAGE ON SCHEMA scamshield_app_internal TO service_role;

ALTER TABLE public.scamshield_reports DROP CONSTRAINT IF EXISTS scamshield_reports_decision_check;
ALTER TABLE public.scamshield_reports ADD CONSTRAINT scamshield_reports_decision_check
    CHECK (decision IN ('blacklist', 'whitelist', 'reject'));

CREATE OR REPLACE FUNCTION scamshield_app_internal.dataset_admin(p_admin_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.scamshield_profiles
                   WHERE id = p_admin_id AND role = 'admin' AND is_active) THEN
        RAISE EXCEPTION 'ADMIN_REQUIRED';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION scamshield_app_internal.dataset_aliases(p_url text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE aliases text[] := ARRAY[p_url];
BEGIN
    IF p_url ~ '^https?://[^/?#]+/$' THEN
        aliases := array_append(aliases, left(p_url, length(p_url) - 1));
    END IF;
    IF p_url LIKE 'http://%' THEN
        aliases := array_append(aliases, substring(p_url FROM 8));
        IF p_url ~ '^http://[^/?#]+/$' THEN
            aliases := array_append(aliases, left(substring(p_url FROM 8), length(p_url) - 8));
        END IF;
    END IF;
    RETURN aliases;
END;
$$;

-- Caller locks both tables in a fixed order before invoking this helper.
-- This serializes concurrent reclassifications and makes max(id)+1 safe for imported tables.
CREATE OR REPLACE FUNCTION scamshield_app_internal.dataset_write(p_url text, p_verdict text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    target_table text;
    opposite_table text;
    target_label integer;
    row_id bigint;
    generated_id boolean;
    aliases text[];
    host text;
BEGIN
    IF p_url IS NULL OR length(p_url) NOT BETWEEN 1 AND 2048
       OR p_url !~ '^https?://[^[:space:]]+$'
       OR p_verdict IS NULL OR p_verdict NOT IN ('blacklist', 'whitelist') THEN
        RAISE EXCEPTION 'INVALID_DATASET_INPUT';
    END IF;
    target_table := CASE p_verdict WHEN 'blacklist' THEN 'phisurl_cleaned' ELSE 'safeurl_cleaned' END;
    opposite_table := CASE p_verdict WHEN 'blacklist' THEN 'safeurl_cleaned' ELSE 'phisurl_cleaned' END;
    target_label := CASE p_verdict WHEN 'blacklist' THEN 0 ELSE 1 END;
    aliases := scamshield_app_internal.dataset_aliases(p_url);
    host := trim(both '[]' FROM regexp_replace(substring(p_url FROM '^https?://([^/?#]+)'), ':[0-9]+$', ''));

    EXECUTE format('DELETE FROM public.%I WHERE url = ANY($1)', opposite_table) USING aliases;
    EXECUTE format('SELECT id FROM public.%I WHERE url = ANY($1) ORDER BY id LIMIT 1', target_table)
        INTO row_id USING aliases;
    IF row_id IS NOT NULL THEN
        EXECUTE format('DELETE FROM public.%I WHERE url = ANY($1) AND id <> $2', target_table)
            USING aliases, row_id;
        EXECUTE format('UPDATE public.%I SET url=$1, label=$2, domain=$3 WHERE id=$4', target_table)
            USING p_url, target_label, host, row_id;
    ELSE
        SELECT a.attidentity <> '' OR d.oid IS NOT NULL INTO generated_id
          FROM pg_catalog.pg_attribute a
          LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
         WHERE a.attrelid=format('public.%I', target_table)::regclass AND a.attname='id';
        IF generated_id THEN
            EXECUTE format('INSERT INTO public.%I(url,label,domain) VALUES ($1,$2,$3) RETURNING id', target_table)
                INTO row_id USING p_url, target_label, host;
        ELSE
            EXECUTE format('SELECT coalesce(max(id),0)+1 FROM public.%I', target_table) INTO row_id;
            EXECUTE format('INSERT INTO public.%I(id,url,label,domain) VALUES ($1,$2,$3,$4)', target_table)
                USING row_id, p_url, target_label, host;
        END IF;
    END IF;
    RETURN jsonb_build_object('id', p_verdict || ':' || row_id::text, 'url', p_url,
        'verdict', p_verdict, 'label', target_label, 'domain', host, 'source_table', target_table);
END;
$$;

CREATE OR REPLACE FUNCTION public.scamshield_dataset_mutate(
    p_admin_id uuid, p_action text, p_from_verdict text DEFAULT NULL,
    p_row_id bigint DEFAULT NULL, p_url text DEFAULT NULL, p_verdict text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE source_table text; old_url text;
BEGIN
    PERFORM scamshield_app_internal.dataset_admin(p_admin_id);
    IF p_action IS NULL OR p_action NOT IN ('upsert','edit','delete') THEN
        RAISE EXCEPTION 'INVALID_DATASET_INPUT';
    END IF;
    LOCK TABLE public.phisurl_cleaned, public.safeurl_cleaned IN SHARE ROW EXCLUSIVE MODE;
    IF p_action IN ('edit','delete') THEN
        IF p_row_id IS NULL OR p_from_verdict IS NULL OR p_from_verdict NOT IN ('blacklist','whitelist') THEN
            RAISE EXCEPTION 'INVALID_DATASET_INPUT';
        END IF;
        source_table := CASE p_from_verdict WHEN 'blacklist' THEN 'phisurl_cleaned' ELSE 'safeurl_cleaned' END;
        EXECUTE format('SELECT url FROM public.%I WHERE id=$1', source_table) INTO old_url USING p_row_id;
        IF old_url IS NULL THEN RAISE EXCEPTION 'DATASET_ENTRY_NOT_FOUND'; END IF;
        IF p_action='delete' THEN
            EXECUTE format('DELETE FROM public.%I WHERE url=ANY($1)', source_table)
                USING scamshield_app_internal.dataset_aliases(old_url);
            RETURN jsonb_build_object('deleted', true);
        END IF;
        IF p_url IS NULL AND p_verdict IS NULL THEN RAISE EXCEPTION 'INVALID_DATASET_INPUT'; END IF;
        EXECUTE format('DELETE FROM public.%I WHERE id=$1', source_table) USING p_row_id;
    END IF;
    RETURN scamshield_app_internal.dataset_write(coalesce(p_url,old_url), coalesce(p_verdict,p_from_verdict));
END;
$$;

CREATE OR REPLACE FUNCTION public.scamshield_review_report_datasets(
    p_report_id uuid, p_admin_id uuid, p_decision text, p_note text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE report public.scamshield_reports%ROWTYPE;
BEGIN
    PERFORM scamshield_app_internal.dataset_admin(p_admin_id);
    IF p_decision IS NULL OR p_decision NOT IN ('blacklist','whitelist','reject')
       OR length(coalesce(p_note,'')) > 2000 THEN RAISE EXCEPTION 'INVALID_REVIEW'; END IF;
    SELECT * INTO report FROM public.scamshield_reports WHERE id=p_report_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'REPORT_NOT_FOUND'; END IF;
    IF report.status <> 'pending' THEN RAISE EXCEPTION 'REPORT_ALREADY_REVIEWED'; END IF;
    IF p_decision <> 'reject' THEN
        LOCK TABLE public.phisurl_cleaned, public.safeurl_cleaned IN SHARE ROW EXCLUSIVE MODE;
        PERFORM scamshield_app_internal.dataset_write(report.url, p_decision);
    END IF;
    UPDATE public.scamshield_reports SET
        status=CASE WHEN p_decision='reject' THEN 'rejected' ELSE 'reviewed' END,
        decision=p_decision, admin_note=coalesce(p_note,''), reviewed_by=p_admin_id, reviewed_at=now()
    WHERE id=p_report_id RETURNING * INTO report;
    RETURN to_jsonb(report);
END;
$$;

CREATE OR REPLACE FUNCTION public.scamshield_dataset_list(
    p_admin_id uuid, p_verdict text DEFAULT NULL, p_page integer DEFAULT 1, p_size integer DEFAULT 20
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE items jsonb; total bigint;
BEGIN
    PERFORM scamshield_app_internal.dataset_admin(p_admin_id);
    IF (p_verdict IS NOT NULL AND p_verdict NOT IN ('blacklist','whitelist'))
       OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 100000
       OR p_size IS NULL OR p_size NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'INVALID_DATASET_INPUT'; END IF;
    SELECT (CASE WHEN p_verdict IS NULL OR p_verdict='blacklist' THEN (SELECT count(*) FROM public.phisurl_cleaned) ELSE 0 END)
         + (CASE WHEN p_verdict IS NULL OR p_verdict='whitelist' THEN (SELECT count(*) FROM public.safeurl_cleaned) ELSE 0 END)
      INTO total;
    WITH entries AS (
        SELECT 'blacklist'::text AS verdict,id,url,label,domain,'phisurl_cleaned'::text AS source_table
          FROM public.phisurl_cleaned WHERE p_verdict IS NULL OR p_verdict='blacklist'
        UNION ALL
        SELECT 'whitelist'::text,id,url,label,domain,'safeurl_cleaned'::text
          FROM public.safeurl_cleaned WHERE p_verdict IS NULL OR p_verdict='whitelist'
    ), page_rows AS (
        SELECT * FROM entries ORDER BY verdict,id DESC LIMIT p_size OFFSET (p_page-1)*p_size
    ) SELECT coalesce(jsonb_agg(jsonb_build_object('id',verdict || ':' || id::text,
        'url',url,'verdict',verdict,'label',label,'domain',domain,'source_table',source_table)
        ORDER BY verdict,id DESC),'[]'::jsonb) INTO items FROM page_rows;
    RETURN jsonb_build_object('items',items,'total',total,'page',p_page,'page_size',p_size);
END;
$$;

CREATE OR REPLACE FUNCTION public.scamshield_admin_dataset_stats(p_admin_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE malicious bigint; safe bigint;
BEGIN
    PERFORM scamshield_app_internal.dataset_admin(p_admin_id);
    SELECT count(*) INTO malicious FROM public.phisurl_cleaned;
    SELECT count(*) INTO safe FROM public.safeurl_cleaned;
    RETURN jsonb_build_object('blacklist',malicious,'whitelist',safe,'total_urls',malicious+safe,
        'reports',(SELECT count(*) FROM public.scamshield_reports),
        'pending_reports',(SELECT count(*) FROM public.scamshield_reports WHERE status='pending'),
        'reviewed_reports',(SELECT count(*) FROM public.scamshield_reports WHERE status='reviewed'));
END;
$$;

REVOKE ALL ON FUNCTION scamshield_app_internal.dataset_admin(uuid),
    scamshield_app_internal.dataset_aliases(text), scamshield_app_internal.dataset_write(text,text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION scamshield_app_internal.dataset_admin(uuid),
    scamshield_app_internal.dataset_aliases(text), scamshield_app_internal.dataset_write(text,text) TO service_role;
REVOKE ALL ON FUNCTION public.scamshield_dataset_mutate(uuid,text,text,bigint,text,text),
    public.scamshield_review_report_datasets(uuid,uuid,text,text),
    public.scamshield_dataset_list(uuid,text,integer,integer), public.scamshield_admin_dataset_stats(uuid)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scamshield_dataset_mutate(uuid,text,text,bigint,text,text),
    public.scamshield_review_report_datasets(uuid,uuid,text,text),
    public.scamshield_dataset_list(uuid,text,integer,integer), public.scamshield_admin_dataset_stats(uuid)
    TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
