import { AlertTriangle, Database } from 'lucide-react';
import { missingSupabaseVars } from '../lib/supabase';

export function SupabaseSetupBanner() {
  if (missingSupabaseVars.length === 0) return null;

  return (
    <div
      role="status"
      className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-left"
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 rounded-lg bg-amber-100 p-2 text-amber-800 shrink-0">
          <AlertTriangle className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <h3 className="font-display text-sm font-semibold text-[#111827]">
            Supabase Configuration Required
          </h3>
          <p className="text-xs leading-relaxed text-[#4B5563]">
            Authentication, posts, media uploads, friendships, and real-time
            messaging require a connected Supabase project. Set these
            environment variables before signing in:
          </p>
          <ul className="space-y-1 text-xs font-mono text-[#111827]">
            {missingSupabaseVars.map((envVar) => (
              <li
                key={envVar}
                className="rounded-md bg-white/90 px-2.5 py-1 border border-amber-200/80"
              >
                {envVar}
              </li>
            ))}
          </ul>
          <div className="flex items-start gap-2 pt-1 text-xs text-[#4B5563]">
            <Database className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-800" />
            <span>
              Apply SQL migrations in{' '}
              <code className="font-mono text-[#111827]">
                supabase/migrations/001–003
              </code>{' '}
              to provision tables, storage buckets, RLS policies, and Realtime.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
