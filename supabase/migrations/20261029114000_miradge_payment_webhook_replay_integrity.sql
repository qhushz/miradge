-- Make Razorpay BYO pass activation idempotent only for the exact same payment.
-- A replay for a different payment ID or amount/currency must not be accepted.
CREATE OR REPLACE FUNCTION public.miradge_activate_byo_pass(
  _payment_link_id text,
  _payment_id text,
  _amount_paid integer,
  _currency text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  _payment public.miradge_byo_payments%rowtype;
  _end timestamptz;
BEGIN
  SELECT *
    INTO _payment
    FROM public.miradge_byo_payments
   WHERE razorpay_payment_link_id = _payment_link_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown BYO payment link' USING errcode = '22023';
  END IF;

  IF _payment.status = 'paid' THEN
    IF _payment.razorpay_payment_id IS DISTINCT FROM _payment_id
       OR _amount_paid IS DISTINCT FROM _payment.amount_paise
       OR _currency IS DISTINCT FROM _payment.currency THEN
      RAISE EXCEPTION 'BYO payment replay does not match the original payment'
        USING errcode = '22023';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'already_activated', true,
      'user_id', _payment.user_id,
      'plan', _payment.plan,
      'expires_at', _payment.expires_at
    );
  END IF;

  IF _payment.status <> 'pending'
     OR _amount_paid IS NULL
     OR _amount_paid <> _payment.amount_paise
     OR _currency IS NULL
     OR _currency <> _payment.currency
     OR _payment_id IS NULL
     OR pg_catalog.length(_payment_id) < 5 THEN
    RAISE EXCEPTION 'BYO payment details do not match the pending checkout'
      USING errcode = '22023';
  END IF;

  _end := CASE _payment.plan
    WHEN 'byo_daily' THEN pg_catalog.now() + interval '24 hours'
    WHEN 'byo_weekly' THEN pg_catalog.now() + interval '7 days'
    WHEN 'byo_monthly' THEN pg_catalog.now() + interval '1 month'
    ELSE NULL
  END;

  IF _end IS NULL THEN
    RAISE EXCEPTION 'Unsupported BYO pass plan' USING errcode = '22023';
  END IF;

  INSERT INTO public.miradge_byo_passes
    (user_id, status, plan, current_period_end, updated_at)
  VALUES
    (_payment.user_id, 'active', _payment.plan, _end, pg_catalog.now())
  ON CONFLICT (user_id) DO UPDATE
    SET status = 'active',
        plan = excluded.plan,
        current_period_end = excluded.current_period_end,
        updated_at = excluded.updated_at;

  UPDATE public.miradge_byo_payments
     SET status = 'paid',
         razorpay_payment_id = _payment_id,
         paid_at = pg_catalog.now(),
         expires_at = _end,
         updated_at = pg_catalog.now()
   WHERE id = _payment.id;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'already_activated', false,
    'user_id', _payment.user_id,
    'plan', _payment.plan,
    'expires_at', _end
  );
END;
$function$;

-- Retain the server-only RPC boundary after replacing its implementation.
REVOKE ALL ON FUNCTION public.miradge_activate_byo_pass(text, text, integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.miradge_activate_byo_pass(text, text, integer, text)
  TO service_role;
