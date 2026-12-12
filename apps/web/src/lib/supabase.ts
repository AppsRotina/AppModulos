import { createClient } from '@supabase/supabase-js';
import { env } from './env';

// Sessão só em sessionStorage: some ao fechar a aba e é apagada no logout.
export const supabase = createClient(env.supabaseUrl || 'http://127.0.0.1:55321', env.supabaseAnonKey || 'sem-chave', {
  auth: {
    storage: typeof window !== 'undefined' ? window.sessionStorage : undefined,
    persistSession: true,
    autoRefreshToken: true,
  },
});
