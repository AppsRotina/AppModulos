-- Gerado por scripts/new-product.mjs para o produto base-projetos.
INSERT INTO public.products (id, name) VALUES
  ('base-projetos', 'Base Projetos')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;

INSERT INTO public.plans (id, product_id, name, price_amount, currency_id, is_active) VALUES
  ('free', 'base-projetos', 'Gratuito', 0, 'BRL', true),
  ('pro', 'base-projetos', 'Profissional', 49.90, 'BRL', true)
ON CONFLICT (id) DO UPDATE SET product_id = EXCLUDED.product_id, name = EXCLUDED.name,
  price_amount = EXCLUDED.price_amount, currency_id = EXCLUDED.currency_id, is_active = true;

DELETE FROM public.plan_modules WHERE plan_id = 'pro';
DELETE FROM public.product_modules WHERE product_id = 'base-projetos';
