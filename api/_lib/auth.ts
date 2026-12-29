import type { User } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "./supabaseAdmin.js";

export interface AuthResult {
  user: User | null;
  error?: string;
  status?: number;
}

function parseAllowlist(raw: string | undefined, lowercase: boolean): Set<string> {
  if (!raw) return new Set();
  const entries = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => (lowercase ? item.toLowerCase() : item));
  return new Set(entries);
}

/**
 * Fail-closed admin check using server-controlled signals only:
 * 1. Supabase `app_metadata.role === "admin"` (never user-editable `user_metadata`).
 * 2. `ADMIN_USER_IDS` server env allowlist (comma-separated Supabase user IDs).
 * 3. `ADMIN_EMAILS` server env allowlist (comma-separated emails; requires verified email).
 */
export function isAuthorizedAdmin(user: User): boolean {
  const appMetadata = user.app_metadata;
  if (
    typeof appMetadata === "object"
    && appMetadata !== null
    && appMetadata.role === "admin"
  ) {
    return true;
  }

  const allowedUserIds = parseAllowlist(process.env.ADMIN_USER_IDS, false);
  if (allowedUserIds.has(user.id)) {
    return true;
  }

  const allowedEmails = parseAllowlist(process.env.ADMIN_EMAILS, true);
  const email = typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
  const isVerified = Boolean(user.email_confirmed_at);
  if (email && isVerified && allowedEmails.has(email)) {
    return true;
  }

  return false;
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
