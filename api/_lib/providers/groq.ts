import type { ProviderRequest } from "./gemini.js";

export async function callGroq(request: ProviderRequest): Promise<{ text: string; model: string }> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) throw Object.assign(new Error("GROQ_API_KEY is not configured."), { status: 503 });

  const model = "llama-3.3-70b-versatile";
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      max_tokens: 4000,
      ...(request.jsonMode ? { response_format: { type: "json_object" } } : {}),
      messages: [
        { role: "system", content: request.systemPrompt },
        ...request.messages.map((message) => ({ role: message.role, content: message.content }))
      ]
    })
  });

  if (!response.ok) throw Object.assign(new Error("Groq provider request failed."), { status: response.status });
  const payload = await response.json() as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return { text: payload.choices?.[0]?.message?.content?.trim() ?? "", model };
}
