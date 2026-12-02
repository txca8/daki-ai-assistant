// Zero-embedding multilingual knowledge retrieval primitives.
// BM25 ranks a bounded, scope-filtered MongoDB candidate set. Query expansion
// and graph fields add lexical recall without calling any inference service.

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "what", "how", "you", "your",
  "der", "die", "das", "und", "ist", "mit", "von", "ein", "eine", "wie", "was", "des", "dem", "den",
  "على", "من", "في", "عن", "الى", "إلى", "هذا", "هذه", "كيف", "ما", "هو", "هي", "هل", "الذي", "التي", "و", "أو"
]);

// Curated, deterministic terminology map. Keep expansions conservative: these
// are aliases/translations, not generated guesses. Extend as DAKI's curriculum grows.
const TERM_GROUPS = [
  ["اللغة الألمانية", "الألمانية", "deutsch", "german", "german language"],
  ["حالة الرفع", "الرفع", "nominativ", "nominative", "فاعل"],
  ["حالة النصب", "النصب", "akkusativ", "accusative", "مفعول به"],
  ["حالة الجر", "الجر", "dativ", "dative", "مجرور"],
  ["حالة الإضافة", "الإضافة", "genitiv", "genitive"],
  ["الأفعال", "فعل", "verb", "verben", "verbs"],
  ["الأسماء", "اسم", "nomen", "substantiv", "nouns"],
  ["الصفات", "صفة", "adjektiv", "adjektive", "adjectives"],
  ["الماضي", "زمن الماضي", "präteritum", "perfekt", "past tense"],
  ["المستقبل", "زمن المستقبل", "futur", "future tense"],
  ["الجمع", "صيغة الجمع", "plural", "mehrzahl"],
  ["المفرد", "صيغة المفرد", "singular", "einzahl"],
  ["التعلم", "تعلم", "lernen", "learning", "study"],
  ["امتحان", "اختبار", "prüfung", "prüfungsvorbereitung", "exam", "test"],
  ["مستوى مبتدئ", "مبتدئ", "a1", "anfänger", "beginner"],
  ["مستوى متوسط", "متوسط", "b1", "mittelstufe", "intermediate"]
];

function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي");
}

export function tokenizeKnowledgeText(value, maxTokens = 80) {
  return [...new Set(normalizeText(value).match(/[\p{L}\p{N}]+/gu) || [])]
    .filter(token => token.length > 1 && !STOP_WORDS.has(token))
    .slice(0, Math.max(1, Math.min(200, Number(maxTokens) || 80)));
}

export function expandKnowledgeQuery(queryText, maxTerms = 24) {
  const original = tokenizeKnowledgeText(queryText, 12);
  const terms = new Set(original);
  const normalizedQuery = normalizeText(queryText);
  for (const group of TERM_GROUPS) {
    const normalizedGroup = group.map(normalizeText);
    if (normalizedGroup.some(alias => alias && (normalizedQuery.includes(alias) || original.includes(alias)))) {
      for (const alias of normalizedGroup) {
        for (const token of tokenizeKnowledgeText(alias, 6)) terms.add(token);
      }
    }
  }
  return [...terms].slice(0, Math.max(1, Math.min(64, Number(maxTerms) || 24)));
}

export function buildKnowledgeTextFilter(scope, queryText) {
  if (!["bot", "business"].includes(scope)) throw new TypeError("Knowledge search requires an explicit system_scope");
  const tokens = expandKnowledgeQuery(queryText, 24);
  if (!tokens.length) return null;
  const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const fields = ["title", "content", "text", "domain", "category", "keywords", "entities", "related_terms", "relations", "graph"];
  return {
    system_scope: scope,
    active: { $ne: false },
    $or: tokens.flatMap(token => fields.map(field => ({ [field]: { $regex: escapeRegex(token), $options: "i" } })))
  };
}

function flattenGraphValue(value) {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(flattenGraphValue).join(" ");
  if (value && typeof value === "object") {
    return [value.name, value.label, value.type, value.source, value.target, value.relation, value.description, value.entities, value.nodes, value.edges, value.relations]
      .filter(Boolean).map(flattenGraphValue).join(" ");
  }
  return "";
}

function fieldTokens(document) {
  return {
    title: tokenizeKnowledgeText(document?.title, 120),
    body: tokenizeKnowledgeText(`${document?.content || document?.text || ""} ${document?.domain || ""} ${document?.category || ""}`, 2000),
    keywords: tokenizeKnowledgeText(flattenGraphValue(document?.keywords), 300),
    graph: tokenizeKnowledgeText(`${flattenGraphValue(document?.entities)} ${flattenGraphValue(document?.related_terms)} ${flattenGraphValue(document?.relations)} ${flattenGraphValue(document?.graph)}`, 500)
  };
}

// BM25 over the bounded candidate set returned by MongoDB. Graph fields receive
// a modest boost; title matches are strongest. No model calls or vector math.
export function rankKnowledgeDocumentsBM25(documents, queryText, limit = 8) {
  if (!Array.isArray(documents) || !documents.length) return [];
  const original = tokenizeKnowledgeText(queryText, 12);
  const expanded = expandKnowledgeQuery(queryText, 24);
  if (!expanded.length) return [];
  const originalSet = new Set(original);
  const prepared = documents.map(doc => ({ doc, fields: fieldTokens(doc) }));
  const averageLength = field => prepared.reduce((sum, item) => sum + item.fields[field].length, 0) / prepared.length || 1;
  const documentFrequency = new Map();
  for (const term of expanded) {
    documentFrequency.set(term, prepared.reduce((count, item) => {
      return count + (Object.values(item.fields).some(tokens => tokens.includes(term)) ? 1 : 0);
    }, 0));
  }
  const k1 = 1.2;
  const b = 0.75;
  const fieldWeights = { title: 3.2, body: 1, keywords: 2.0, graph: 1.7 };
  const scores = prepared.map(({ doc, fields }, index) => {
    let score = 0;
    for (const term of expanded) {
      const isOriginal = originalSet.has(term);
      const queryWeight = isOriginal ? 1 : 0.42;
      const df = documentFrequency.get(term) || 0;
      const idf = Math.log(1 + (prepared.length - df + 0.5) / (df + 0.5));
      for (const [field, weight] of Object.entries(fieldWeights)) {
        const tokens = fields[field];
        let tf = 0;
        for (const token of tokens) if (token === term) tf++;
        if (!tf) continue;
        const length = tokens.length || 1;
        const norm = tf + k1 * (1 - b + b * length / averageLength(field));
        score += queryWeight * weight * idf * (tf * (k1 + 1)) / norm;
      }
    }
    // Small explicit relation bonus when query terms intersect graph entities/relations.
    const graphTerms = new Set(fields.graph);
    const graphHits = expanded.reduce((count, term) => count + (graphTerms.has(term) ? 1 : 0), 0);
    score += graphHits * 0.18;
    return { doc, score, index };
  });
  return scores.sort((a, b) => b.score - a.score || a.index - b.index)
    .filter(item => item.score > 0)
    .slice(0, Math.max(1, Math.min(100, Number(limit) || 8)))
    .map(item => item.doc);
}
