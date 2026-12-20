-- Ảnh minh chứng đính kèm báo cáo. Apply sau các migration 202612xx trước. Chạy lại an toàn.
-- Ảnh nằm trong bucket Storage riêng tư; chỉ FastAPI (service_role) đọc/ghi,
-- trình duyệt không bao giờ truy cập bucket trực tiếp.
BEGIN;

ALTER TABLE public.scamshield_reports
    ADD COLUMN IF NOT EXISTS image_paths text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.scamshield_reports DROP CONSTRAINT IF EXISTS scamshield_reports_image_paths_check;
ALTER TABLE public.scamshield_reports ADD CONSTRAINT scamshield_reports_image_paths_check
    CHECK (cardinality(image_paths) <= 3);
COMMENT ON COLUMN public.scamshield_reports.image_paths IS
    'Đường dẫn ảnh minh chứng trong bucket Storage scamshield-report-images (tối đa 3).';

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('scamshield-report-images', 'scamshield-report-images', false, 1572864,
        ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

COMMIT;
