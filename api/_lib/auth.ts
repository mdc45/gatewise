import type { User } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "./supabaseAdmin.js";

export interface AuthResult {
  user: User | null;
  error?: string;
  status?: number;
}

export async function authenticateBearer(
  authorization: string | string[] | undefined
): Promise<AuthResult> {
  const header = Array.isArray(authorization) ? authorization[0] : authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return { user: null, error: "Authentication required.", status: 401 };

  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) {
      return { user: null, error: "Invalid or expired session.", status: 401 };
    }
    return { user: data.user };
  } catch (error) {
    if (error instanceof Error && error.message === "SUPABASE_SERVER_CONFIG_MISSING") {
      return { user: null, error: "The server database service is not configured.", status: 503 };
    }
    return { user: null, error: "Authentication service unavailable.", status: 503 };
  }
}
