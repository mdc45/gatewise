import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { isSupabaseConfigured, supabase } from "../lib/supabase";
import type { Attempt, Progress } from "../types";

const AUTH_STORAGE_KEY = "gatewise_auth_v1";
const AUTH_VERSION = 1;
const authSupabaseConfigured = isSupabaseConfigured;

export interface AuthUser {
  id: string;
  name: string;
  email: string | null;
  provider: "guest" | "email" | "google";
  isRemote?: boolean;
}

export interface AuthService {
  restore(): AuthUser | null;
  continueAsGuest(): AuthUser;
  signInWithEmail(email: string, password: string): Promise<AuthUser>;
  signUpWithEmail(email: string, password: string): Promise<AuthUser>;
  signOut(): void;
}

export interface SignUpResult {
  needsEmailConfirmation: boolean;
}

interface AuthContextValue {
  user: AuthUser | null;
  authLoading: boolean;
  isSupabaseConfigured: boolean;
  continueAsGuest(): void;
  signInWithEmail(email: string, password: string): Promise<void>;
  signUpWithEmail(email: string, password: string): Promise<SignUpResult>;
  signInWithGoogle(): Promise<void>;
  signOut(): Promise<void>;
  syncProgress(progress: Progress): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isAuthUser(value: unknown): value is AuthUser {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === "string"
    && typeof record.name === "string"
    && (record.email === null || typeof record.email === "string")
    && (record.provider === "guest" || record.provider === "email" || record.provider === "google")
    && (record.isRemote === undefined || typeof record.isRemote === "boolean");
}

function persistLocalUser(user: AuthUser): void {
  try {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ version: AUTH_VERSION, user }));
  } catch (error) {
    console.error("Could not save the local GATEwise account.", error);
    throw new Error("Could not save this local profile. Check browser storage permissions and try again.");
  }
}

function readLocalUser(): AuthUser | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
  } catch (error) {
    console.error("Could not read the local GATEwise account.", error);
    return null;
  }
  if (!raw) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object"
      && parsed !== null
      && "version" in parsed
      && parsed.version === AUTH_VERSION
      && "user" in parsed
      && isAuthUser(parsed.user)
    ) {
      return parsed.user;
    }
    console.error("The saved local GATEwise account has an invalid schema.");
  } catch (error) {
    console.error("The saved local GATEwise account is corrupted.", error);
  }
  return null;
}

function clearLocalUser(): void {
  try {
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch (error) {
    console.error("Could not remove the local GATEwise account.", error);
    throw new Error("Could not sign out because browser storage is unavailable.");
  }
}

function localUserForEmail(email: string): AuthUser {
  const username = email.slice(0, email.indexOf("@")).replace(/[._-]+/g, " ").trim();
  const name = username.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()) || "GATEwise user";
  return { id: `local:${email}`, name, email, provider: "email" };
}

const localAuthService: AuthService = {
  restore: readLocalUser,
  continueAsGuest() {
    const user: AuthUser = { id: "guest", name: "Guest", email: null, provider: "guest" };
    persistLocalUser(user);
    return user;
  },
  async signInWithEmail(email) {
    const user = localUserForEmail(email);
    persistLocalUser(user);
    return user;
  },
  async signUpWithEmail(email) {
    const user = localUserForEmail(email);
    persistLocalUser(user);
    return user;
  },
  signOut: clearLocalUser
};

function toAuthUser(user: User): AuthUser {
  const metadata = user.user_metadata;
  const metadataName = metadata.full_name ?? metadata.name;
  const name = typeof metadataName === "string" && metadataName.trim()
    ? metadataName.trim()
    : user.email?.split("@")[0] || "GATEwise user";
  const provider = user.app_metadata.provider === "google" ? "google" : "email";
  return { id: user.id, name, email: user.email ?? null, provider, isRemote: true };
}

function toSessionRow(userId: string, attempt: Attempt) {
  return {
    user_id: userId,
    client_session_id: attempt.id,
    branch: attempt.branch,
    mode: attempt.mode,
    score: attempt.score,
    max_score: attempt.maxScore,
    accuracy: attempt.accuracy,
    total_ms: attempt.totalMs,
    question_ids: attempt.questionIds,
    answers: attempt.answers,
    times: attempt.times,
    marked: attempt.marked,
    completed_at: attempt.date
  };
}

