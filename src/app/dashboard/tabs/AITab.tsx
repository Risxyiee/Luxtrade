'use client'

import { useState, useEffect, useRef } from 'react'
import { Brain, Sparkles, TrendingUp, MessageCircle, Bot, User, Send, Lock, AlertCircle, Loader2, Mic, Upload, BarChart3, Image as ImageIcon, Lightbulb } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { motion } from 'framer-motion'
import { useMotionSafe } from '@/hooks/use-motion-safe'

export interface Analytics {
  totalTrades: number
  winningTrades: number
  losingTrades: number
  winRate: number
  totalPL: number
  avgProfit: number
  avgLoss: number
  profitFactor: number
  maxDrawdown: number
  sharpeRatio: number
  equityCurve: { date: string; equity: number }[]
  sessionPerformance: { session: string; trades: number; pl: number; winRate: number }[]
  monthlyPerformance: { month: string; pl: number; trades: number }[]
}

export interface Trade {
  id: string
  symbol: string
  type: 'BUY' | 'SELL'
  open_price: number
  close_price: number
  lot_size: number
  profit_loss: number
  open_time: string
  close_time: string
  session: string | null
  notes?: string | null
  image_url?: string | null
}

interface AITabProps {
  analytics: Analytics | null
  trades: Trade[]
  insight: string
  loading: boolean
  onGetTips: () => void
  onGetMarket: () => void
  onGetRecommendations: () => void
  chatMessages: { role: 'user' | 'assistant'; content: string }[]
  chatInput: string
  onChatChange: (v: string) => void
  onSendChat: () => void
  isPro: boolean
  onUpgrade: () => void
  onAnalyzeTrade?: (tradeId: string) => void
  onVoiceJournal?: () => void
  onAnalyzeChart?: (imageData: string) => void
  language?: 'id' | 'en'
}

