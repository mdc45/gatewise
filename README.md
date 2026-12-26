# MDC GATEwise

MDC GATEwise is a Vite + React + TypeScript GATE preparation application using Supabase authentication and database sync.

## AI Tutor setup

The AI tutor runs through the server-side Vercel endpoint `POST /api/ai-chat`. Provider keys must never be placed in `VITE_` variables.

Use `.env.example` for the environment variable names. In Vercel, configure:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `AI_PROVIDER`
- `GEMINI_API_KEY` and optional `GEMINI_MODEL` for Gemini
- `GROQ_API_KEY` and optional `GROQ_MODEL` for Groq

For local development, copy `.env.example` to `.env.local`, keep real values only in that file, and run `npm run dev`. The Vite dev server does not execute Vercel API functions; use `vercel dev` for full local API testing.

### Gemini

1. Create an API key in Google AI Studio.
2. Set `AI_PROVIDER=gemini` in Vercel.
3. Set `GEMINI_API_KEY` and optionally `GEMINI_MODEL`.
4. Redeploy.

### Groq

1. Create an API key in the Groq console.
2. Set `AI_PROVIDER=groq` in Vercel.
3. Set `GROQ_API_KEY` and optionally `GROQ_MODEL`.
4. Redeploy.

The provider is explicit. The backend does not automatically switch providers or paid models.

## Supabase security

Apply `supabase/security.sql` to enable and restore owner-only Row Level Security policies for `profiles` and `test_sessions`. The existing frontend uses the Supabase publishable/anonymous key only. No Supabase service-role key is used by this application or endpoint.

## Vercel deployment

1. Import the repository into Vercel.
2. Use the Vite framework preset.
3. Add the environment variable names listed above in the Vercel project settings.
4. Confirm the repository's existing `.env.local` file is not tracked.
5. Deploy normally.
