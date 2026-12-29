export interface ProviderMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ProviderRequest {
  systemPrompt: string;
  messages: ProviderMessage[];
  jsonMode?: boolean;
}

export interface ProviderResult {
  text: string;
  model: string;
}

export type ProviderErrorCode =
  | "PROVIDER_NOT_CONFIGURED"
  | "PROVIDER_AUTH_ERROR"
  | "QUOTA_EXHAUSTED"
  | "PROVIDER_TIMEOUT"
  | "SAFETY_BLOCKED"
  | "PROVIDER_EMPTY_RESPONSE"
  | "PROVIDER_INVALID_REQUEST"
  | "PROVIDER_UPSTREAM_ERROR"
  | "PROVIDER_MALFORMED_RESPONSE"
  | "PROVIDER_NETWORK_ERROR";

export const PROVIDER_TIMEOUT_MS = 25_000;

export class ProviderError extends Error {
  readonly provider: "gemini" | "groq";
  readonly code: ProviderErrorCode;
  readonly httpStatus: number;
  readonly upstreamStatus: number | null;
  readonly upstreamCode: string | null;

  constructor(options: {
    provider: "gemini" | "groq";
    code: ProviderErrorCode;
    message: string;
    httpStatus: number;
    upstreamStatus?: number | null;
    upstreamCode?: string | null;
  }) {
    super(options.message);
    this.name = "ProviderError";
    this.provider = options.provider;
    this.code = options.code;
    this.httpStatus = options.httpStatus;
    this.upstreamStatus = options.upstreamStatus ?? null;
    this.upstreamCode = options.upstreamCode ?? null;
  }
}

export function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

function sanitizeCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().slice(0, 64);
  return /^[a-zA-Z0-9._:-]+$/.test(cleaned) ? cleaned : null;
}

export async function readUpstreamErrorCode(response: Response): Promise<string | null> {
  try {
    const body = await response.json() as {
      error?: {
        code?: unknown;
        status?: unknown;
        type?: unknown;
        message?: unknown;
      };
    };

    const code = sanitizeCode(body?.error?.code)
      ?? sanitizeCode(body?.error?.status)
      ?? sanitizeCode(body?.error?.type);

    const message = typeof body?.error?.message === "string"
      ? body.error.message.replace(/\s+/g, " ").trim().slice(0, 300)
      : null;

    console.error("[provider-upstream-diagnostic]", JSON.stringify({
      upstreamStatus: response.status,
      upstreamCode: code,
      upstreamMessage: message
    }));

    return code;
  } catch {
    console.error("[provider-upstream-diagnostic]", JSON.stringify({
      upstreamStatus: response.status,
      upstreamCode: null,
      upstreamMessage: "Could not parse upstream error response."
    }));

    return null;
  }
}

export function classifyUpstreamStatus(
  provider: "gemini" | "groq",
  label: string,
  status: number,
  upstreamCode: string | null
): ProviderError {
  if (status === 401 || status === 403) {
    return new ProviderError({
      provider,
      code: "PROVIDER_AUTH_ERROR",
      message: `${label} authentication failed. Verify the server API key configuration.`,
      httpStatus: 502,
      upstreamStatus: status,
      upstreamCode
    });
  }
  if (status === 429) {
    return new ProviderError({
      provider,
      code: "QUOTA_EXHAUSTED",
      message: `${label} rate limit or quota is exhausted. Try again later.`,
      httpStatus: 429,
      upstreamStatus: status,
      upstreamCode
    });
  }
  if (status === 400 || status === 404 || status === 422) {
    return new ProviderError({
      provider,
      code: "PROVIDER_INVALID_REQUEST",
      message: `${label} rejected the request or configured model.`,
      httpStatus: 502,
      upstreamStatus: status,
      upstreamCode
    });
  }
  return new ProviderError({
    provider,
    code: "PROVIDER_UPSTREAM_ERROR",
    message: `${label} is temporarily unavailable. Please try again.`,
    httpStatus: 502,
    upstreamStatus: status,
    upstreamCode
  });
}
