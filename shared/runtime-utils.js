// Shared low-level runtime helpers; system-specific logic remains in Bot and Business.

export function safeString(value, max = 4000) {
  return String(value ?? "").slice(0, max);
}

export function nowTs() { return Math.floor(Date.now() / 1000); }

export function isContinueRequest(value) {
  const s = String(value || "").trim().toLowerCase().replace(/[،,؛;.!؟?]+$/g, "").trim();
  if (!s) return false;
  return /^(?:(?:نعم|اي|إي|أيوه|ايوه|اه|أجل|أكيد|تمام|حسناً|حسنا|yes|yeah|yep|sure|okay|ok|ja|gerne|好的|是的)(?:\s+|$))?(?:اكمل|أكمل|كمّل|كمل|تابع|استمر|واصل|كمل من حيث توقفت|أكمل من حيث توقفت|تابع من فضلك|continue|go on|next|please continue|weiter|mach weiter|fortfahren|继续|继续吧)?$/i.test(s)
    || /^(نعم|اي|إي|أيوه|ايوه|اه|أجل|أكيد|تمام|حسناً|حسنا|yes|yeah|yep|sure|okay|ok|ja|gerne|好的|是的)$/i.test(s);
}

export function splitAnswerCoherently(value, maxLength = 2500) {
  const text = String(value || "").trim();
  if (!text) return [];
  const chunks = [];
  let rest = text;
  while (rest.length > maxLength) {
    let cut = -1;
    const window = rest.slice(0, maxLength + 1);
    // Prefer a paragraph boundary, then a sentence boundary, then a word boundary.
    const paragraph = window.lastIndexOf("\n\n");
    if (paragraph >= Math.floor(maxLength * 0.45)) cut = paragraph;
    if (cut < 0) {
      const sentenceMatches = [...window.matchAll(/[.!؟?。]\s+/g)];
      const lastSentence = sentenceMatches[sentenceMatches.length - 1];
      if (lastSentence && lastSentence.index >= Math.floor(maxLength * 0.45)) {
        cut = lastSentence.index + lastSentence[0].length;
      }
    }
    if (cut < 0) {
      const space = window.lastIndexOf(" ");
      if (space >= Math.floor(maxLength * 0.45)) cut = space;
    }
    if (cut < 1) cut = maxLength;
    const part = rest.slice(0, cut).trim();
    if (part) chunks.push(part);
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}
