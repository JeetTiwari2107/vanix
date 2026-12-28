
export const MAX_NOTE = 100_000;
export const MAX_MODEL_NOTE = 12_000;
const titles = { extract: "Extracted details", mindmap: "Mind map", chart: "Spoken values", diagram: "Process diagram", outline: "Study outline", highlights: "Key passages" };
const simplify = text => text.normalize("NFC").replace(/\s+/gu, " ").trim();
const identity = text => simplify(text).toLowerCase();
const splitNote = text => text.split(/\n+|[!?।。！？]+|(?<!\d)\.|\.(?!\d)/u)
  .map(part => part.trim()).filter(Boolean);
const entry = (label, quote, detail = "") => ({ label, detail, quote });

function numericTokens(text) {
  const ascii = text.replace(/[०-९০-৯٠-٩۰-۹]/gu, digit => {
    const start = /[०-९]/u.test(digit) ? 0x966 : /[০-৯]/u.test(digit) ? 0x9e6 :
      /[٠-٩]/u.test(digit) ? 0x660 : 0x6f0;
    return String(digit.codePointAt(0) - start);
  });
  return Array.from(ascii.matchAll(/(?<![\d.,])[-−+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?!\d)/gu),
    match => ({ text: match[0], index: match.index, value: Number(match[0].replaceAll(",", "").replace("−", "-")) }));
}

const categories = [
  { title: "Names", request: /\b(?:names?|people|participants?|attendees?|speakers?)\b|नाम|लोग/u,
    labeled: /^(?:names?|participants?|attendees?|naam|नाम|लोगों के नाम)\s*[:：=-]\s*(.+)$/iu,
    narrative: /(?:\b(?:(?:i|we) met(?: with)?|(?:the )?(?:participants|attendees) (?:are|were)|spoke (?:with|to))\s+)(.+)$/iu,
    hindi: /(?:^|\s)(?:मैं|हम|मैंने|हमने)\s+(.+?)\s+से\s+(?:मिला|मिली|मिले|मुलाकात)/u },
  { title: "Places", request: /\b(?:places?|locations?|cities|city|regions?)\b|स्थान|शहर|जगह/u,
    labeled: /^(?:places?|locations?|cities|city|स्थान|शहर|जगहें?)\s*[:：=-]\s*(.+)$/iu,
    narrative: /\b(?:visited|went to|travell?ed to)\s+(.+)$/iu,
    hindi: /^(?:मैं|हम|मैंने|हमने)\s+(.+?)\s+(?:(?:का|की)\s+)?(?:दौरा|गया|गई|गए)/u },
  { title: "Action items", request: /\b(?:actions?|tasks?|steps?|follow[\s-]?ups?|to[\s-]?dos?)\b|काम|कदम|कार्य/u,
    labeled: /^(?:action(?: item)?|task|follow[\s-]?up|next (?:step|action)|अगला काम|कार्य)\s*[:：=-]\s*(.+)$/iu,
    narrative: /^(?:we need to|i need to|we should|please|next we should|हमें)\s+(.+)$/iu },
  { title: "Dates", request: /\b(?:dates?|deadlines?|due|schedule)\b|तारीख|दिनांक/u,
    labeled: /^(?:dates?|deadlines?|due date|तारीख|दिनांक)\s*[:：=-]\s*(.+)$/iu },
];
const topicLine = /^([\p{L}\p{N}][\p{L}\p{M}\p{N}\s/&'’-]{0,59})\s*[:：]\s*(.+)$/u;
const sequence = /^(?:first|then|next|finally|after that|lastly|पहले|फिर|इसके बाद|अंत में)[,:\s]+(.+)/iu;
const listSplit = /[,،，;]|[\s]+(?:and|aur|और|तथा|एवं)[\s]+/iu;

const commonHindiSurnames = new Set([
  "शर्मा", "मेहता", "खान", "सिंह", "कुमार", "वर्मा", "गुप्ता", "पटेल", "यादव", "जोशी", "मिश्रा", "पांडे", "राय", "दास",
]);

function splitNameItems(text) {
  return text.split(listSplit).flatMap(value => {
    const words = value.trim().split(/\s+/u);
    if (words.length !== 4) return [value];
    const first = words.slice(0, 2).join(" ");
    const second = words.slice(2).join(" ");
    const scripts = [first, second].map(name => name.match(/^[\p{Script=Latin}\s]+$/u) ? "latin" :
      name.match(/^[\p{Script=Devanagari}\s]+$/u) ? "devanagari" : "");
    if ((scripts.every(Boolean) && scripts[0] !== scripts[1]) ||
        (commonHindiSurnames.has(words[1]) && commonHindiSurnames.has(words[3]))) return [first, second];
    return [value];
  });
}

function categoryEntries(lines, category) {
  const seen = new Set();
  const list = category.title === "Names" || category.title === "Places";
  return lines.flatMap(quote => {
    let matched = (category.labeled.exec(quote) || category.narrative?.exec(quote) || category.hindi?.exec(quote))?.[1];
    if (category.title === "Names") {
      if (!matched) {
        matched = quote.match(/(?:^|\s)(?:नाम|प्रतिभागी|participants|names)\s+(?:(?:थे|हैं|were|are)\s+)?(.+?)(?:\s+(?:हैं|थे|थीं))?$/iu)?.[1]
          || quote.match(/(?:^|\s)(?:मीटिंग|बैठक|कॉल|कार्यशाला)\s+में\s+(.+?)\s+(?:आए|आईं|आयीं|आया|आई|शामिल हुए|उपस्थित थे|थे)(?=\s|$)/u)?.[1];
      }
      // Keep a place or time before the names out of the extracted list.
      if (matched && !category.labeled.test(quote)) matched = matched.split(/\s+(?:में|आज सुबह|कल सुबह)\s+/u).at(-1);
    }
    if (!matched && category.title === "Names") {
      // Recognize clear Roman Hindi meeting/introduction cues without transliterating names.
      matched = quote.match(/\b(?:maine|humne|hamne)\s+(.+?)\s+se\s+(?:baat|mulaqat|mulakat)\s+(?:ki|kari|hui)\b/iu)?.[1]
        || quote.match(/(?:^|\s)(?:naam|participants)\s+(?:hai|hain|the|tha)\s+(.+?)(?:\s+(?:hai|hain|the))?$/iu)?.[1];
    }
    if (!matched && category.title === "Names") {
      matched = quote.match(/^(?:(?:[Ll]ater|[Tt]oday|[Tt]hen|[Aa]fterwards),?\s+)?([A-Z][\p{L}'’-]+(?:\s+[A-Z][\p{L}'’-]+){0,3})\s+(?:presented|joined|attended|spoke|said|asked|replied|explained|introduced)\b/u)?.[1];
    }
    if (!matched && category.title === "Dates") {
      matched = quote.match(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})\b/u)?.[0];
    }
    if (!matched) return [];
    if (list) {
      matched = matched.split(/\s+(?:today|yesterday|because|then|to discuss|के साथ|कल|फिर)(?=\s|$)/iu)[0];
      if (category.title === "Names" && !category.labeled.test(quote)) {
        matched = matched.split(/\s+(?:at|in|from|about|on)\s+/iu)[0];
      }
    }
    const items = category.title === "Names" ? splitNameItems(matched) : list ? matched.split(listSplit) : [matched];
    return items.map(value => value.trim())
      .filter(label => label && label.length <= (list ? 80 : 360) &&
        !/^(?:unknown|none|n\/a|no one|कोई नहीं)$/iu.test(label) &&
        !seen.has(identity(label)) && seen.add(identity(label)))
      .map(label => entry(label, quote));
  });
}

