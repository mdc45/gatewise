import {
  PROVIDER_TIMEOUT_MS,
  ProviderError,
  classifyUpstreamStatus,
  isTimeoutError,
  readUpstreamErrorCode,
  type ProviderRequest,
  type ProviderResult
} from "./types.js";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";

const BLOCKED_FINISH_REASONS = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY"
]);

export function resolveGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

interface GeminiPart {
  text?: unknown;
  thought?: unknown;
}

interface GeminiPayload {
  promptFeedback?: { blockReason?: unknown };
  candidates?: Array<{
    finishReason?: unknown;
    content?: { parts?: GeminiPart[] };
  }>;
}

export async function callGemini(request: ProviderRequest): Promise<ProviderResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new ProviderError({
      provider: "gemini",
      code: "PROVIDER_NOT_CONFIGURED",
      message: "Google Gemini is not configured on the server.",
      httpStatus: 503
    });
  }

  const model = resolveGeminiModel();
  const contents = request.messages.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [{ text: message.content }]
  }));

  let response: Response;
  try {
    response = await fetch(
      `${GEMINI_API_BASE_URL}/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: request.systemPrompt }] },
          contents,
          generationConfig: {
            temperature: 0.3,
            maxOutputTokens: 4000,
            ...(request.jsonMode ? { responseMimeType: "application/json" } : {})
          }
        })
      }
    );
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new ProviderError({
        provider: "gemini",
        code: "PROVIDER_TIMEOUT",
        message: "Google Gemini timed out while processing the request.",
        httpStatus: 504
      });
    }
    throw new ProviderError({
      provider: "gemini",
      code: "PROVIDER_NETWORK_ERROR",
      message: "Could not reach the Google Gemini API.",
      httpStatus: 502
    });
  }

  if (!response.ok) {
    const upstreamCode = await readUpstreamErrorCode(response);
    throw classifyUpstreamStatus("gemini", "Google Gemini", response.status, upstreamCode);
  }

  let payload: GeminiPayload;
  try {
    payload = await response.json() as GeminiPayload;
  } catch {
    throw new ProviderError({
      provider: "gemini",
      code: "PROVIDER_MALFORMED_RESPONSE",
      message: "Google Gemini returned an unreadable JSON response.",
      httpStatus: 502,
      upstreamStatus: response.status
    });
  }

  const blockReason = typeof payload.promptFeedback?.blockReason === "string"
    ? payload.promptFeedback.blockReason.trim()
    : "";
  if (blockReason && blockReason !== "BLOCK_REASON_UNSPECIFIED") {
    throw new ProviderError({
      provider: "gemini",
      code: "SAFETY_BLOCKED",
      message: "This request was blocked by Gemini safety filters. Please rephrase your question.",
      httpStatus: 422,
      upstreamStatus: response.status,
      upstreamCode: blockReason
    });
  }

  const candidate = payload.candidates?.[0];
  const finishReason = typeof candidate?.finishReason === "string"
    ? candidate.finishReason.trim()
    : "";

  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const text = parts
    .filter((part) => part.thought !== true && typeof part.text === "string")
    .map((part) => part.text as string)
    .filter(Boolean)
    .join("\n")
    .trim();

  if (!text) {
    if (BLOCKED_FINISH_REASONS.has(finishReason)) {
      throw new ProviderError({
        provider: "gemini",
        code: "SAFETY_BLOCKED",
        message: "The response was blocked by Gemini safety filters. Please rephrase your question.",
        httpStatus: 422,
        upstreamStatus: response.status,
        upstreamCode: finishReason
      });
    }
    throw new ProviderError({
      provider: "gemini",
      code: "PROVIDER_EMPTY_RESPONSE",
      message: finishReason === "MAX_TOKENS"
        ? "Google Gemini hit its output limit before returning an answer. Please try a shorter prompt."
        : "Google Gemini returned an empty response.",
      httpStatus: 502,
      upstreamStatus: response.status,
      upstreamCode: finishReason || null
    });
  }

  return { text, model };
}
