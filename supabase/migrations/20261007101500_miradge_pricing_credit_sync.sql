-- Final launch entitlement sync with the public MIRADGE pricing page.
update public.miradge_credit_plans set
  request_credits = 100,
  image_credits = 3,
  updated_at = now()
where plan = 'free';

update public.miradge_credit_plans set
  request_credits = 300,
  image_credits = 2,
  updated_at = now()
where plan = 'daily';

update public.miradge_credit_plans set
  request_credits = 1800,
  image_credits = 8,
  updated_at = now()
where plan = 'weekly';

update public.miradge_credit_plans set
  request_credits = 7500,
  image_credits = 40,
  updated_at = now()
where plan = 'pro';

update public.miradge_credit_plans set
  request_credits = 12000,
  image_credits = 70,
  updated_at = now()
where plan = 'max';
