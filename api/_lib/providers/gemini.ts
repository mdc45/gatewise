export interface ProviderMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ProviderRequest {
  systemPrompt: string;
  messages: ProviderMessage[];
  jsonMode?: boolean;
}

export async function callGemini(request: ProviderRequest): Promise<{ text: string; model: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw Object.assign(new Error("GEMINI_API_KEY is not configured."), { status: 503 });

  const model = "gemini-2.5-flash";
  const contents = request.messages.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [{ text: message.content }]
  }));

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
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

  if (!response.ok) throw Object.assign(new Error("Gemini provider request failed."), { status: response.status });
  const payload = await response.json() as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .filter(Boolean)
    .join("\n")
    .trim() ?? "";
  return { text, model };
}
