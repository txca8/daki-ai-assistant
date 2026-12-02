# Supabase migrations

Apply these files in order in the Supabase SQL Editor (or your migration runner):

1. `0001_user_group_data.sql` — user/group profiles, settings and lifetime counters.
2. `0002_atomic_usage_accounting.sql` — dated usage events and the RPC functions used by `database/supabase.js`.
3. `0003_learning_and_file_metadata.sql` — learning progress and file metadata. File bytes remain in Tigris.
4. `0004_file_metadata_owner_immutability.sql` — prevents an existing file ID from being reassigned to another owner or Bot/Business scope.

The migrations are additive. They do not copy data out of D1 or delete legacy records. The Worker must use the server-side `SUPABASE_SECRET_KEY`; never expose it in browser code.

After applying all four, verify that the tables `daki_user_profiles`, `daki_group_profiles`, `daki_user_settings`, `daki_group_settings`, `daki_usage_counters`, `daki_usage_events`, `daki_learning_profiles`, and `daki_file_metadata` exist, and that the RPCs `daki_increment_usage_counter`, `daki_usage_summary`, `daki_top_usage`, and `daki_entity_usage` are available to `service_role`.
