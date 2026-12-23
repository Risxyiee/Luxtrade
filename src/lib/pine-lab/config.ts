/**
 * ============================================================
 * pine-lab/config.ts — KONFIGURASI SATU TEMPAT (spek item 5)
 * ============================================================
 * Semua angka kuota & guardrail Pine Lab di file ini saja.
 * ============================================================
 */

export const PINE_LAB_CONFIG = {
  /** Maks script AKTIF per user FREE (tier PRO = tanpa batas). */
  FREE_MAX_ACTIVE_SCRIPTS: 1,
  /** Maks sinyal push per minggu (rolling 7 hari) per user FREE (PRO = tanpa batas). */
  FREE_SIGNALS_PER_WEEK: 5,
  /** Maks TOTAL script (aktif + nonaktif) per user FREE (PRO = tanpa batas). */
  MAX_TOTAL_SCRIPTS: 10,
  /** Maks run manual per jam per user (dihitung dari pine_runs). */
  MAX_MANUAL_RUNS_PER_HOUR: 20,
  /** Ukuran source script maksimal (KB). */
  MAX_SOURCE_KB: 50,
  /** Jumlah candle H1 yang ditarik cron per simbol. */
  CRON_CANDLE_LIMIT: 1500,
  /** Jumlah candle untuk run manual (test). */
  MANUAL_CANDLE_LIMIT: 1500,
  /** Batas event yang DISIMPAN untuk run manual (histori penuh —
   *  Bos: "jangan stuck di 50, tampilkan terus sampai data terakhir"). */
  MANUAL_MAX_EVENTS: 2000,
  /** Deadline mesin Lux per run MANUAL (ms) — sandbox dalam engine.
   *  Dinaiikkan 2000→5000 (Bos 23 Nov: script berat kena STEP_BUDGET;
   *  deadline lama juga terlalu ketat utk backtest loop lookback). */
  ENGINE_DEADLINE_MS: 8000, // 5000→8000 (23 Des 2026: monitor v11 timeout 2 run saat data lambat)
  /** Deadline versi CRON (ms) — cron jalan berurutan dalam 1 invocation,
   *  tetap lebih ketat supaya batch banyak script tidak menumpuk. */
  ENGINE_DEADLINE_MS_CRON: 4000, // 2500→4000 sejalan deadline manual (23 Des 2026)
  /** Batas event per run yang disimpan/dipush. */
  MAX_EVENTS_PER_RUN: 50,
  /** Retensi log pine_runs (hari) — dibersihkan cron. */
  RUN_LOG_RETENTION_DAYS: 7,
  /** Simbol default (kanonik Luxtradee). */
  DEFAULT_SYMBOL: 'XAUUSD',
  /** Simbol yang boleh dipakai (kanonik). */
  ALLOWED_SYMBOLS: ['XAUUSD', 'XAGUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'GBPJPY', 'BTCUSDT'] as string[],
} as const

export function sourceTooLargeMessage(): string {
  return `Source script terlalu besar (maksimal ${PINE_LAB_CONFIG.MAX_SOURCE_KB} KB).`
}
export function activeLimitMessage(limit: number): string {
  return `Batas ${limit} script aktif tercapai (paket Free). Matikan (nonaktifkan) salah satu script dulu, atau upgrade ke PRO untuk script tanpa batas.`
}
export function totalLimitMessage(limit: number): string {
  return `Batas ${limit} script tercapai (paket Free). Hapus script lama dulu, atau upgrade ke PRO.`
}
export function weeklyLimitMessage(used: number, limit: number): string {
  return `Batas sinyal gratis minggu ini tercapai (${used}/${limit}). Upgrade ke PRO untuk sinyal tanpa batas.`
}
export function runLimitMessage(): string {
  return `Batas ${PINE_LAB_CONFIG.MAX_MANUAL_RUNS_PER_HOUR} run manual per jam tercapai. Coba lagi nanti.`
}
