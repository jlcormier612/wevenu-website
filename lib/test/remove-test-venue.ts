/**
 * SQL that removes a test venue and everything under it.
 *
 * Built-in schedule types and a venue's last owner can't be deleted, so
 * deleting the venue on its own fails. The test user then stays behind, and the
 * next run fails to insert it.
 */
export function removeTestVenueSql(venueId: string): string {
  return `
    set session_replication_role = replica;
    delete from public.venue_schedule_item_types where venue_id = '${venueId}';
    set session_replication_role = origin;
    set htc.allow_last_owner_change = '1';
    delete from public.venues where id = '${venueId}';
    set htc.allow_last_owner_change = '0';`;
}
