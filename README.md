# MDC GATEwise

MDC GATEwise is a Vite + React + TypeScript GATE preparation application using Supabase authentication and database sync.

## AI Architecture (Strictly Isolated Providers)

Each server-side Vercel endpoint uses its own dedicated provider with **no automatic fallback** and **no cross-provider routing**. `AI_PROVIDER` does not override these assignments. Provider keys must never be placed in `VITE_` variables.

### 1. MDC VIMARŚA — Student Tutor (`POST /api/ai-chat`)

- **Provider:** Google Gemini only
- **Default model:** `gemini-3.5-flash-lite`
- **Env vars:** `GEMINI_API_KEY` (required), `GEMINI_MODEL` (optional override)

### 2. MDC Question Creator (`POST /api/ai/questions/generate`)

- **Provider:** Groq only
- **Default model:** `openai/gpt-oss-120b`
- **Env vars:** `GROQ_API_KEY` (required), `GROQ_MODEL` (optional override)
- **Access control:** Fail-closed admin check (`app_metadata.role === "admin"`, `ADMIN_USER_IDS`, or verified `ADMIN_EMAILS`). User-editable `user_metadata` is never trusted.

### Required Vercel Environment Variables

Use `.env.example` for the full list of variable names:

- `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (frontend publishable config)
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (server-only Supabase client in `api/_lib/supabaseAdmin.ts` for JWT verification and database operations)
- `GEMINI_API_KEY` and optional `GEMINI_MODEL` (VIMARŚA Tutor)
- `GROQ_API_KEY` and optional `GROQ_MODEL` (Question Creator)
- `ADMIN_USER_IDS` and/or `ADMIN_EMAILS` (optional admin allowlists for Question Creator)
- `ALLOWED_ORIGIN` (optional; omit for same-origin Vercel deployments)

For local development, keep real values only in `.env.local` (never tracked in git). The Vite dev server (`npm run dev`) does not execute Vercel API functions; use `vercel dev` for local API testing.

## Checks & Build

- `npm run typecheck:api` — strict NodeNext TypeScript check for `api/**/*.ts`
- `npm run build` — runs `tsc -b`, `tsc --noEmit -p tsconfig.api.json`, and `vite build`

## Supabase security

Apply `supabase/security.sql` to enable and restore owner-only Row Level Security policies for `profiles` and `test_sessions`. The frontend uses the Supabase publishable/anonymous key only. The server-side API endpoints use `SUPABASE_SERVICE_ROLE_KEY` strictly on the server (never exposed to client bundles).

## Vercel deployment

1. Import the repository into Vercel.
2. Use the Vite framework preset.
3. Add the environment variable names listed above in Vercel Project Settings.
4. Confirm `.env.local` is not tracked.
5. Deploy normally.
