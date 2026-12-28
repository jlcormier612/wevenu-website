-- Name the online part of a partly paid installment "(second payment)".
-- "(remaining balance)" repeated itself on installments already called Remaining balance.

create or replace function public.record_online_payment_on_partial_installment(
  p_venue_id uuid,
  p_item_id uuid,
  p_collected numeric,
  p_payment_intent_id text,
  p_method_type text,
  p_checkout_session_id text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_item public.payment_line_items%rowtype;
  v_paid numeric;
  v_rest numeric;
  v_collected numeric;
  v_full boolean;
  v_fee numeric;
  v_fee_tax numeric;
  v_new_id uuid;
begin
  select * into v_item
  from public.payment_line_items
  where id = p_item_id and venue_id = p_venue_id
  for update;

  if v_item.id is null then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if v_item.status = 'paid' then
    return jsonb_build_object('outcome', 'already_paid');
  end if;
  v_paid := coalesce(v_item.paid_amount, 0);
  v_rest := round(v_item.amount - v_paid, 2);
  if v_item.status <> 'partially_paid' or v_paid <= 0 or v_rest <= 0 then
    return jsonb_build_object('outcome', 'not_partial');
  end if;

  v_collected := greatest(0, round(coalesce(p_collected, v_rest), 2));
  v_full := v_collected + 0.009 >= v_rest;
  v_fee := greatest(0, coalesce(v_item.pending_method_fee_amount, 0));
  v_fee_tax := case when v_fee > 0 then greatest(0, coalesce(v_item.pending_method_fee_tax_amount, 0)) else 0 end;

  update public.payment_line_items
  set amount = v_paid,
      status = 'paid',
      stripe_checkout_session_id = null,
      pending_method_fee_amount = 0,
      pending_method_fee_kind = null,
      pending_method_fee_tax_amount = 0
  where id = v_item.id;

  update public.payment_line_items
  set sort_order = sort_order + 1
  where schedule_id = v_item.schedule_id
    and venue_id = p_venue_id
    and sort_order > v_item.sort_order;

  insert into public.payment_line_items (
    venue_id, schedule_id, label, amount, due_date, status, obligation_kind, sort_order,
    paid_at, paid_amount, payment_method, reference_number,
    stripe_payment_intent_id, stripe_checkout_session_id, stripe_payment_method_type,
    method_fee_amount, method_fee_kind, method_fee_tax_amount
  ) values (
    p_venue_id, v_item.schedule_id, v_item.label || ' (second payment)', v_rest, v_item.due_date,
    case when v_full then 'paid' else 'partially_paid' end, v_item.obligation_kind, v_item.sort_order + 1,
    now(), case when v_full then v_rest else v_collected end, 'stripe', p_payment_intent_id,
    p_payment_intent_id, coalesce(p_checkout_session_id, v_item.stripe_checkout_session_id), p_method_type,
    v_fee, case when v_fee > 0 then v_item.pending_method_fee_kind end, v_fee_tax
  )
  returning id into v_new_id;

  return jsonb_build_object('outcome', 'split', 'item_id', v_new_id);
end;
$$;

revoke all on function public.record_online_payment_on_partial_installment(uuid, uuid, numeric, text, text, text) from public;
revoke all on function public.record_online_payment_on_partial_installment(uuid, uuid, numeric, text, text, text) from anon;
revoke all on function public.record_online_payment_on_partial_installment(uuid, uuid, numeric, text, text, text) from authenticated;
grant execute on function public.record_online_payment_on_partial_installment(uuid, uuid, numeric, text, text, text) to service_role;

update public.payment_line_items rest
set label = earlier.label || ' (second payment)'
from public.payment_line_items earlier
where earlier.schedule_id = rest.schedule_id
  and earlier.venue_id = rest.venue_id
  and earlier.sort_order = rest.sort_order - 1
  and earlier.status <> 'cancelled'
  and rest.stripe_payment_intent_id is not null
  and rest.label = earlier.label || ' (remaining balance)';

notify pgrst, 'reload schema';
