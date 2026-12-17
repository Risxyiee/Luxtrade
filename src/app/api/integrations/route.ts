import { NextRequest, NextResponse } from 'next/server'
import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseClient } from '@/lib/supabase/server-client'
import { isUserPro } from '@/lib/pro-check'
import { encryptSecret } from '@/lib/secret-box'

/**
 * API untuk mengelola integrasi trading pihak ketiga
 * User bisa menambahkan kredensial Account ID, Investor Password, Broker Server
 */

// Lazy-initialized Supabase Admin Client
let _supabaseAdmin: SupabaseClient | null = null

function getSupabaseAdmin(): SupabaseClient {
  if (!_supabaseAdmin) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) {
      throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY')
    }
    _supabaseAdmin = createClient(url, key, {
      auth: { autoRefreshToken: false, persistSession: false }
    })
  }
  return _supabaseAdmin
}

/**
 * GET - Mendapatkan semua integrasi milik user
 */
export async function GET(req: NextRequest) {
  try {
    const supabase = await createSupabaseClient(req as NextRequest)

    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Ambil semua integrasi user — exclude investor_password from response
    // (password is stored server-side for broker connections, never sent to client)
    const { data: integrations, error } = await getSupabaseAdmin()
      .from('trading_integrations')
      .select('id,user_id,name,provider,account_id,broker_server,account_type,status,webhook_url,last_sync,sync_settings,created_at,updated_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })

    if (error) throw error

    return NextResponse.json({
      success: true,
      integrations: integrations || []
    })
  } catch (error: any) {
    console.error('[INTEGRATIONS GET] Error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

/**
 * POST - Menambahkan integrasi baru
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createSupabaseClient(req as NextRequest)

    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()

    // Validasi input
    const { name, provider, account_id, investor_password, broker_server, account_type } = body

    if (!name || !provider || !account_id || !investor_password || !broker_server) {
      return NextResponse.json(
        { error: 'Missing required fields: name, provider, account_id, investor_password, broker_server' },
        { status: 400 }
      )
    }

    // Validasi provider
    const validProviders = ['fxblue', 'myfxbook', 'custom']
    if (!validProviders.includes(provider)) {
      return NextResponse.json(
        { error: `Invalid provider. Must be one of: ${validProviders.join(', ')}` },
        { status: 400 }
      )
    }

    // Check PRO status using canonical isUserPro() which validates expiry
    const isPro = await isUserPro(user.id)

    // Hitung jumlah integrasi yang sudah ada
    const { count: currentCount } = await getSupabaseAdmin()
      .from('trading_integrations')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', user.id)

    const maxIntegrations = isPro ? 50 : 1

    if (currentCount && currentCount >= maxIntegrations) {
      return NextResponse.json(
        {
          error: 'Quota exceeded',
          message: `Maximum ${maxIntegrations} integration${maxIntegrations > 1 ? 's' : ''} allowed. Upgrade to PRO for unlimited integrations.`,
          current: currentCount,
          max: maxIntegrations
        },
        { status: 403 }
      )
    }

    // Generate webhook URL untuk user
    const webhookUrl = `${process.env.NEXT_PUBLIC_APP_URL || 'https://your-domain.com'}/api/webhook/trading?source=${provider}`

    // Insert integrasi baru
    // investor_password terenkripsi AES-GCM (secret-box, 17 Des 2026) dan
    // TIDAK PERNAH dikembalikan di respons API mana pun.
    let encryptedPassword: string
    try {
      encryptedPassword = await encryptSecret(investor_password)
    } catch {
      return NextResponse.json(
        { error: 'Enkripsi kredensial tidak tersedia. Coba lagi nanti.' },
        { status: 500 }
      )
    }
    const { data: integration, error } = await getSupabaseAdmin()
      .from('trading_integrations')
      .insert({
        user_id: user.id,
        name,
        provider,
        account_id,
        investor_password: encryptedPassword,
        broker_server,
        account_type: account_type || 'MT5',
        status: 'active',
        webhook_url: webhookUrl,
        last_sync: null,
        sync_settings: body.sync_settings || {},
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .select('id,user_id,name,provider,account_id,broker_server,account_type,status,webhook_url,last_sync,sync_settings,created_at,updated_at')
      .single()

    if (error) throw error

    return NextResponse.json({
      success: true,
      message: 'Integration added successfully',
      integration,
      webhook_url: webhookUrl
    })
  } catch (error: any) {
    console.error('[INTEGRATIONS POST] Error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
