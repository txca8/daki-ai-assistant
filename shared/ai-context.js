// Builds system-specific prompt configuration without mixing the systems' prompts or settings.
export function buildConfiguredSystemPrompt({ basePrompt, config = {}, instructions = "", labels = {}, scope = "bot", extraInstructions = "" }) {
  const parts = [];
  for (const [key, label] of Object.entries(labels)) {
    const value = String(config[key] ?? "").trim();
    if (value) parts.push(`${label}: ${String(value).slice(0, key === "system_prompt" ? 8000 : 1200)}`);
  }
  if (instructions) parts.push(`تعليمات إدارية خاصة بنظام ${scope}:\n${instructions}`);
  if (extraInstructions) parts.push(extraInstructions);
  const extra = parts.join("\n");
  const heading = scope === "business" ? "Business account configuration" : "Bot-only configuration (never apply to Telegram Business)";
  return String(basePrompt || "") + (extra ? `\n\n${heading}:\n${extra}` : "");
}
