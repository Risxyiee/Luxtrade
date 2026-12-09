-- Komisi custom per-affiliate (mis. 0.30 khusus partner awal @melekpropfirm).
-- NULL = pakai rate standar (20% recurring / 15% lifetime).
-- Dipakai applyActivationCommission (src/lib/affiliate-commission.ts) untuk
-- aktivasi DAN setiap perpanjangan (webhook Midtrans memanggil lib itu tiap
-- pembayaran berhasil, jadi rate custom berlaku tiap perpanjangan).
-- Jalankan di Supabase SQL Editor, lalu set rate per-affiliate, contoh:
--   UPDATE public.affiliates SET commission_rate = 0.30
--   WHERE user_id = (SELECT id FROM public.profiles WHERE email = 'EMAIL_DIA');
ALTER TABLE public.affiliates
  ADD COLUMN IF NOT EXISTS commission_rate NUMERIC(5,4);

COMMENT ON COLUMN public.affiliates.commission_rate IS
  'Rate komisi custom (0-1). NULL = rate standar (20% recurring / 15% lifetime).';
