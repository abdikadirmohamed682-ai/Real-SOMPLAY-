# SOMPLAY Supabase Backend Setup

1. Create a Supabase project at https://supabase.com/dashboard.
2. Open the SQL Editor and run the migration scripts in order:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/002_storage_buckets.sql`
   - `supabase/migrations/003_rls_and_realtime.sql`
   - `supabase/migrations/004_public_guest_read_rls.sql`
3. In Authentication -> URL Configuration, add your application URL to Site URL and Redirect URLs for email verification and password recovery links.
4. Copy your Project URL and `anon` public key from Project Settings -> API into `.env`:
   - `VITE_SUPABASE_URL="https://your-project-id.supabase.co"`
   - `VITE_SUPABASE_ANON_KEY="your-anon-public-key"`
5. Never expose `service_role` keys in client code.
