export interface Provider {
  id: string;
  name: string;
  model: string;
  keyEnv: string;
  capabilities: ("chat" | "embeddings" | "vision")[];
  costPer1kIn: number;
  costPer1kOut: number;
  note: string;
}

export const PROVIDERS: Provider[] = [
  { id: "free-retrieval", name: "استرجاع محلي (بدون مفتاح)", model: "lexical-rag", keyEnv: "", capabilities: ["chat", "embeddings"], costPer1kIn: 0, costPer1kOut: 0, note: "بيشتغل من غير أي مفتاح أو بطاقة: بيسترجع من محتوى المدرس ويجاوب من النص المسترجع." },
  { id: "groq-free", name: "Groq (طبقة مجانية)", model: "llama-3.1-8b-instant", keyEnv: "GROQ_API_KEY", capabilities: ["chat"], costPer1kIn: 0, costPer1kOut: 0, note: "طبقة مجانية بحدود معدل. محتاج مفتاح مجاني." },
  { id: "gemini-free", name: "Google AI Studio (طبقة مجانية)", model: "gemini-2.0-flash", keyEnv: "GEMINI_API_KEY", capabilities: ["chat", "embeddings", "vision"], costPer1kIn: 0, costPer1kOut: 0, note: "مجاني بحدود. مناسب للتجربة وتصحيح الصور." },
  { id: "openai-paid", name: "OpenAI", model: "gpt-4o-mini", keyEnv: "OPENAI_API_KEY", capabilities: ["chat", "embeddings", "vision"], costPer1kIn: 0.15, costPer1kOut: 0.6, note: "مدفوع — يحتاج رصيد وبطاقة." },
];

export const activeProvider = (tenantProvider?: string) =>
  PROVIDERS.find((p) => p.id === (tenantProvider || process.env.AI_PROVIDER || "free-retrieval")) ?? PROVIDERS[0];

export const providerReady = (p: Provider) => p.id === "free-retrieval" || !!process.env[p.keyEnv];
