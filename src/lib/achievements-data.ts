// Achievement System Data & Types

export interface Achievement {
  id: string
  title: string
  description: string
  category: 'trading' | 'engagement' | 'social'
  type: 'automatic' | 'manual'
  icon: string
  rarity: 'common' | 'rare' | 'epic' | 'legendary'
  reward: {
    type: 'pro_days' | 'badge' | 'special_feature'
    value: number | string
    label: string
  }
  criteria: {
    type: 'trade_count' | 'profit' | 'win_streak' | 'login_streak' | 'manual_proof'
    target: number
    description: string
  }
}

// Achievement Definitions
export const ACHIEVEMENTS: Achievement[] = [
  // ==================== AUTOMATIC TRADING ====================
  {
    id: 'first_trade',
    title: 'First Trade',
    description: 'Complete your very first trade in LuxTradee',
    category: 'trading',
    type: 'automatic',
    icon: 'Rocket',
    rarity: 'common',
    reward: {
      type: 'pro_days',
      value: 1,
      label: '1 Day PRO Access'
    },
    criteria: {
      type: 'trade_count',
      target: 1,
      description: 'Complete 1 trade'
    }
  },
  {
    id: 'profit_hunter',
    title: 'Profit Hunter',
    description: 'Accumulate over $100 in total profit',
    category: 'trading',
    type: 'automatic',
    icon: 'Wallet',
    rarity: 'rare',
    reward: {
      type: 'pro_days',
      value: 7,
      label: '7 Days PRO Access'
    },
    criteria: {
      type: 'profit',
      target: 100,
      description: 'Earn $100+ in profit'
    }
  },
  {
    id: 'win_streak_3',
    title: 'Win Streak',
    description: 'Achieve 3 consecutive winning trades',
    category: 'trading',
    type: 'automatic',
    icon: 'Flame',
    rarity: 'rare',
    reward: {
      type: 'pro_days',
      value: 7,
      label: '7 Days PRO Access'
    },
    criteria: {
      type: 'win_streak',
      target: 3,
      description: '3 winning trades in a row'
    }
  },
  {
    id: 'profit_master',
    title: 'Profit Master',
    description: 'Reach $500 in total profit',
    category: 'trading',
    type: 'automatic',
    icon: 'Crown',
    rarity: 'epic',
    reward: {
      type: 'pro_days',
      value: 30,
      label: '30 Days PRO Access'
    },
    criteria: {
      type: 'profit',
      target: 500,
      description: 'Earn $500+ in profit'
    }
  },
  {
    id: 'trading_veteran',
    title: 'Trading Veteran',
    description: 'Log 100 trades in your journal',
    category: 'trading',
    type: 'automatic',
    icon: 'Zap',
    rarity: 'epic',
    reward: {
      type: 'pro_days',
      value: 30,
      label: '30 Days PRO Access'
    },
    criteria: {
      type: 'trade_count',
      target: 100,
      description: 'Complete 100 trades'
    }
  },

  // ==================== AUTOMATIC ENGAGEMENT ====================
  {
    id: 'daily_warrior',
    title: 'Daily Warrior',
    description: 'Login to LuxTradee for 7 consecutive days',
    category: 'engagement',
    type: 'automatic',
    icon: 'Target',
    rarity: 'rare',
    reward: {
      type: 'pro_days',
      value: 7,
      label: '7 Days PRO Access'
    },
    criteria: {
      type: 'login_streak',
      target: 7,
      description: 'Login 7 days in a row'
    }
  },
  {
    id: 'dedicated',
    title: 'Dedicated Trader',
    description: 'Log 50 trades in your journal',
    category: 'engagement',
    type: 'automatic',
    icon: 'Gem',
    rarity: 'rare',
    reward: {
      type: 'pro_days',
      value: 14,
      label: '14 Days PRO Access'
    },
    criteria: {
      type: 'trade_count',
      target: 50,
      description: 'Complete 50 trades'
    }
  },
  {
    id: 'monthly_streak',
    title: 'Monthly Streak',
    description: 'Maintain a 30-day login streak',
    category: 'engagement',
    type: 'automatic',
    icon: 'CalendarDays',
    rarity: 'epic',
    reward: {
      type: 'pro_days',
      value: 60,
      label: '60 Days PRO Access'
    },
    criteria: {
      type: 'login_streak',
      target: 30,
      description: 'Login 30 days in a row'
    }
  },

  // ==================== MANUAL SOCIAL ====================
  {
    id: 'tiktok_influencer',
    title: 'TikTok Influencer',
    description: 'Share your LuxTradee trading results on TikTok',
    category: 'social',
    type: 'manual',
    icon: 'Smartphone',
    rarity: 'legendary',
    reward: {
      type: 'pro_days',
      value: 30,
      label: '30 Days PRO Access'
    },
    criteria: {
      type: 'manual_proof',
      target: 1,
      description: 'Share on TikTok with link'
    }
  },
  {
    id: 'youtube_reviewer',
    title: 'YouTube Reviewer',
    description: 'Create and share a LuxTradee review on YouTube',
    category: 'social',
    type: 'manual',
    icon: 'Video',
    rarity: 'legendary',
    reward: {
      type: 'pro_days',
      value: 60,
      label: '60 Days PRO Access'
    },
    criteria: {
      type: 'manual_proof',
      target: 1,
      description: 'Share review on YouTube'
    }
  },
  {
    id: 'instagram_sharer',
    title: 'Instagram Sharer',
    description: 'Post your trading journey on Instagram with LuxTradee',
    category: 'social',
    type: 'manual',
    icon: 'Camera',
    rarity: 'epic',
    reward: {
      type: 'pro_days',
      value: 14,
      label: '14 Days PRO Access'
    },
    criteria: {
      type: 'manual_proof',
      target: 1,
      description: 'Share on Instagram'
    }
  },
  {
    id: 'twitter_mention',
    title: 'Twitter Mention',
    description: 'Mention @LuxTradee in your trading tweet',
    category: 'social',
    type: 'manual',
    icon: 'Share2',
    rarity: 'rare',
    reward: {
      type: 'pro_days',
      value: 7,
      label: '7 Days PRO Access'
    },
    criteria: {
      type: 'manual_proof',
      target: 1,
      description: 'Mention on Twitter'
    }
  },

  // ==================== BADGE (17 Des 2026) ====================
  {
    id: 'badge_jurnalis',
    title: 'Jurnalis Rajin',
    description: 'Catat 25 trade di jurnal LuxTradee',
    category: 'trading',
    type: 'automatic',
    icon: 'NotebookPen',
    rarity: 'common',
    reward: {
      type: 'badge',
      value: 'jurnalis',
      label: 'Badge Jurnalis Rajin'
    },
    criteria: {
      type: 'trade_count',
      target: 25,
      description: 'Catat 25 trade'
    }
  },
  {
    id: 'badge_sniper',
    title: 'Sniper',
    description: 'Menang 5 trade beruntun',
    category: 'trading',
    type: 'automatic',
    icon: 'Target',
    rarity: 'rare',
    reward: {
      type: 'badge',
      value: 'sniper',
      label: 'Badge Sniper'
    },
    criteria: {
      type: 'win_streak',
      target: 5,
      description: '5 kemenangan beruntun'
    }
  },
  {
    id: 'badge_disiplin',
    title: 'Disiplin',
    description: 'Login 14 hari beruntun',
    category: 'engagement',
    type: 'automatic',
    icon: 'ShieldCheck',
    rarity: 'rare',
    reward: {
      type: 'badge',
      value: 'disiplin',
      label: 'Badge Disiplin'
    },
    criteria: {
      type: 'login_streak',
      target: 14,
      description: 'Login 14 hari beruntun'
    }
  }
]

