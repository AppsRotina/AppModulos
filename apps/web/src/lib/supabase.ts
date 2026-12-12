import { createClient } from '@supabase/supabase-js';
import { env } from './env';

// A sessão fica no aparelho (localStorage) para a pessoa não precisar entrar toda vez no celular.
// O logout apaga a sessão do aparelho.
export const supabase = createClient(env.supabaseUrl || 'http://127.0.0.1:55321', env.supabaseAnonKey || 'sem-chave', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
