/**
 * ============================================================
 * guest-mistake — 1 kesalahan spesifik per trade (tamu, tanpa daftar)
 * ============================================================
 * PURE function — deterministik, TANPA LLM, TANPA network, TANPA
 * import. Dipakai server (auto-parse) DAN client (form manual).
 *
 * Kenapa tanpa LLM: Gemini sedang down (503, 30 Nov 23:47), dan
 * analisis dari angka trade TIDAK butuh LLM — semua cek di sini
 * adalah aritmetika dari angka yang TAMU sendiri berikan
 * (entry/SL/TP/lot/exit/profit + catatan). Tidak ada yang dikarang:
 * kalau datanya tidak cukup, cek itu dilewati (bukan ditebak).
 *
 * Prioritas (first match wins — 1 kesalahan saja, yang terpenting):
 *   1. no-sl            — tidak pasang SL
 *   2. no-tp            — tidak pasang TP
 *   3. sl-not-respected — keluar melewati SL (butuh exit+profit, jalur foto)
 *   4. rr-bad           — RR < 1 (risiko > hadiah)
 *   5. sl-tight         — SL terlalu rapat vs gerakan normal pair itu
 *   6. tp-far           — RR > 5 (TP terlalu jauh)
 *   7. lot-big          — risiko $ sekali loss > $1000
 *   8. fomo             — catatan mengandung kata emosi/FOMO
 *   9. null             — struktur trade rapi, tidak ada kesalahan
 *                         yang kelihatan dari angka ini (jujur: tidak
 *                         dikarang-karang biar ada isinya).
 * ============================================================
 */

export interface GuestMistake {
  code: string
  title: string
  detail: string
  fix: string
  titleEn: string
  detailEn: string
  fixEn: string
}

export interface GuestTradeInput {
  pair: string
  direction: 'BUY' | 'SELL'
  entry: string
  sl: string
  tp: string
  lot: string
  note: string
}

export interface GuestTradeExtra {
  exit: string
  profit: string
}

function n(v: string | undefined | null): number | null {
  if (v == null) return null
  const s = String(v).trim().replace(',', '.')
  // Number('') === 0 — string kosong BUKAN angka 0, tapi "tidak ada".
  if (!s || s === '-' || s === '.' || s === '-.') return null
  const x = Number(s)
  return Number.isFinite(x) ? x : null
}

/** Format angka gaya id-ID (2.034,5) — konsisten dengan UI lain. */
function fmt(x: number, maxDp = 5): string {
  return x.toLocaleString('id-ID', { maximumFractionDigits: maxDp })
}

/** Format $ (2 desimal, pemisah ribuan). */
function usd(x: number): string {
  return '$' + x.toLocaleString('id-ID', { maximumFractionDigits: 2 })
}

type PairKind = 'xau' | 'xag' | 'forex' | 'jpy' | 'btc' | 'eth' | 'sol' | 'us100' | 'unknown'

