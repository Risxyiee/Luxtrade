-- Kuota AI gratis jadi BULANAN (10x/bulan) — 30 Nov 2026.
-- Sebelumnya counter ai_free_quota_used tidak pernah reset (seumur hidup),
-- padahal UI AITab menjanjikan "10x/bulan". Kolom ini mencatat bulan
-- berjalan ('YYYY-MM', WIB) supaya counter reset tiap ganti bulan.
-- Diterapkan juga lewat POST /api/admin/db-sync (ALTER ... IF NOT EXISTS).
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "ai_free_quota_month" TEXT;
