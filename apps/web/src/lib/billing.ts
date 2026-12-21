import { supabase } from './supabase';
import { env } from './env';

/** Chama uma Edge Function de assinatura com o login da pessoa. Lança erro com a mensagem pronta para a tela. */
export async function callBilling<T = Record<string, unknown>>(name: 'create-subscription' | 'cancel-subscription' | 'sync-subscription', organizationId: string): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const response = await fetch(`${env.supabaseUrl}/functions/v1/${name}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${data.session?.access_token ?? ''}`,
      apikey: env.supabaseAnonKey,
    },
    body: JSON.stringify({ organizationId }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Algo deu errado. Tente de novo.');
  return body as T;
}
