// Shared pure Telegram text-formatting helpers.
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"]/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"
  })[c]);
}
function stripDecorativeEmoji(value) {
  // Remove pictographic emoji from normal prose while preserving ordinary symbols and letters.
  return String(value ?? "").replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "");
}
function normalizeMathText(value) {
  let out = String(value ?? "");
  // Unwrap common inline/display math delimiters without deleting their contents.
  out = out.replace(/\\\[([\s\S]*?)\\\]/g, "$1")
    .replace(/\\\(([\s\S]*?)\\\)/g, "$1")
    .replace(/\$\$([\s\S]*?)\$\$/g, "$1")
    .replace(/\$([^$\n]+)\$/g, "$1");
  const commands = {
    "\\rightarrow": "→", "\\to": "→", "\\leftarrow": "←", "\\leftrightarrow": "↔",
    "\\Rightarrow": "⇒", "\\Leftarrow": "⇐", "\\Leftrightarrow": "⇔",
    "\\times": "×", "\\cdot": "·", "\\div": "÷", "\\pm": "±",
    "\\leq": "≤", "\\le": "≤", "\\geq": "≥", "\\ge": "≥",
    "\\neq": "≠", "\\approx": "≈", "\\equiv": "≡", "\\infty": "∞",
    "\\degree": "°", "\\alpha": "α", "\\beta": "β", "\\pi": "π",
    "\\%": "%", "\\_": "_", "\\#": "#", "\\&": "&"
  };
  for (const [command, symbol] of Object.entries(commands)) {
    out = out.replace(new RegExp(command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), symbol);
  }
  out = out.replace(/\\text\s*\{([^{}]*)\}/g, "$1")
    .replace(/\\mathrm\s*\{([^{}]*)\}/g, "$1")
    .replace(/\\mathbf\s*\{([^{}]*)\}/g, "$1")
    .replace(/\\(?:left|right)\b/g, "")
    .replace(/\\(?:,|;|!|quad|qquad)/g, " ")
    .replace(/[{}]/g, "")
    .replace(/\\/g, "");
  return out;
}
function markdownInlineToHtml(value) {
  const placeholders = [];
  // Protect inline code so math/emoji cleanup never alters literal code examples.
  let source = String(value ?? "").replace(/`([^`]+)`/g, (_, code) => {
    const key = `@@CODE${placeholders.length}@@`;
    placeholders.push(`<code>${escapeHtml(code)}</code>`);
    return key;
  });
  source = stripDecorativeEmoji(normalizeMathText(source));
  let out = escapeHtml(source);
  out = out.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/__(.+?)__/g, "<b>$1</b>")
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>");
  placeholders.forEach((html, i) => { out = out.replace(`@@CODE${i}@@`, html); });
  return out;
}
function formatTelegramHtml(value) {
  const lines = String(value || "").split(/\r?\n/);
  const output = [];
  let inCode = false;
  let codeLines = [];
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      if (inCode) {
        output.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) { codeLines.push(line); continue; }
    const heading = line.match(/^\s{0,3}#{1,6}\s+(.+)$/);
    const numbered = line.match(/^\s*(\d+)[.)]\s+(.+)$/);
    const bullet = line.match(/^\s*[-*+]\s+(.+)$/);
    if (heading) output.push(`<b>${markdownInlineToHtml(heading[1])}</b>`);
    else if (/^\s*(---+|___+|\*\*\*+|[━─═]{4,})\s*$/.test(line)) output.push("");
    else if (numbered) output.push(`<b>${numbered[1]}.</b> ${markdownInlineToHtml(numbered[2])}`);
    else if (bullet) output.push(`• ${markdownInlineToHtml(bullet[1])}`);
    else output.push(markdownInlineToHtml(line));
  }
  if (inCode) output.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  return output.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export { escapeHtml, stripDecorativeEmoji, normalizeMathText, markdownInlineToHtml, formatTelegramHtml };
