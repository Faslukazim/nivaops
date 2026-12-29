import { createClient } from '@supabase/supabase-js';
import {captureAuthRedirect} from '../utils/authRecovery';

// Capture recovery intent before Supabase consumes the callback fragment.
export const initialAuthRedirect=captureAuthRedirect(typeof window!=='undefined'?window.location:null);

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const hasSupabaseConfig = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = hasSupabaseConfig
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;

export const supabaseFunctionsUrl = supabaseUrl
  ? `${supabaseUrl}/functions/v1`
  : null;
