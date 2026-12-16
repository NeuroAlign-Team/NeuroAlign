import { createClient } from "@supabase/supabase-js";

// Public Supabase URL and RLS-protected anon key so cloned repos work out of the box.
// Set NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY to override for another project.
const DEFAULT_SUPABASE_URL = "https://xbezpdgajeubwtgdqjll.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhiZXpwZGdhamV1Ynd0Z2RxamxsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY2NTU2MTcsImV4cCI6MjExMjIzMTYxN30.SKo2-wvf0M7lmuj2_IWwbxyF1jfBXky96PyYjwBGt1I";

const url = (
  process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
  process.env.VITE_SUPABASE_URL?.trim() ||
  DEFAULT_SUPABASE_URL
);
const anonKey = (
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
  process.env.VITE_SUPABASE_ANON_KEY?.trim() ||
  DEFAULT_SUPABASE_ANON_KEY
);

export const supabaseConfigured = Boolean(url && anonKey);

export const supabase = supabaseConfigured && url && anonKey
  ? createClient(url, anonKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null;
