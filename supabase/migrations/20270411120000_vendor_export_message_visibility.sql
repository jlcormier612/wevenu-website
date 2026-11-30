-- Corrective follow-up to 20270410120000_vendor_data_export.sql (already on Sandbox).
-- Align get_vendor_export() conversation message visibility with get_vendor_conversation:
-- exclude internal_note, phone_log, voicemail, push (canonical staff-private / non-vendor channels).
-- Also list couple_vendor_inquiry threads the same way the vendor inbox does (via VVR).
-- Additive CREATE OR REPLACE only — does not rewrite applied migration history.

create or replace function public.get_vendor_export()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_vendor_id uuid := public.current_user_vendor_id();
begin
  if v_vendor_id is null then
    return jsonb_build_object('error', 'not_authorized');
  end if;

  -- Guard: caller must be an active member of this vendor (or HQ support).
  if not exists (
    select 1
      from public.vendor_users vu
     where vu.vendor_id = v_vendor_id
       and vu.user_id = auth.uid()
       and vu.is_active = true
  ) and not (
    public.is_hq_admin()
    and exists (
      select 1 from public.htc_support_context c
       where c.user_id = auth.uid()
         and c.expires_at > now()
         and c.portal = 'vendor'
         and c.vendor_id = v_vendor_id
    )
  ) then
    return jsonb_build_object('error', 'not_authorized');
  end if;

  return jsonb_build_object(
    'exportedAt', now(),
    'vendorId', v_vendor_id,
    'profile', (
      select jsonb_build_object(
        'id', v.id,
        'businessName', v.business_name,
        'category', v.category,
        'contactName', v.contact_name,
        'email', v.email,
        'phone', v.phone,
        'websiteUrl', v.website_url,
        'instagramUrl', v.instagram_url,
        'facebookUrl', v.facebook_url,
        'pinterestUrl', v.pinterest_url,
        'tiktokUrl', v.tiktok_url,
        'description', v.description,
        'logoUrl', v.logo_url,
        'pricingTier', v.pricing_tier,
        'heroImageUrl', v.hero_image_url,
        'coverImageUrl', v.cover_image_url,
        'serviceArea', v.service_area,
        'insuranceExpiry', v.insurance_expiry,
        'profileSlug', v.profile_slug,
        'isMarketplaceListed', v.is_marketplace_listed,
        'averageRating', v.average_rating,
        'reviewCount', v.review_count,
        'isClaimed', v.is_claimed,
        'acceptingInquiries', v.accepting_inquiries,
        'availabilityNotes', v.availability_notes,
        'createdAt', v.created_at,
        'updatedAt', v.updated_at
      )
      from public.vendors v
      where v.id = v_vendor_id
    ),
    'venueRelationships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', vvr.id,
        'venueId', vvr.venue_id,
        'venueName', ven.name,
        'status', vvr.status,
        'preferenceLevel', vvr.preference_level,
        'displayOrder', vvr.display_order,
        'isRequired', vvr.is_required,
        'isInHouse', vvr.is_in_house,
        'promotionHeadline', vvr.promotion_headline,
        'promotionDetails', vvr.promotion_details,
        'addedAt', vvr.added_at,
        'updatedAt', vvr.updated_at
      ) order by ven.name nulls last, vvr.added_at)
      from public.venue_vendor_relationships vvr
      left join public.venues ven on ven.id = vvr.venue_id
      where vvr.vendor_id = v_vendor_id
        and vvr.status is distinct from 'inactive'
    ), '[]'::jsonb),
    'packages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'name', p.name,
        'description', p.description,
        'price', p.price,
        'priceType', p.price_type,
        'isActive', p.is_active,
        'sortOrder', p.sort_order,
        'createdAt', p.created_at,
        'updatedAt', p.updated_at
      ) order by p.sort_order, p.name)
      from public.vendor_packages p
      where p.vendor_id = v_vendor_id
    ), '[]'::jsonb),
    'faqs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id,
        'question', f.question,
        'answer', f.answer,
        'sortOrder', f.sort_order,
        'createdAt', f.created_at,
        'updatedAt', f.updated_at
      ) order by f.sort_order, f.created_at)
      from public.vendor_faqs f
      where f.vendor_id = v_vendor_id
    ), '[]'::jsonb),
    'availability', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'date', a.date,
        'isBlocked', a.is_blocked,
        'note', a.note,
        'source', a.source,
        'createdAt', a.created_at
      ) order by a.date)
      from public.vendor_availability a
      where a.vendor_id = v_vendor_id
    ), '[]'::jsonb),
    'eventAssignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', eva.id,
        'venueId', eva.venue_id,
        'venueName', ven.name,
        'eventId', eva.event_id,
        'eventName', e.name,
        'eventDate', e.event_date,
        'eventEndDate', e.event_end_date,
        'arrivalTime', eva.arrival_time,
        'setupLocation', eva.setup_location,
        'loadInNotes', eva.load_in_notes,
        'notes', eva.notes,
        'agreedFee', eva.agreed_fee,
        'paymentStatus', eva.payment_status,
        'checkedInAt', eva.checked_in_at,
        'setupCompleteAt', eva.setup_complete_at,
        'createdAt', eva.created_at
      ) order by e.event_date nulls last, eva.created_at)
      from public.event_vendor_assignments eva
      left join public.events e on e.id = eva.event_id
      left join public.venues ven on ven.id = eva.venue_id
      where eva.vendor_id = v_vendor_id
    ), '[]'::jsonb),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id,
        'name', d.name,
        'fileName', d.file_name,
        'fileSize', d.file_size,
        'mimeType', d.mime_type,
        'category', d.category,
        'notes', d.notes,
        'expiresAt', d.expires_at,
        'createdAt', d.created_at,
        'updatedAt', d.updated_at
      ) order by d.created_at desc)
      from public.vendor_library_documents d
      where d.vendor_id = v_vendor_id
    ), '[]'::jsonb),
    'inquiries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'venueId', i.venue_id,
        'venueName', ven.name,
        'source', i.source,
        'status', i.status,
        'contactName', i.contact_name,
        'contactEmail', i.contact_email,
        'eventDate', i.event_date,
        'eventType', i.event_type,
        'notes', i.notes,
        'followUpAt', i.follow_up_at,
        'createdAt', i.created_at,
        'updatedAt', i.updated_at
      ) order by i.created_at desc)
      from public.vendor_inquiries i
      left join public.venues ven on ven.id = i.venue_id
      where i.vendor_id = v_vendor_id
    ), '[]'::jsonb),
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id,
        'eventId', t.event_id,
        'title', t.title,
        'dueDate', t.due_date,
        'status', t.status,
        'source', t.source,
        'notes', t.notes,
        'completedAt', t.completed_at,
        'coupleVisibility', t.couple_visibility,
        'createdAt', t.created_at
      ) order by t.due_date nulls last, t.created_at)
      from public.vendor_tasks t
      where t.vendor_id = v_vendor_id
    ), '[]'::jsonb),
    -- Conversations + messages: same visibility as get_vendor_conversation /
    -- get_vendor_conversation_inbox (EVA venue/couple threads + VVR inquiries).
    'conversations', coalesce((
      select jsonb_agg(t order by t->>'lastMessageAt' desc nulls last)
      from (
        select jsonb_build_object(
          'id', c.id,
          'venueId', c.venue_id,
          'venueName', ven.name,
          'conversationKind', c.conversation_kind,
          'title', c.title,
          'eventVendorAssignmentId', c.event_vendor_assignment_id,
          'lastMessageAt', c.last_message_at,
          'createdAt', c.created_at,
          'messages', coalesce((
            select jsonb_agg(jsonb_build_object(
              'id', m.id,
              'senderType', m.sender_type,
              'channel', m.channel,
              'body', m.body,
              'sentAt', m.sent_at,
              'status', m.status
            ) order by m.sent_at)
            from public.conversation_messages m
            where m.conversation_id = c.id
              -- Match get_vendor_conversation fail-closed channel predicate.
              and m.channel not in ('internal_note', 'phone_log', 'voicemail', 'push')
          ), '[]'::jsonb)
        ) as t
        from public.conversations c
        join public.event_vendor_assignments eva
          on eva.id = c.event_vendor_assignment_id
        left join public.venues ven on ven.id = c.venue_id
        where eva.vendor_id = v_vendor_id
          and c.conversation_kind in ('venue_vendor', 'couple_vendor')

        union all

        select jsonb_build_object(
          'id', c.id,
          'venueId', c.venue_id,
          'venueName', ven.name,
          'conversationKind', c.conversation_kind,
          'title', c.title,
          'eventVendorAssignmentId', c.event_vendor_assignment_id,
          'lastMessageAt', c.last_message_at,
          'createdAt', c.created_at,
          'messages', coalesce((
            select jsonb_agg(jsonb_build_object(
              'id', m.id,
              'senderType', m.sender_type,
              'channel', m.channel,
              'body', m.body,
              'sentAt', m.sent_at,
              'status', m.status
            ) order by m.sent_at)
            from public.conversation_messages m
            where m.conversation_id = c.id
              and m.channel not in ('internal_note', 'phone_log', 'voicemail', 'push')
          ), '[]'::jsonb)
        ) as t
        from public.conversations c
        join public.venue_vendor_relationships vvr
          on vvr.id = c.vendor_relationship_id
        left join public.venues ven on ven.id = c.venue_id
        where c.conversation_kind = 'couple_vendor_inquiry'
          and vvr.vendor_id = v_vendor_id
          and vvr.status is distinct from 'inactive'
      ) threads
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_vendor_export() from public, anon;
grant execute on function public.get_vendor_export() to authenticated;

comment on function public.get_vendor_export() is
  'Vendor Portal Export my data — portable JSON; message visibility matches get_vendor_conversation.';
