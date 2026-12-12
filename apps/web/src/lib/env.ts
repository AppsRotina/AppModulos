/** Configuração do app. Valores vêm de .env.local (ignorado pelo git). */
export const env = {
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL ?? '',
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
  /** Produto deste app (id em products). Define quais módulos ele tem. */
  productId: import.meta.env.VITE_PRODUCT_ID ?? 'base-projetos',
};
