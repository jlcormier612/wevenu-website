-- Couple payment collection guards.
-- Void, draft, and couple-hidden invoices stay off portal payment lists
-- and cannot open checkout. Checkout amount cannot exceed the invoice
-- balance still owed. Overdue marking uses the venue business date.

create or replace function public.get_portal_payments(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.client_portal_sessions%rowtype;
begin
  select * into v_session
  from public.client_portal_sessions
  where access_token = p_token
    and (expires_at is null or expires_at > now())
  limit 1;

  if v_session.id is null then
    return jsonb_build_object('error', 'invalid_token');
  end if;

  if v_session.access_level = 'planning' then
    return jsonb_build_object('schedules', '[]'::jsonb, 'invoices', '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'schedules', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id',          ps.id,
            'title',       ps.title,
            'totalAmount', ps.total_amount,
            'currency',    ps.currency,
            'notes',       ps.notes,
            'invoiceId',     ps.invoice_id,
            'displayName',   ps.invoice_display_name,
            'invoiceNumber', ps.invoice_number,
            'createdAt',     ps.created_at,
            'lineItems', (
              select coalesce(
                jsonb_agg(
                  jsonb_build_object(
                    'id',             pli.id,
                    'label',          pli.label,
                    'amount',         pli.amount,
                    'dueDate',        pli.due_date,
                    'status',         pli.status,
                    'paidAt',         pli.paid_at,
                    'paidAmount',     pli.paid_amount,
                    'refundedAmount', coalesce(pli.refunded_amount, 0),
                    'paymentMethod',  pli.payment_method,
                    'obligationKind', pli.obligation_kind,
                    'sortOrder',      pli.sort_order
                  )
                  order by pli.sort_order, pli.due_date nulls last
                ),
                '[]'::jsonb
              )
              from public.payment_line_items pli
              where pli.schedule_id = ps.id
                and pli.venue_id    = v_session.venue_id
                and pli.status     != 'cancelled'
            )
          )
          order by ps.created_at desc
        ),
        '[]'::jsonb
      )
      from (
        select distinct on (coalesce(ps0.invoice_id, ps0.id))
          ps0.*,
          inv.display_name as invoice_display_name,
          inv.invoice_number as invoice_number
        from public.payment_schedules ps0
        left join public.invoices inv on inv.id = ps0.invoice_id
        where ps0.client_id = v_session.client_id
          and ps0.venue_id  = v_session.venue_id
          and (
            ps0.invoice_id is null
            or (
              inv.status not in ('draft', 'void')
              and inv.is_couple_visible = true
            )
          )
        order by coalesce(ps0.invoice_id, ps0.id), ps0.created_at desc, ps0.id desc
      ) ps
    ),
    'invoices', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id',            inv.id,
            'invoiceNumber', inv.invoice_number,
            'displayName',   inv.display_name,
            'dueDate',       inv.due_date,
            'total',         inv.total,
            'balanceDue',    inv.balance_due,
            'status',        inv.status
          )
          order by inv.created_at desc
        ),
        '[]'::jsonb
      )
      from public.invoices inv
      where inv.client_id = v_session.client_id
        and inv.venue_id  = v_session.venue_id
        and inv.status not in ('draft', 'void')
        and inv.is_couple_visible = true
    )
  );
end;
$$;

grant execute on function public.get_portal_payments(text) to anon, authenticated;

create or replace function public.get_portal_checkout_context(p_token text, p_item_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.client_portal_sessions%rowtype;
  v_item    public.payment_line_items%rowtype;
  v_venue   public.venues%rowtype;
  v_invoice public.invoices%rowtype;
  v_invoice_id uuid;
  v_remaining numeric;
  v_collectible numeric;
begin
  select * into v_session
  from public.client_portal_sessions
  where access_token = p_token
    and (expires_at is null or expires_at > now())
  limit 1;

  if v_session.id is null then
    return jsonb_build_object('error', 'invalid_token');
  end if;

  if v_session.access_level not in ('couple', 'financial') then
    return jsonb_build_object('error', 'not_permitted');
  end if;

  select pli.* into v_item
  from public.payment_line_items pli
  join public.payment_schedules ps on ps.id = pli.schedule_id
  where pli.id = p_item_id
    and ps.client_id = v_session.client_id
    and pli.venue_id = v_session.venue_id;

  if v_item.id is null then
    return jsonb_build_object('error', 'not_found');
  end if;

  if v_item.status not in ('pending', 'overdue', 'partially_paid') then
    return jsonb_build_object('error', 'not_payable');
  end if;

  select ps.invoice_id into v_invoice_id
  from public.payment_schedules ps
  where ps.id = v_item.schedule_id;

  if v_invoice_id is not null then
    select * into v_invoice from public.invoices where id = v_invoice_id;
    if v_invoice.id is null
      or v_invoice.status in ('draft', 'void')
      or v_invoice.is_couple_visible is not true then
      return jsonb_build_object('error', 'not_payable');
    end if;
    if coalesce(v_invoice.balance_due, 0) <= 0 then
      return jsonb_build_object('error', 'not_payable');
    end if;
  end if;

  v_remaining := greatest(
    0,
    round(
      (
        v_item.amount
        - case
            when v_item.status = 'partially_paid' then coalesce(v_item.paid_amount, 0)
            else 0
          end
      )::numeric,
      2
    )
  );
  v_collectible := v_remaining;
  if v_invoice_id is not null then
    v_collectible := least(v_remaining, greatest(0, round(coalesce(v_invoice.balance_due, 0)::numeric, 2)));
  end if;
  if v_collectible <= 0 then
    return jsonb_build_object('error', 'not_payable');
  end if;

  select * into v_venue from public.venues where id = v_session.venue_id;

  if v_venue.stripe_account_id is null or v_venue.stripe_onboarding_status != 'connected' then
    return jsonb_build_object('error', 'stripe_not_connected');
  end if;

  return jsonb_build_object(
    'venueId',      v_venue.id,
    'clientId',     v_session.client_id,
    'stripeAccountId', v_venue.stripe_account_id,
    'chargesEnabled',  v_venue.stripe_charges_enabled,
    'acceptedPaymentMethods', to_jsonb(v_venue.stripe_accepted_payment_methods),
    'itemId',       v_item.id,
    'itemLabel',    v_item.label,
    'itemAmount',   v_collectible,
    'scheduleId',   v_item.schedule_id,
    'invoiceId',    v_invoice_id,
    'invoiceBalanceDue', case when v_invoice_id is null then null else v_invoice.balance_due end
  );
end;
$$;

grant execute on function public.get_portal_checkout_context(text, uuid) to anon, authenticated;

create or replace function public.mark_overdue_payments(p_venue_id uuid)
returns void
language sql
security invoker
set search_path = public
as $$
  update public.payment_line_items pli
  set status = 'overdue', updated_at = now()
  from public.venues v
  where pli.venue_id = p_venue_id
    and v.id = p_venue_id
    and pli.status = 'pending'
    and pli.due_date < (timezone(coalesce(nullif(v.timezone, ''), 'America/New_York'), now()))::date;
$$;

grant execute on function public.mark_overdue_payments(uuid) to authenticated;

notify pgrst, 'reload schema';
