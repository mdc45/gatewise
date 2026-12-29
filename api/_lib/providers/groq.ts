import {
  PROVIDER_TIMEOUT_MS,
  ProviderError,
  classifyUpstreamStatus,
  isTimeoutError,
  readUpstreamErrorCode,
  type ProviderRequest,
  type ProviderResult
} from "./types.js";

const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
const GROQ_CHAT_COMPLETIONS_URL = "https://api.groq.com/openai/v1/chat/completions";

export function resolveGroqModel(): string {
  return process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
}

export async function callGroq(request: ProviderRequest): Promise<ProviderResult> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new ProviderError({
      provider: "groq",
      code: "PROVIDER_NOT_CONFIGURED",
      message: "Groq is not configured on the server.",
      httpStatus: 503
    });
  }

  const model = resolveGroqModel();
  let response: Response;
  try {
    response = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      body: JSON.stringify({
        model,
        temperature: 0.3,
        max_completion_tokens: 8192,
        ...(request.jsonMode
          ? {
              response_format: { type: "json_object" },
              reasoning_format: "hidden"
            }
          : {}),
        messages: [
          { role: "system", content: request.systemPrompt },
          ...request.messages.map((message) => ({ role: message.role, content: message.content }))
        ]
      })
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new ProviderError({
        provider: "groq",
        code: "PROVIDER_TIMEOUT",
        message: "Groq timed out while processing the request.",
        httpStatus: 504
      });
    }
    throw new ProviderError({
      provider: "groq",
      code: "PROVIDER_NETWORK_ERROR",
      message: "Could not reach the Groq API.",
      httpStatus: 502
    });
  }

  if (!response.ok) {
    const upstreamCode = await readUpstreamErrorCode(response);
    throw classifyUpstreamStatus("groq", "Groq", response.status, upstreamCode);
  }

  let payload: { choices?: Array<{ message?: { content?: unknown }; finish_reason?: unknown }> };
  try {
    payload = await response.json() as {
      choices?: Array<{ message?: { content?: unknown }; finish_reason?: unknown }>;
    };
  } catch {
    throw new ProviderError({
      provider: "groq",
      code: "PROVIDER_MALFORMED_RESPONSE",
      message: "Groq returned an unreadable JSON response.",
      httpStatus: 502,
      upstreamStatus: response.status
    });
  }

  const content = payload.choices?.[0]?.message?.content;
  const text = typeof content === "string" ? content.trim() : "";
  if (!text) {
    const finishReason = typeof payload.choices?.[0]?.finish_reason === "string"
      ? payload.choices[0].finish_reason
      : null;
    throw new ProviderError({
      provider: "groq",
      code: "PROVIDER_EMPTY_RESPONSE",
      message: "Groq returned an empty response.",
      httpStatus: 502,
      upstreamStatus: response.status,
      upstreamCode: finishReason
    });
  }

  return { text, model };
}