export default function AITab({
  analytics,
  trades,
  insight,
  loading,
  onGetTips,
  onGetMarket,
  onGetRecommendations,
  chatMessages,
  chatInput,
  onChatChange,
  onSendChat,
  isPro,
  onUpgrade,
  onAnalyzeTrade,
  onVoiceJournal,
  onAnalyzeChart,
  language = 'id'
}: AITabProps) {
  const { repeatCount, isMobile } = useMotionSafe()
  const hasEnoughTrades = analytics && analytics.totalTrades >= 5
  const chatContainerRef = useRef<HTMLDivElement>(null)
  const [selectedTradeForAnalysis, setSelectedTradeForAnalysis] = useState<Trade | null>(null)
  const [isRecording, setIsRecording] = useState(false)
  const [chartImage, setChartImage] = useState<string | null>(null)
  const [aiQuota, setAiQuota] = useState<{ total: number; used: number; remaining: number } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Fetch AI quota for free users
  useEffect(() => {
    if (!isPro) {
      fetch('/api/user/ai-quota', { credentials: 'include' })
        .then(res => res.ok ? res.json() : null)
        .then(data => { if (data) setAiQuota(data) })
        .catch(err => console.error('Failed to fetch AI quota:', err))
    }
  }, [isPro])

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight
    }
  }, [chatMessages])

  return (
    <div className="space-y-6">
      {/* Free Trial Info or PRO Paywall */}
      {!isPro && (
        <Card className={`border ${
          aiQuota?.remaining === 0
            ? 'bg-gradient-to-br from-red-500/10 to-red-400/10 border-red-500/30'
            : aiQuota?.remaining === 1
            ? 'bg-gradient-to-br from-amber-500/10 to-orange-400/10 border-amber-500/30'
            : 'bg-gradient-to-br from-emerald-500/10 to-emerald-400/10 border-emerald-500/30'
        }`}>
          <CardContent className="py-6 text-center">
            {aiQuota?.remaining === 0 ? (
              <>
                <motion.div
                  animate={{ scale: [1, 1.1, 1] }}
                  transition={{ duration: 2, repeat: repeatCount }}
                >
                  <Lock className="w-12 h-12 mx-auto mb-4 text-red-400" />
                </motion.div>
                <h3 className="text-lg font-bold text-red-400 mb-2">
                  {language === 'id' ? 'AI Trial Habis' : 'AI Trial Used Up'}
                </h3>
                <p className="text-gray-400 dark:text-gray-500 mb-4">
                  {language === 'id'
                    ? 'Kuota AI gratis (10x/bulan) sudah habis. Upgrade ke PRO untuk akses unlimited!'
                    : 'You\'ve used all 10 free AI queries this month. Upgrade to PRO for unlimited access!'}
                </p>
                <Button onClick={onUpgrade} className="bg-gradient-to-r from-red-500 to-red-600">
                  <Sparkles className="w-4 h-4 mr-2" /> {language === 'id' ? 'Upgrade ke PRO' : 'Upgrade to PRO'}
                </Button>
              </>
            ) : (
              <>
                <motion.div
                  animate={{ scale: [1, 1.05, 1] }}
                  transition={{ duration: 1.5, repeat: repeatCount }}
                >
                  <Brain className="w-12 h-12 mx-auto mb-4 text-emerald-400" />
                </motion.div>
                <h3 className="text-lg font-bold text-emerald-400 mb-2">
                  {language === 'id' ? 'AI Free Trial' : 'AI Free Trial'}
                </h3>
                <p className="text-gray-400 dark:text-gray-500 mb-4">
                  {language === 'id'
                    ? `Kamu punya ${aiQuota?.remaining ?? 10}x AI trial gratis bulan ini!`
                    : `You have ${aiQuota?.remaining ?? 10} free AI trials this month!`}
                </p>
                <div className="flex items-center justify-center gap-2 text-sm text-gray-400 dark:text-gray-500 mb-4">
                  <span>{aiQuota?.used || 0}</span>
                  <div className="w-24 h-2 bg-gray-700 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all"
                      style={{ width: `${((aiQuota?.used || 0) / (aiQuota?.total || 10)) * 100}%` }}
                    />
                  </div>
                  <span>{aiQuota?.total || 10}</span>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-600">
                  {language === 'id'
                    ? '🎁 Coba fitur AI sekarang dan rasakan bedanya!'
                    : '🎁 Try AI features now and experience the difference!'}
                </p>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* AI Content - Available for PRO users and free users with quota */}
      {(isPro || (aiQuota && aiQuota.remaining > 0)) && (<>
      <Card className="bg-lux-bg-card dark:bg-gradient-to-br dark:from-[#0a0c12] dark:to-[#080a14] border-lux-border dark:border-emerald-900/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-3 text-xl">
            <motion.div
              className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500/20 to-emerald-400/20 flex items-center justify-center"
              animate={{ rotate: [0, 5, -5, 0] }}
              transition={{ duration: 4, repeat: repeatCount }}
            >
              <Brain className="w-5 h-5 text-emerald-400" />
            </motion.div>
            {language === 'id' ? 'Asisten AI Trading' : 'AI Trading Assistant'}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-lux-text-secondary dark:text-gray-400 mb-4">
            {language === 'id' ? 'Dapatkan insight personalized dari AI untuk meningkatkan performa trading Anda.' : 'Get personalized insights powered by AI to improve your trading performance.'}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
            <Button
              onClick={onGetRecommendations}
              disabled={loading || !hasEnoughTrades}
              className="bg-gradient-to-r from-emerald-500/20 to-emerald-400/20 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/30 justify-start"
            >
              {loading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Lightbulb className="w-4 h-4 mr-2" />}
              {language === 'id' ? 'Rekomendasi AI' : 'Recommendation Engine'}
            </Button>
            <Button
              onClick={onGetTips}
              disabled={loading || !hasEnoughTrades}
              className="bg-gradient-to-r from-emerald-500/20 to-emerald-400/20 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/30 justify-start"
            >
              {loading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
              {language === 'id' ? 'Analisis Performa' : 'Get Performance Tips'}
            </Button>
            <Button
              onClick={onGetMarket}
              disabled={loading}
              className="bg-gradient-to-r from-emerald-500/20 to-emerald-400/20 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/30 justify-start"
            >
              {loading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <TrendingUp className="w-4 h-4 mr-2" />}
              {language === 'id' ? 'Insight Pasar' : 'Market Insights'}
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* AI Trade Analysis */}
            <Button
              onClick={() => {
                if (trades.length > 0) {
                  setSelectedTradeForAnalysis(trades[0])
                  onAnalyzeTrade?.(trades[0].id)
                }
              }}
              disabled={loading || trades.length === 0}
              className="bg-gradient-to-r from-emerald-500/20 to-green-500/20 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/30 justify-start"
            >
              {loading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <BarChart3 className="w-4 h-4 mr-2" />}
              {language === 'id' ? 'Analisis Trade' : 'Analyze Trade'}
            </Button>
            {/* Voice Journal Entry */}
            <Button
              onClick={() => {
                setIsRecording(!isRecording)
                onVoiceJournal?.()
              }}
              disabled={loading || isRecording}
              className={`bg-gradient-to-r ${
                isRecording 
                  ? 'from-red-500/20 to-rose-500/20 border-red-500/30 text-red-400 hover:bg-red-500/30' 
                  : 'from-amber-500/20 to-orange-500/20 border-amber-500/30 text-amber-400 hover:bg-amber-500/30'
              } justify-start`}
            >
              {isRecording ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> {language === 'id' ? 'Merekam...' : 'Recording...'}</>
              ) : (
                <><Mic className="w-4 h-4 mr-2" /> {language === 'id' ? 'Jurnal Suara' : 'Voice Journal'}
              </>)}
            </Button>
            {/* Chart Image Analysis */}
            <Button
              onClick={() => fileInputRef.current?.click()}
              disabled={loading}
              className="bg-gradient-to-r from-emerald-500/20 to-emerald-400/20 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/30 justify-start"
            >
              {loading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <ImageIcon className="w-4 h-4 mr-2" />}
              {language === 'id' ? 'Analisis Chart' : 'Analyze Chart'}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) {
                  const reader = new FileReader()
                  reader.onloadend = () => {
                    const imageData = reader.result as string
                    setChartImage(imageData)
                    onAnalyzeChart?.(imageData)
                  }
                  reader.readAsDataURL(file)
                }
              }}
            />
          </div>

          {!hasEnoughTrades && (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-lux-border dark:border-emerald-500/20 mt-4">
              <p className="text-sm text-emerald-400 flex items-center gap-2">
                <AlertCircle className="w-4 h-4" />
                {language === 'id' ? 'Tambahkan minimal 5 trade tertutup untuk membuka tips performa bertenaga AI.' : 'Add at least 5 closed trades to unlock AI-powered performance tips.'}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Chart Analysis Result */}
      {chartImage && (
        <Card className="bg-lux-bg-card dark:bg-gradient-to-br dark:from-[#0a0c12] dark:to-[#080a14] border-lux-border dark:border-emerald-900/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <ImageIcon className="w-5 h-5 text-emerald-400" />
              {language === 'id' ? 'Analisis Chart' : 'Chart Analysis'}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid md:grid-cols-2 gap-4">
              <div className="relative">
                <img src={chartImage} alt="Chart" className="w-full rounded-lg border border-white/10" />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setChartImage(null)}
                  className="absolute top-2 right-2 bg-black/50 border-white/20 text-white hover:bg-black/70"
                >
                  <Upload className="w-4 h-4" />
                </Button>
              </div>
              <div className="bg-black/20 rounded-lg p-4 border border-lux-border dark:border-emerald-500/20">
                <p className="text-sm text-lux-text-secondary dark:text-gray-400 mb-2">{language === 'id' ? 'Analisis AI:' : 'AI Analysis:'}</p>
                {loading ? (
                  <div className="flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                    <span className="text-emerald-400">{language === 'id' ? 'Menganalisis pola chart...' : 'Analyzing chart patterns...'}</span>
                  </div>
                ) : insight ? (
                  <p className="text-gray-200 text-sm leading-relaxed whitespace-pre-wrap">{insight}</p>
                ) : (
                  <p className="text-gray-200 text-sm leading-relaxed">{language === 'id' ? 'Upload screenshot chart untuk mengidentifikasi pola, level support/resistance, dan peluang trading potensial.' : 'Upload a chart screenshot to identify patterns, support/resistance levels, and potential trading opportunities.'}</p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* AI Response */}
      {insight && (
        <Card className="bg-lux-bg-card dark:bg-gradient-to-br dark:from-[#0a0c12] dark:to-[#080a14] border-lux-border dark:border-emerald-900/30">
          <CardContent className="p-6">
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/20 flex items-center justify-center flex-shrink-0">
                <Sparkles className="w-4 h-4 text-emerald-400" />
              </div>
              <div>
                <p className="text-sm text-lux-text-secondary dark:text-gray-400 mb-1">{language === 'id' ? 'Insight AI' : 'AI Insight'}</p>
                <p className="text-gray-200 whitespace-pre-wrap">{insight}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* AI Chat Section */}
      {isPro && (
        <Card className="bg-lux-bg-card dark:bg-gradient-to-br dark:from-[#0a0c12] dark:to-[#080a14] border-lux-border dark:border-emerald-900/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <MessageCircle className="w-5 h-5 text-emerald-400" />
              {language === 'id' ? 'Chat dengan AI Coach' : 'Chat with AI Coach'}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {/* Chat Messages */}
            <div
              ref={chatContainerRef}
              className="h-64 overflow-y-auto space-y-3 mb-4 p-3 rounded-lg bg-black/20 border border-lux-border dark:border-emerald-900/20"
            >
              {chatMessages.length === 0 ? (
                <div className="h-full flex items-center justify-center text-lux-text-muted dark:text-gray-500 text-sm">
                  <div className="text-center">
                    <Bot className="w-8 h-8 mx-auto mb-2 text-emerald-400/50" />
                    <p>{language === 'id' ? 'Tanya apa saja tentang trading Anda!' : 'Ask me anything about your trading!'}</p>
                    <p className="text-xs mt-1 text-gray-600">e.g., &quot;What&apos;s my best trading session?&quot;</p>
                  </div>
                </div>
              ) : (
                chatMessages.map((msg, idx) => (
                  <motion.div
                    key={idx}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className={`flex gap-2 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    {msg.role === 'assistant' && (
                      <div className="w-7 h-7 rounded-full bg-emerald-500/20 flex items-center justify-center flex-shrink-0">
                        <Bot className="w-4 h-4 text-emerald-400" />
                      </div>
                    )}
                    <div className={`max-w-[80%] p-3 rounded-xl text-sm ${
                      msg.role === 'user'
                        ? 'bg-emerald-500/20 text-emerald-100 rounded-br-none'
                        : 'bg-gray-800/50 text-gray-200 rounded-bl-none'
                    }`}>
                      {msg.content}
                    </div>
                    {msg.role === 'user' && (
                      <div className="w-7 h-7 rounded-full bg-emerald-500/30 flex items-center justify-center flex-shrink-0">
                        <User className="w-4 h-4 text-emerald-300" />
                      </div>
                    )}
                  </motion.div>
                ))
              )}
              {loading && chatMessages.length > 0 && chatMessages[chatMessages.length - 1]?.role === 'user' && (
                <div className="flex gap-2 justify-start">
                  <div className="w-7 h-7 rounded-full bg-emerald-500/20 flex items-center justify-center flex-shrink-0">
                    <Bot className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="bg-gray-800/50 p-3 rounded-xl rounded-bl-none">
                    <div className="flex gap-1">
                      <motion.span
                        className="w-2 h-2 bg-emerald-400 rounded-full"
                        animate={{ opacity: [0.4, 1, 0.4] }}
                        transition={{ duration: 1, repeat: repeatCount, delay: 0 }}
                      />
                      <motion.span
                        className="w-2 h-2 bg-emerald-400 rounded-full"
                        animate={{ opacity: [0.4, 1, 0.4] }}
                        transition={{ duration: 1, repeat: repeatCount, delay: 0.2 }}
                      />
                      <motion.span
                        className="w-2 h-2 bg-emerald-400 rounded-full"
                        animate={{ opacity: [0.4, 1, 0.4] }}
                        transition={{ duration: 1, repeat: repeatCount, delay: 0.4 }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Chat Input */}
            <div className="flex gap-2">
              <Input
                value={chatInput}
                onChange={(e) => onChatChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    onSendChat()
                  }
                }}
                placeholder={language === 'id' ? 'Tanya tentang performa trading Anda...' : 'Ask about your trading performance...'}
                className="bg-black/30 border-lux-border dark:border-emerald-900/30 focus:border-emerald-500/50 text-gray-200 placeholder-gray-500"
                disabled={loading}
              />
              <Button
                onClick={onSendChat}
                disabled={loading || !chatInput.trim()}
                className="bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      </>
      )}
    </div>
  )
}
