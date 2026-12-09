-- Pelacak klik link referral (dashboard afiliasi: Klik / Pendaftar / Berlangganan).
-- Beacon: SourceCapture kirim POST /api/affiliate/track-click 1x per sesi tab
-- kalau URL membawa ?ref=KODE. Jalankan di Supabase SQL Editor.
CREATE TABLE IF NOT EXISTS public.affiliate_clicks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referral_code TEXT NOT NULL,
  clicked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_affiliate_clicks_code
  ON public.affiliate_clicks (referral_code, clicked_at DESC);
