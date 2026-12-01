DROP POLICY IF EXISTS "Stock readable" ON public.product_stock;
REVOKE SELECT ON public.product_stock FROM anon;