function numericGroups(lines, prompt) {
  const groups = new Map();
  for (const quote of focusLines(lines, prompt, /\b(?:values?|numbers?|quantit(?:y|ies)|units?|chart|graph|compare|plot|count|all|the|by)\b/giu)) {
    if (categories[3].labeled.test(quote) || /\b\d{4}-\d{2}-\d{2}\b/u.test(quote)) continue;
    const tokens = numericTokens(quote);
    if (tokens.length !== 1) continue;
    const [{ index, text, value }] = tokens;
    const before = quote.slice(0, index).trim().replace(/[\s:=–—]+$/u, "");
    const after = quote.slice(index + text.length).trim();
    const unit = after.match(/^(?:%|[\p{L}\p{M}][\p{L}\p{M}\s]{0,24})$/u)?.[0] ||
      before.match(/[$₹€£]$/u)?.[0] || "";
    if (!before || !Number.isFinite(value) || (after && !unit)) continue;
    const groupKey = identity(unit);
    if (!groups.has(groupKey)) groups.set(groupKey, { label: unit || "Unit unspecified", entries: [] });
    groups.get(groupKey).entries.push({ ...entry(before, quote), value, unit });
  }
  return [...groups.values()];
}

function focusLines(lines, prompt, generic) {
  const cleaned = prompt.replace(generic, " ").trim();
  const terms = cleaned.toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu);
  if (!terms) return lines;
  const matched = lines.filter(line => terms.some(term => identity(line).includes(term)));
  return matched;
}

function groupTopics(lines) {
  const groups = new Map();
  for (const quote of lines) {
    const match = topicLine.exec(quote);
    const [group, label] = match ? match.slice(1) : ["Discussion", quote];
    const key = identity(group);
    if (!groups.has(key)) groups.set(key, { label: group, entries: [] });
    groups.get(key).entries.push(entry(label, quote));
  }
  return [...groups.values()];
}

