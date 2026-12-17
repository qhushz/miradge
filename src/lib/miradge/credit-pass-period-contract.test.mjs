import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
const periods = read("../../../supabase/migrations/20261216130000_miradge_credit_period_per_pass.sql");
const byo = read("../../../supabase/migrations/20261216140000_miradge_byo_pass_switches_ai_mode.sql");

test("credits are counted per pass, not per calendar month, for every paid plan", () => {
  assert.match(periods, /'daily' then s\.current_period_end - interval '24 hours'/);
  assert.match(periods, /'weekly' then s\.current_period_end - interval '7 days'/);
  assert.match(periods, /'pro' then s\.current_period_end - interval '1 month'/);
  assert.match(periods, /'max' then s\.current_period_end - interval '1 month'/);
  for (const fn of ["miradge_consume_credit", "miradge_refund_credit", "miradge_peek_credits"]) {
    const body = periods.slice(periods.indexOf("function public." + fn));
    assert.match(body.slice(0, 900), /miradge_credit_period_start\(_user_id, plan_name\)/, fn);
  }
  assert.doesNotMatch(periods.slice(periods.indexOf("function public.miradge_consume_credit")), /p timestamptz\s*:?=\s*date_trunc/);
});

test("the credit period helpers are not callable by browsers", () => {
  assert.match(periods, /revoke all on function public\.miradge_credit_period_start\(uuid, text\) from public, anon, authenticated/);
  assert.match(periods, /grant execute on function public\.miradge_credit_period_end\(uuid, text\) to service_role/);
});

test("a paid BYO pass switches the account to BYO mode, and payment checks stay in place", () => {
  assert.match(byo, /UPDATE public\.profiles SET ai_mode = 'byo'/);
  assert.match(byo, /_amount_paid <> _payment\.amount_paise/);
  assert.match(byo, /replay does not match the original payment/);
  assert.match(byo, /SECURITY DEFINER/);
});