function safeClearLocalUser(): void {
  try {
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch (error) {
    console.error("Could not remove the local GATEwise account.", error);
  }
}

export function AuthProvider({ children, service = localAuthService }: { children: ReactNode; service?: AuthService }) {
  const [user, setUser] = useState<AuthUser | null>(() => service.restore());
  const [authLoading, setAuthLoading] = useState<boolean>(() => Boolean(supabase && authSupabaseConfigured));

  const remoteUserId = user?.isRemote ? user.id : null;
  const remoteUserEmail = user?.isRemote ? user.email : null;
  const remoteUserName = user?.isRemote ? user.name : null;

  useEffect(() => {
    if (!supabase || !authSupabaseConfigured) {
      setAuthLoading(false);
      return;
    }
    let active = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      if (session?.user) {
        safeClearLocalUser();
        setUser(toAuthUser(session.user));
      } else {
        setUser((current) => current?.isRemote ? null : current);
      }
      setAuthLoading(false);
    });

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) {
        console.error("Could not restore the Supabase session.", error);
        return;
      }
      if (data.session?.user) {
        safeClearLocalUser();
        setUser(toAuthUser(data.session.user));
      }
    }).catch((error: unknown) => {
      console.error("Could not restore the Supabase session.", error);
    }).finally(() => {
      if (active) setAuthLoading(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    if (!supabase || !authSupabaseConfigured) {
      setUser(await service.signInWithEmail(email, password));
      return;
    }
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (!data.user) throw new Error("Supabase did not return a signed-in user.");
    safeClearLocalUser();
    setUser(toAuthUser(data.user));
  }, [service]);

  const signUpWithEmail = useCallback(async (email: string, password: string): Promise<SignUpResult> => {
    if (!supabase || !authSupabaseConfigured) {
      setUser(await service.signUpWithEmail(email, password));
      return { needsEmailConfirmation: false };
    }
    const { data, error } = await supabase.auth.signUp({ email, password });
    if (error) throw error;
    if (!data.user) throw new Error("Supabase did not return a user for this sign-up.");
    if (!data.session) {
      return { needsEmailConfirmation: true };
    }
    safeClearLocalUser();
    setUser(toAuthUser(data.user));
    return { needsEmailConfirmation: false };
  }, [service]);

  const signInWithGoogle = useCallback(async () => {
    if (!supabase || !authSupabaseConfigured) {
      throw new Error("Google sign-in requires Supabase configuration.");
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin }
    });
    if (error) throw error;
  }, []);

  const continueAsGuest = useCallback(() => {
    setUser(service.continueAsGuest());
  }, [service]);

  const signOut = useCallback(async () => {
    let remoteError: unknown = null;
    try {
      if (remoteUserId && supabase) {
        const { error } = await supabase.auth.signOut();
        if (error) remoteError = error;
      }
    } finally {
      try {
        service.signOut();
      } catch (localError) {
        console.error("Could not clear local auth profile during sign-out.", localError);
      }
      setUser(null);
    }
    if (remoteError) throw remoteError;
  }, [remoteUserId, service]);

  const syncProgress = useCallback(async (progress: Progress) => {
    if (!supabase || !authSupabaseConfigured || !remoteUserId) return;
    try {
      const { error: profileError } = await supabase.schema("public").from("profiles").upsert({
        id: remoteUserId,
        email: remoteUserEmail,
        full_name: remoteUserName ?? "GATEwise user",
        branch: progress.branch,
        updated_at: new Date().toISOString()
      }, { onConflict: "id" });
      if (profileError) throw profileError;

      if (progress.attempts.length === 0) return;
      const rows = progress.attempts.map((attempt) => toSessionRow(remoteUserId, attempt));
      const { error: sessionsError } = await supabase.schema("public").from("test_sessions").upsert(rows, {
        onConflict: "user_id,client_session_id"
      });
      if (sessionsError) throw sessionsError;
    } catch (error) {
      console.error("Could not sync GATEwise progress to Supabase.", error);
      throw error;
    }
  }, [remoteUserEmail, remoteUserId, remoteUserName]);

  const value = useMemo<AuthContextValue>(() => ({
    user,
    authLoading,
    isSupabaseConfigured: authSupabaseConfigured,
    continueAsGuest,
    signInWithEmail,
    signUpWithEmail,
    signInWithGoogle,
    signOut,
    syncProgress
  }), [authLoading, continueAsGuest, signInWithEmail, signInWithGoogle, signOut, signUpWithEmail, syncProgress, user]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("AuthProvider is missing.");
  return context;
}
