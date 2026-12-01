GRANT SELECT ON public.product_stock TO anon, authenticated;

CREATE POLICY "Stock readable" ON public.product_stock
FOR SELECT TO anon, authenticated
USING (true);