function pairKind(pair: string): PairKind {
  const p = String(pair || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (p === 'XAUUSD' || p === 'GOLD') return 'xau'
  if (p === 'XAGUSD' || p === 'SILVER') return 'xag'
  if (p === 'BTCUSD' || p === 'BTCUSDT' || p === 'BTC') return 'btc'
  if (p === 'ETHUSD' || p === 'ETHUSDT' || p === 'ETH') return 'eth'
  if (p === 'SOLUSD' || p === 'SOLUSDT' || p === 'SOL') return 'sol'
  if (p === 'US100' || p === 'NAS100' || p === 'USTEC') return 'us100'
  if (p.endsWith('JPY')) return 'jpy'
  if (/^[A-Z]{6}$/.test(p) && /(USD|GBP|EUR|AUD|NZD|CAD|CHF)$/.test(p)) return 'forex'
  return 'unknown'
}

/** Batas SL "terlalu rapat" (jarak SL dari entry) + gerakan normal + saran. */
const TIGHT: Record<string, { max: number; typical: string; typicalEn: string; suggest: string; suggestEn: string; unit: 'usd' | 'pip' | 'pts' }> = {
  xau: { max: 12, typical: '$15–20 per jam', typicalEn: '$15–20 per hour', suggest: '$15–20', suggestEn: '$15–20', unit: 'usd' },
  xag: { max: 0.3, typical: '$0,40–0,60 per jam', typicalEn: '$0.40–0.60 per hour', suggest: '$0,40–0,50', suggestEn: '$0.40–0.50', unit: 'usd' },
  forex: { max: 10, typical: '10–20 pip per jam', typicalEn: '10–20 pips per hour', suggest: '15–20 pip', suggestEn: '15–20 pips', unit: 'pip' },
  jpy: { max: 10, typical: '10–20 pip per jam', typicalEn: '10–20 pips per hour', suggest: '15–20 pip', suggestEn: '15–20 pips', unit: 'pip' },
  btc: { max: 500, typical: '$800–1.500 per jam', typicalEn: '$800–1,500 per hour', suggest: '$800–1.000', suggestEn: '$800–1,000', unit: 'usd' },
  eth: { max: 30, typical: '$50–100 per jam', typicalEn: '$50–100 per hour', suggest: '$50–80', suggestEn: '$50–80', unit: 'usd' },
  sol: { max: 1.5, typical: '$2–4 per jam', typicalEn: '$2–4 per hour', suggest: '$2–3', suggestEn: '$2–3', unit: 'usd' },
  us100: { max: 30, typical: '50–100 poin per jam', typicalEn: '50–100 points per hour', suggest: '50–80 poin', suggestEn: '50–80 points', unit: 'pts' },
}

/** Nilai 1 pip (forex 5 desimal 0.0001, JPY 0.01). */
function pipSize(kind: PairKind): number | null {
  if (kind === 'forex') return 0.0001
  if (kind === 'jpy') return 0.01
  return null
}

/** Nilai $ per 1 satuan jarak harga per 1 lot (null = tidak bisa dihitung andal). */
function pointValue(kind: PairKind): number | null {
  if (kind === 'xau') return 100 // 1 lot = $100 per $1
  if (kind === 'xag') return 5000 // 1 lot = 5000 oz
  if (kind === 'btc' || kind === 'eth' || kind === 'sol') return 1 // 1 lot = 1 coin
  if (kind === 'forex') return 100000 // 1 lot = 100.000 unit (USD quote)
  return null // JPY / US100 / unknown: nilai $ butuh kurs — jangan tebak.
}

/** Risiko $ sekali loss (kalau bisa dihitung dengan andal). */
function riskUsd(kind: PairKind, riskDist: number, lot: number | null): number | null {
  if (!lot || lot <= 0) return null
  const pv = pointValue(kind)
  if (pv == null) return null
  return riskDist * lot * pv
}

/** Label jarak yang mudah dibaca: "$10" / "8 pip" / "30 poin" / "0,0030". */
function distLabel(kind: PairKind, dist: number): string {
  const pip = pipSize(kind)
  if (pip != null) return `${fmt(dist / pip, 1)} pip`
  if (kind === 'us100') return `${fmt(dist, 1)} poin`
  if (kind === 'xau' || kind === 'xag' || kind === 'btc' || kind === 'eth' || kind === 'sol') return usd(dist)
  return fmt(dist)
}

const FOMO_WORDS = [
  'fomo', 'takut ketinggalan', 'ketinggalan', 'balas dendam', 'revenge',
  'emosi', 'buru-buru', 'buruburu', 'panik', 'serakah', 'greedy', 'nekat',
  'coba-coba', 'iseng', 'gambling', 'judi', 'all in', 'all-in', 'yolo',
  'takut', 'cemas', 'khawatir', 'nggak mau ketinggalan', 'tidak mau ketinggalan',
]

export function findGuestMistake(
  f: GuestTradeInput,
  extra?: GuestTradeExtra | null
): GuestMistake | null {
  const entry = n(f.entry)
  const sl = n(f.sl)
  const tp = n(f.tp)
  const lot = n(f.lot)
  const exit = n(extra?.exit)
  const profit = n(extra?.profit)
  if (entry == null) return null

  const kind = pairKind(f.pair)
  const dir = f.direction === 'SELL' ? 'SELL' : 'BUY'

  // 1. Tidak pasang SL.
  if (sl == null) {
    return {
      code: 'no-sl',
      title: 'Tidak pasang Stop Loss',
      detail:
        'Trade ini tidak punya SL. Satu gerakan melawan arah bisa menghapus jauh lebih banyak dari yang kamu rencanakan.',
      fix: 'Tentukan dulu berapa $ yang rela hilang, pasang SL di situ — sebelum entry, bukan sesudah.',
      titleEn: 'No Stop Loss',
      detailEn:
        'This trade has no SL. One move against you can wipe out far more than you planned.',
      fixEn: 'Decide first how much $ you are willing to lose, and place the SL there — before entry, not after.',
    }
  }

  // 2. Tidak pasang TP.
  if (tp == null) {
    return {
      code: 'no-tp',
      title: 'Tidak pasang Take Profit',
      detail:
        'Tidak ada TP — kamu tidak tahu kapan harus pulang dengan untung. Kebanyakan trader begini akhirnya pulang breakeven atau loss.',
      fix: 'Pasang TP minimal sama jauhnya dengan SL (RR 1:1) sebelum entry.',
      titleEn: 'No Take Profit',
      detailEn:
        'No TP — you do not know when to leave with a profit. Most traders like this end up breakeven or losing.',
      fixEn: 'Place a TP at least as far as your SL (RR 1:1) before entry.',
    }
  }

  // SL/TP harus di sisi yang benar (kalau terbalik = angka parse salah — jangan dianalisis).
  const slOk = dir === 'BUY' ? sl < entry : sl > entry
  const tpOk = dir === 'BUY' ? tp > entry : tp < entry
  if (!slOk || !tpOk) return null

  const risk = Math.abs(entry - sl)
  const reward = Math.abs(tp - entry)
  if (risk <= 0 || reward <= 0) return null
  const rr = reward / risk

  // 3. Keluar melewati SL (butuh exit — jalur foto).
  if (exit != null) {
    const pastSl = dir === 'BUY' ? exit < sl : exit > sl
    if (pastSl) {
      const pv = pointValue(kind)
      const planned = riskUsd(kind, risk, lot)
      const actual =
        profit != null && profit < 0
          ? Math.abs(profit)
          : pv != null && lot != null
            ? Math.abs(exit - entry) * lot * pv
            : null
      const plannedTxt = planned != null ? ` (risiko ${usd(planned)})` : ` (risiko ${distLabel(kind, risk)})`
      const lossTxt = actual != null ? ` — loss ${usd(actual)}` : ''
      return {
        code: 'sl-not-respected',
        title: 'SL tidak dihormati — keluar melewati SL',
        detail: `SL kamu di ${fmt(sl)}${plannedTxt}, tapi kamu keluar di ${fmt(exit)}${lossTxt} — melewati SL sejauh ${distLabel(kind, Math.abs(exit - sl))}. SL yang tidak dieksekusi sama dengan tidak punya SL.`,
        fix: 'Pasang SL langsung di broker (bukan di kepala) supaya posisi ketutup otomatis.',
        titleEn: 'SL not respected — exited past your stop',
        detailEn: `Your SL was at ${fmt(sl)}${plannedTxt}, but you exited at ${fmt(exit)}${lossTxt} — past the stop by ${distLabel(kind, Math.abs(exit - sl))}. A stop you do not execute is the same as no stop.`,
        fixEn: 'Place the SL directly with your broker (not in your head) so the position closes automatically.',
      }
    }
  }

  // 4. RR < 1 — risiko lebih besar dari hadiah.
  if (rr < 1) {
    const breakeven = Math.round((risk / (risk + reward)) * 100)
    return {
      code: 'rr-bad',
      title: 'Risiko lebih besar dari hadiah',
      detail: `SL ${distLabel(kind, risk)} vs TP ${distLabel(kind, reward)} — RR 1:${rr.toFixed(1).replace('.', ',')}. Kamu harus menang ${breakeven}% dari trade cuma buat impas.`,
      fix: 'Cari setup dengan TP minimal sama besar dengan SL (RR 1:1), idealnya 1:2.',
      titleEn: 'Risk bigger than reward',
      detailEn: `SL ${distLabel(kind, risk)} vs TP ${distLabel(kind, reward)} — RR 1:${rr.toFixed(1)}. You need to win ${breakeven}% of trades just to break even.`,
      fixEn: 'Look for setups where TP is at least as far as SL (RR 1:1), ideally 1:2.',
    }
  }

  // 5. SL terlalu rapat.
  const t = TIGHT[kind]
  if (t) {
    const pip = pipSize(kind)
    const riskInUnit = pip != null ? risk / pip : risk
    if (riskInUnit < t.max) {
      const riskLabel =
        t.unit === 'pip'
          ? `${fmt(riskInUnit, 1)} pip`
          : t.unit === 'pts'
            ? `${fmt(riskInUnit, 1)} poin`
            : usd(risk)
      return {
        code: 'sl-tight',
        title: 'SL terlalu rapat',
        detail: `SL cuma ${riskLabel} dari entry. Di ${String(f.pair || '').toUpperCase()}, harga biasa bergerak ${t.typical} — SL segini kena noise sebelum arah terbukti.`,
        fix: `Lebarin SL ke ${t.suggest}, atau turun ke timeframe yang lebih kecil.`,
        titleEn: 'Stop loss too tight',
        detailEn: `SL only ${riskLabel} from entry. On ${String(f.pair || '').toUpperCase()}, price commonly moves ${t.typicalEn} — a stop this tight gets hit by noise before the direction proves itself.`,
        fixEn: `Widen the SL to ${t.suggestEn}, or drop to a smaller timeframe.`,
      }
    }
  }

  // 6. TP terlalu jauh (RR > 5).
  if (rr > 5) {
    return {
      code: 'tp-far',
      title: 'TP terlalu jauh',
      detail: `TP ${distLabel(kind, reward)} = ${rr.toFixed(1).replace('.', ',')}x risiko. Target sejauh ini jarang kena — kamu lebih sering pulang breakeven atau cut loss kecil.`,
      fix: 'Taruh TP pertama di RR 1:2, dan biarkan sisanya jalan kalau tren lanjut.',
      titleEn: 'Take profit too far',
      detailEn: `TP ${distLabel(kind, reward)} = ${rr.toFixed(1)}x your risk. Targets this far rarely get hit — you more often end up breakeven or with a small cut.`,
      fixEn: 'Put your first TP at RR 1:2, and let the rest run if the trend continues.',
    }
  }

  // 7. Lot terlalu besar (risiko $ sekali loss > $1000).
  const rUsd = riskUsd(kind, risk, lot)
  if (rUsd != null && rUsd > 1000) {
    return {
      code: 'lot-big',
      title: 'Lot terlalu besar untuk SL ini',
      detail: `SL ${distLabel(kind, risk)} × ${fmt(lot ?? 0, 2)} lot = risiko ${usd(rUsd)} sekali loss. Patokan aman: maksimal 2% modal per trade.`,
      fix: 'Kecilkan lot sampai risiko per trade ≤2% modalmu.',
      titleEn: 'Lot too big for this stop',
      detailEn: `SL ${distLabel(kind, risk)} × ${fmt(lot ?? 0, 2)} lots = ${usd(rUsd)} risk per loss. Safe rule: max 2% of capital per trade.`,
      fixEn: 'Reduce the lot until risk per trade is ≤2% of your capital.',
    }
  }

  // 8. Entry ikut emosi (dari catatan sendiri).
  const noteLower = String(f.note || '').toLowerCase()
  if (noteLower && FOMO_WORDS.some((w) => noteLower.includes(w))) {
    return {
      code: 'fomo',
      title: 'Entry ikut emosi',
      detail: `Catatanmu sendiri: “${String(f.note).slice(0, 100)}”. Entry karena emosi, bukan karena rencana — ini pola yang paling sering mengulang loss.`,
      fix: 'Tulis rencana SEBELUM buka posisi: kenapa masuk, di mana SL/TP, dan kapan tidak jadi masuk.',
      titleEn: 'Emotional entry',
      detailEn: `Your own note: “${String(f.note).slice(0, 100)}”. An entry driven by emotion, not a plan — this is the pattern that repeats losses most.`,
      fixEn: 'Write the plan BEFORE opening: why you are entering, where SL/TP are, and when you will not enter.',
    }
  }

  // 9. Struktur rapi — jujur: tidak ada kesalahan dari angka ini.
  return null
}
