/**
 * Supabase Configuration Template
 *
 * Copy this file to `js/config/supabaseConfig.js` and replace the placeholder
 * values with your Supabase Project URL and PUBLIC Anon/Publishable key from:
 * Supabase Dashboard -> Project Settings -> API
 *
 * NEVER use a secret (sb_secret_ / service_role) key in frontend code.
 */
export const SUPABASE_CONFIG = {
  url: 'https://your-project-id.supabase.co',
  anonKey: 'your-supabase-publishable-or-anon-key',
  options: {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  },
};
