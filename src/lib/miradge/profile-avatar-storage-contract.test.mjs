import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("profile photos can be selected from the device gallery and uploaded safely", async () => {
  const settings = await read("../../routes/settings.tsx");
  const migration = await read("../../../supabase/migrations/20261113055617_miradge_profile_avatar_storage.sql");
  const upsertPolicy = await read("../../../supabase/migrations/20261113060206_miradge_avatar_upsert_select_policy.sql");

  assert.match(settings, /type="file"/);
  assert.match(settings, /accept="image\/jpeg,image\/png,image\/webp"/);
  assert.match(settings, /sanitizeImageForChat\(file\)/);
  assert.match(settings, /supabase\.storage[\s\S]*?from\("avatars"\)[\s\S]*?\.upload\(/);
  assert.match(settings, /supabase\.auth\.updateUser\([\s\S]*?avatar_url: versionedUrl/);
  assert.match(settings, /supabase\.auth\.updateUser\([\s\S]*?display_name: name/);
  assert.doesNotMatch(settings, /fetch\("\/api\/account"/);
  assert.doesNotMatch(settings, /Profile photo URL/);

  assert.match(migration, /insert into storage\.buckets/);
  assert.match(migration, /values \('avatars', 'avatars', true, 5242880, array\['image\/jpeg'\]\)/);
  assert.match(migration, /for insert to authenticated/);
  assert.match(migration, /for update to authenticated/);
  assert.match(migration, /for delete to authenticated/);
  assert.match(migration, /storage\.foldername\(name\).*auth\.uid/);
  assert.match(upsertPolicy, /for select to authenticated/);
  assert.match(upsertPolicy, /storage\.foldername\(name\).*auth\.uid/);
});
