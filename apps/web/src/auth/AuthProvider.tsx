/**
 * SESSÃO DO APP INDEPENDENTE (não faz parte do módulo). No appBase vale o
 * AuthProvider dele; o módulo só usa `useAuth().user`.
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

interface AuthState {
  user: User | null;
  loading: boolean;
  /** true quando a pessoa chegou pelo link de "esqueci a senha" e precisa escolher a nova. */
  recovery: boolean;
  signIn: (email: string, password: string) => Promise<string | null>;
  /** Devolve { error } ou { needsConfirmation: true } quando o projeto exige confirmar o e-mail. */
  signUp: (email: string, password: string, name: string, termosAceitosEm?: string) => Promise<{ error: string | null; needsConfirmation: boolean }>;
  resetPassword: (email: string) => Promise<string | null>;
  updatePassword: (password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
}

// versão dos termos aceitos no cadastro (ver standalone/LegalPage.tsx)
const TERMOS_VERSAO = '2026-12-16-rascunho';

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [recovery, setRecovery] = useState(false);

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setUser(data.session?.user ?? null);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      // só troca o objeto quando a pessoa muda (renovar o token não pode refazer as consultas)
      setUser((prev) => (prev?.id === session?.user?.id ? prev : session?.user ?? null));
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<AuthState>(() => ({
    user,
    loading,
    recovery,
    signIn: async (email, password) => {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      return error ? error.message : null;
    },
    signUp: async (email, password, name, termosAceitosEm) => {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(), password,
        options: { data: { full_name: name.trim(), ...(termosAceitosEm ? { termos_aceitos_em: termosAceitosEm, termos_versao: TERMOS_VERSAO } : {}) }, emailRedirectTo: window.location.origin },
      });
      return { error: error ? error.message : null, needsConfirmation: !error && !data.session };
    },
    resetPassword: async (email) => {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin });
      return error ? error.message : null;
    },
    updatePassword: async (password) => {
      const { error } = await supabase.auth.updateUser({ password });
      if (!error) setRecovery(false);
      return error ? error.message : null;
    },
    // O logout apaga a sessão do aparelho antes de limpar a tela.
    signOut: async () => {
      await supabase.auth.signOut();
      setUser(null);
      setRecovery(false);
    },
  }), [user, loading, recovery]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth precisa estar dentro de AuthProvider');
  return ctx;
}
