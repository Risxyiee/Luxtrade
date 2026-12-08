-- Sinyal realtime dari cBot v11 (8 Des 2026).
-- Endpoint /api/webhooks/v11-signal menyimpan tiap event lifecycle
-- (SIGNAL / ENTRY / SL_HIT / TP_HIT / CLOSE) ke tabel ini; halaman
-- /sinyal membacanya lewat GET /api/signals/latest.
-- Dedupe per (user, script, event_id) — event_id dihitung dari
-- (script_id, time, title) dengan rumus yang sama seperti
-- pine_events_sent, jadi kiriman ulang cBot tidak dobel.
create table if not exists public.trade_signals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  script_id uuid not null references public.pine_scripts(id) on delete cascade,
  event_id text not null,
  event text not null,
  direction text,
  symbol text not null default 'XAUUSD',
  timeframe text not null default 'H1',
  signal_time timestamptz,
  entry numeric,
  sl numeric,
  tp numeric,
  title text,
  message text,
  source text,
  created_at timestamptz not null default now()
);

create unique index if not exists trade_signals_unique
  on public.trade_signals (user_id, script_id, event_id);
create index if not exists trade_signals_user_created_idx
  on public.trade_signals (user_id, created_at desc);
