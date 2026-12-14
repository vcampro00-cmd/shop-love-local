-- Run in a transaction and roll back: no real customer rows are changed.
BEGIN;
DO $$
DECLARE a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); g uuid := gen_random_uuid();
BEGIN
 INSERT INTO public.payment_reminders(id,name,phone,amount,cash,group_id,group_total,sale_total) VALUES(a,'amount test','',100,true,g,200,300),(b,'amount test','',100,true,g,200,300);
 UPDATE public.payment_reminders SET amount=125.50 WHERE id=a;
 IF NOT EXISTS(SELECT 1 FROM public.payment_reminders WHERE id=a AND amount=125.50 AND group_total=225.50 AND sale_total=325.50) THEN RAISE EXCEPTION 'Edited totals incorrect'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.payment_reminders WHERE id=b AND amount=100 AND group_total=225.50 AND sale_total=325.50) THEN RAISE EXCEPTION 'Other instalment incorrect'; END IF;
 UPDATE public.payment_reminders SET paid_session_id='test-'||a WHERE id=a;
 BEGIN
 UPDATE public.payment_reminders SET amount=130 WHERE id=a;
 RAISE EXCEPTION 'Paid amount was editable';
 EXCEPTION WHEN OTHERS THEN
 IF SQLERRM='Paid amount was editable' THEN RAISE; END IF;
 END;
END $$;
ROLLBACK;
