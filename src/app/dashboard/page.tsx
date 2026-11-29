'use client'

// Force rebuild hash v3 - Wallet icon tree-shaking fix
import dynamicImport from 'next/dynamic'
import GuestJournalMigrator from '@/components/GuestJournalMigrator'

// Dynamically import the dashboard component to avoid hoisting issues
const LuxTradeDashboard = dynamicImport(() => import('./LuxTradeDashboard'), {
  ssr: false,
  loading: () => (
    <div className="min-h-screen bg-[#070a10] flex items-center justify-center">
      <div className="text-center">
        <div className="w-12 h-12 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin mx-auto mb-4" />
        <p className="text-white/60 text-sm">Loading dashboard...</p>
      </div>
    </div>
  )
})

export default function DashboardPage() {
  return (
    <>
      {/* Migrasi jurnal tamu (localStorage) ke akun — sekali saat dashboard dibuka */}
      <GuestJournalMigrator />
      <LuxTradeDashboard />
    </>
  )
}