// Rarity Colors
export const RARITY_COLORS = {
  common: {
    bg: 'from-gray-500/20 to-gray-600/20',
    border: 'border-gray-500/30',
    text: 'text-gray-300',
    badge: 'bg-gray-500 text-white'
  },
  rare: {
    bg: 'from-blue-500/20 to-blue-600/20',
    border: 'border-blue-500/30',
    text: 'text-blue-300',
    badge: 'bg-blue-500 text-white'
  },
  epic: {
    bg: 'from-blue-500/20 to-blue-600/20',
    border: 'border-blue-500/30',
    text: 'text-cyan-300',
    badge: 'bg-blue-500 text-white'
  },
  legendary: {
    bg: 'from-amber-500/20 to-orange-600/20',
    border: 'border-amber-500/30',
    text: 'text-amber-300',
    badge: 'bg-gradient-to-r from-amber-500 to-orange-500 text-white'
  }
}

// Helper functions
export function getAchievementById(id: string): Achievement | undefined {
  return ACHIEVEMENTS.find(a => a.id === id)
}

export function getAchievementsByCategory(category: Achievement['category']): Achievement[] {
  return ACHIEVEMENTS.filter(a => a.category === category)
}

export function getAchievementsByType(type: Achievement['type']): Achievement[] {
  return ACHIEVEMENTS.filter(a => a.type === type)
}

/**
 * Hadiah badge & fitur spesial (diimplementasikan 17 Des 2026 atas
 * permintaan user; sebelumnya cabangnya kosong/TODO).
 *
 * Penyimpanan tanpa kolom baru: profiles.achievements (array teks)
 * menampung kunci badge `badge:<id>` dan kunci fitur `feature:<nama>`
 * di samping id achievement biasa. Idempoten — klaim ulang tidak
 * menggandakan. Badge tampil di Achievement Center (baris badge
 * terkumpul); fitur spesial dicek lewat hasSpecialFeature() saat
 * sebuah fitur mau digerbang di balik misi.
 */
export function badgeKeyFor(achievement: Achievement): string {
  const v = achievement.reward.value
  return `badge:${typeof v === 'string' && v ? v : achievement.id}`
}

export function featureKeyFor(achievement: Achievement): string {
  const v = achievement.reward.value
  return `feature:${typeof v === 'string' && v ? v : achievement.id}`
}

export function hasSpecialFeature(
  profileAchievements: string[] | null | undefined,
  feature: string
): boolean {
  return Array.isArray(profileAchievements) && profileAchievements.includes(`feature:${feature}`)
}

export function earnedBadgeKeys(
  profileAchievements: string[] | null | undefined
): string[] {
  if (!Array.isArray(profileAchievements)) return []
  return profileAchievements
    .filter((a) => typeof a === 'string' && a.startsWith('badge:'))
    .map((a) => a.slice('badge:'.length))
}
