// =====================================================================
//  Your Supabase project details.
//  Supabase dashboard -> Project Settings -> API (or "Data API").
//
//  Paste the Project URL and the "anon" / "publishable" key below.
//  The anon key is designed to be public: the database rules in
//  supabase/schema.sql decide what each person can see.
//
//  NEVER paste the "service_role" / "secret" key here.
// =====================================================================

export const SUPABASE_URL = 'https://YOUR-PROJECT-ID.supabase.co';
export const SUPABASE_ANON_KEY = 'YOUR-ANON-KEY';

// Shown before anyone signs in. After sign-in the name and colour set on
// the admin dashboard (Settings -> Company) are used instead.
export const APP_NAME = 'Staff Attendance';

// Staff who sign up with a phone number get a hidden login address of
// the form <phone>@<this domain>. No email is ever sent to it.
export const PHONE_LOGIN_DOMAIN = 'phone.staff';
