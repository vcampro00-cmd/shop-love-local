ALTER TABLE public.payment_reminders ADD COLUMN checkout_started_at timestamptz;
CREATE FUNCTION public.sync_reminder_amount() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE delta numeric;
BEGIN
 IF NEW.amount IS NOT DISTINCT FROM OLD.amount THEN RETURN NEW; END IF;
 IF OLD.paid_session_id IS NOT NULL OR OLD.cancelled_at IS NOT NULL OR OLD.checkout_started_at IS NOT NULL OR (NOT OLD.cash AND OLD.stripe_payment_method_id IS NOT NULL) THEN RAISE EXCEPTION 'Ce paiement a déjà été payé, annulé ou démarré par carte.'; END IF;
 IF NEW.amount <= 0 OR NEW.amount > 1000000 THEN RAISE EXCEPTION 'Montant invalide.'; END IF;
 NEW.amount := round(NEW.amount, 2);
 delta := NEW.amount - OLD.amount;
 NEW.group_total := OLD.group_total + delta;
 NEW.sale_total := OLD.sale_total + delta;
 IF OLD.group_id IS NOT NULL THEN
 UPDATE public.payment_reminders SET group_total = group_total + delta, sale_total = sale_total + delta WHERE group_id = OLD.group_id AND id <> OLD.id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reminder_amount_totals BEFORE UPDATE OF amount ON public.payment_reminders FOR EACH ROW EXECUTE FUNCTION public.sync_reminder_amount();