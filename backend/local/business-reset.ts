const businessTables = [
  // Stock movements reference order items through the composite order-item/product foreign key.
  'order_mutations', 'order_status_history', 'stock_movements', 'order_items', 'orders',
  'product_image_mutations', 'products', 'companies', 'customers', 'stock_imports',
] as const;

type Query = (statement: string) => Promise<{ rows: unknown[] }>;

export async function inspectBusinessReset(query: Query) {
  const counters = [...businessTables, 'users', 'auth_sessions'].map((table) =>
    `'${table}', (select count(*)::text from public.${table})`).join(', ');
  const { rows } = await query(`select jsonb_build_object(${counters}) as counts,
    (select count(*)::text from public.product_image_mutations
      where status = 'uploading' or cleanup_after is not null or lease_id is not null) as pending_images,
    (select coalesce(jsonb_agg(jsonb_build_object('productId', id, 'fileId', image_file_id,
      'url', image_url, 'status', 'database reference recorded')), '[]'::jsonb)
      from public.products where image_file_id is not null) as retained_images`);
  return rows[0] as { counts: Record<string, string>; pending_images: string; retained_images: object[] };
}

// The caller supplies an open transaction and writes the recovery manifest before deleting rows.
export async function resetBusinessData(query: Query, saveManifest: (manifest: Awaited<ReturnType<typeof inspectBusinessReset>>) => Promise<void>) {
  await query('set local lock_timeout = \'10s\'');
  const inventory = await query('select id from public.inventory_state for update');
  const customers = await query('select id from public.customer_state for update');
  if (inventory.rows.length !== 1 || customers.rows.length !== 1) {
    throw new Error('Expected one inventory state and one customer state row.');
  }
  const before = await inspectBusinessReset(query);
  if (before.pending_images !== '0') throw new Error('Resolve image operations and pending cleanup before resetting business data.');
  await saveManifest(before);

  for (const table of businessTables) await query(`delete from public.${table}`);
  await query('alter sequence public.order_number_seq restart with 1');
  await query(`update public.inventory_state set revision = revision + 1, reset_revision = revision + 1,
    stock_import_generation = stock_import_generation + 1, updated_at = now()`);
  await query('update public.customer_state set revision = revision + 1, updated_at = now()');

  const after = await inspectBusinessReset(query);
  const { rows } = await query(`select last_value::text, is_called,
    (select column_default from information_schema.columns where table_schema = 'public'
      and table_name = 'orders' and column_name = 'order_number') as order_default
    from public.order_number_seq`);
  const sequence = rows[0] as { last_value: string; is_called: boolean; order_default: string };
  if (businessTables.some((table) => after.counts[table] !== '0') || after.counts.users !== before.counts.users
    || after.counts.auth_sessions !== before.counts.auth_sessions || sequence.last_value !== '1'
    || sequence.is_called || !sequence.order_default.includes('order_number_seq')) {
    throw new Error('Business reset verification failed.');
  }
  return { deleted: Object.fromEntries(businessTables.map((table) => [table, before.counts[table]])),
    loginUsers: after.counts.users, retainedImageFiles: before.retained_images.length };
}
