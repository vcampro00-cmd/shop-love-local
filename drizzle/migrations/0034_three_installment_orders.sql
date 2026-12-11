ALTER TABLE public.orders ADD COLUMN second_paid_at timestamptz, ADD COLUMN third_amount numeric NOT NULL DEFAULT 0, ADD COLUMN third_charge_due_at timestamptz, ADD COLUMN third_paid_at timestamptz;
ALTER TABLE public.orders DROP CONSTRAINT orders_payment_plan_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_payment_plan_check CHECK (payment_plan IN ('full', 'split', 'split3'));
UPDATE public.orders SET second_paid_at = updated_at WHERE payment_plan = 'split' AND payment_status = 'paye';