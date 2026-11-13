drop policy if exists "MIRADGE users select own avatar for upsert" on storage.objects;
create policy "MIRADGE users select own avatar for upsert"
on storage.objects for select to authenticated
using (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);