export function analyzeBuiltIn(note, prompt = "", mode = "extract") {
  const lines = splitNote(note);
  let groups = [];
  let guidance = "";
  if (mode === "chart") groups = numericGroups(lines, prompt);
  else if (mode === "diagram") {
    const steps = focusLines(lines, prompt, /\b(?:show|steps?|diagram|process|flow|in|the|a|make|mentioned|note|notes|order|as)\b/giu)
      .map(quote => {
        const label = (sequence.exec(quote) || categories[2].labeled.exec(quote))?.[1];
        return label ? entry(label, quote) : null;
      }).filter(Boolean);
    if (steps.length) groups = [{ label: "In transcript order", entries: steps }];
    guidance = "Built-in diagrams use explicit sequence and action phrases.";
  } else if (mode === "mindmap") {
    groups = groupTopics(focusLines(lines, prompt, /\b(?:map|mind|make|show|the|a|of|topics?|main|key|themes?|transcript|notes?)\b/giu));
    guidance = "Built-in maps group explicit topic labels and keep the original wording.";
  } else if (mode === "outline") {
    groups = groupTopics(lines);
    guidance = "Review the headings and original lines before reusing this outline.";
  } else if (mode === "highlights") {
    const matches = lines.filter(quote =>
      /^(?:key point|definition|formula|important|remember|note|परिभाषा|सूत्र|महत्वपूर्ण|याद रखें)[\s:：–—-]/iu.test(quote));
    if (matches.length) groups = [{ label: "Explicit key passages", entries: matches.map(quote => entry(quote, quote)) }];
    guidance = "Highlighted passages use explicit labels such as Definition or Key point.";
  } else {
    const selected = categories.filter(category => !prompt.trim() || category.request.test(prompt.toLowerCase()));
    groups = selected.map(category => ({ label: category.title, entries: categoryEntries(lines, category) }));
    if (!prompt.trim() || /\b(?:measurements?|quantit(?:y|ies)|numbers?|numeric values?)\b|माप|मात्रा/iu.test(prompt)) {
      groups.push(...numericGroups(lines, "").map(group => ({ ...group, label: "Measurements · " + group.label })));
    }
    const fieldGroups = groupTopics(lines.filter(line => topicLine.test(line)));
    const focus = identity(prompt);
    for (const group of fieldGroups) {
      const label = identity(group.label);
      if (!focus || !focus.includes(label)) continue;
      if (selected.some(category => category.request.test(label))) continue;
      groups.push(group);
    }
    guidance = "Built-in extraction uses English and Hindi cues and explicit field labels.";
  }
  const truncated = groups.length > 30 || groups.some(group => group.entries.length > 100);
  const visible = groups.filter(group => group.entries.length).map(group => ({
    ...group, count: mode === "extract" ? group.entries.length : undefined, entries: group.entries.slice(0, 100),
  }));
  return { mode, title: titles[mode], groups: visible.slice(0, 30),
    note: [guidance, truncated ? "Large result trimmed to the display limit." : ""].filter(Boolean).join(" ") };
}

export function anchorResult(result, note) {
  const ranges = new Map();
  function evidenceFor(quote) {
    if (!quote?.trim()) return null;
    if (ranges.has(quote)) return ranges.get(quote);
    let start = note.indexOf(quote);
    let matched = quote;
    if (start === -1) {
      const escaped = quote.trim().split(/\s+/u).map(part => part.replace(/[.*+?^$(){}|[\]\\]/gu, "\\$&"));
      const match = new RegExp(escaped.join("\\s+"), "iu").exec(note);
      start = match?.index ?? -1;
      matched = match?.[0] ?? "";
    }
    const evidence = start < 0 ? null : { start, end: start + matched.length };
    ranges.set(quote, evidence);
    return evidence;
  }
  const groups = result.groups.flatMap(group => {
    const entries = group.entries.flatMap(item => {
      const evidence = evidenceFor(item.quote);
      return evidence ? [{ ...item, evidence, quote: note.slice(evidence.start, evidence.end) }] : [];
    });
    return entries.length ? [{ ...group, entries }] : [];
  });
  return { ...result, groups };
}

function csvCell(value) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  const text = String(value ?? "");
  // Avoid spreadsheet formulas in speech-derived text, including prefixed whitespace.
  const safe = /^[\u0000-\u0020\u00A0\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function analysisCsv(result) {
  const rows = [["Table", "Value", "Detail", "Source quote", "Number", "Unit"]];
  for (const group of result.groups) {
    for (const item of group.entries) rows.push([group.label, item.label, item.detail, item.quote, Number.isFinite(item.value) ? item.value : "", item.unit]);
  }
  return "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
