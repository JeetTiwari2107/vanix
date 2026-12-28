
function element(tag, content, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function source(item, onSource) {
  const details = element("details", undefined, "evidence");
  const quote = element("blockquote", item.quote);
  quote.dir = "auto";
  const locate = element("button", "Find in transcript");
  locate.type = "button";
  locate.addEventListener("click", () => onSource(item.quote, item.evidence));
  details.append(element("summary", "Source quote"), quote, locate);
  return details;
}

function appendItem(node, item, onSource) {
  const label = element("strong", item.label);
  label.dir = "auto";
  node.append(label);
  if (item.detail) {
    const detail = element("p", item.detail, "result-detail");
    detail.dir = "auto";
    node.append(detail);
  }
  node.append(source(item, onSource));
}

function itemsList(items, onSource) {
  const list = element("ul");
  for (const item of items) {
    const row = element("li");
    appendItem(row, item, onSource);
    list.append(row);
  }
  return list;
}

function chart(result, onSource) {
  const sections = [];
  const byUnit = new Map();
  for (const item of result.groups.flatMap(group => group.entries)) {
    if (!Number.isFinite(item.value)) continue;
    const unit = item.unit || "Unit unspecified";
    const key = unit.toLowerCase();
    if (!byUnit.has(key)) byUnit.set(key, { unit, items: [] });
    byUnit.get(key).items.push(item);
  }
  const ns = "http://www.w3.org/2000/svg";
  for (const { unit, items } of byUnit.values()) {
    const series = element("section", undefined, "chart-series");
    series.append(element("h4", unit));
    const low = Math.min(0, ...items.map(item => item.value));
    const high = Math.max(0, ...items.map(item => item.value));
    const ratio = number => {
      const scale = Math.max(Math.abs(high), Math.abs(low), 1);
      const span = high / scale - low / scale;
      return span ? 100 * (number / scale - low / scale) / span : 0;
    };
    for (const item of items) {
      const row = element("div", undefined, "chart-row");
      const label = element("strong", item.label);
      label.dir = "auto";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("viewBox", "0 0 100 11");
      svg.setAttribute("preserveAspectRatio", "none");
      svg.setAttribute("aria-hidden", "true");
      const bar = document.createElementNS(ns, "rect");
      bar.setAttribute("x", String(Math.min(ratio(item.value), ratio(0))));
      bar.setAttribute("width", String(Math.abs(ratio(item.value) - ratio(0))));
      bar.setAttribute("height", "11");
      bar.setAttribute("fill", item.value < 0 ? "#ad373e" : "#176b57");
      svg.append(bar);
      row.append(label, element("span", String(item.value)), svg, source(item, onSource));
      series.append(row);
    }
    sections.push(series);
  }
  return sections;
}

function dataTable(group, onSource, onExport) {
  const table = element("table", undefined, "data-table");
  const caption = element("caption", group.label + " · " + (group.count ?? group.entries.length));
  caption.dir = "auto";
  const exportButton = element("button", "CSV", "table-export");
  exportButton.type = "button";
  exportButton.setAttribute("aria-label", "Download " + group.label + " as CSV");
  exportButton.addEventListener("click", () => onExport(group));
  caption.append(" ", exportButton);
  const numeric = group.entries.every(item => Number.isFinite(item.value));
  const header = table.createTHead().insertRow();
  for (const title of numeric ? ["Field", "Number", "Unit", "Evidence"] : ["Value", "Evidence"]) {
    const column = element("th", title);
    column.scope = "col";
    header.append(column);
  }
  const body = table.createTBody();
  for (const item of group.entries) {
    const row = body.insertRow();
    const value = row.insertCell();
    value.dir = "auto";
    value.append(element("strong", item.label));
    if (item.detail && item.detail !== item.quote) value.append(element("p", item.detail, "result-detail"));
    if (numeric) {
      row.insertCell().textContent = String(item.value);
      row.insertCell().textContent = item.unit || "Unspecified";
    }
    row.insertCell().append(source(item, onSource));
  }
  table.prepend(caption);
  return table;
}

export function renderResult(target, result, onSource, onExport) {
  target.replaceChildren();
  if (!result.groups.length) return;
  const title = element("h3", result.title, result.mode === "mindmap" ? "map-root" : "");
  title.dir = "auto";
  target.append(title);
  if (result.mode === "extract") {
    target.append(...result.groups.map(group => dataTable(group, onSource, onExport)));
    return;
  }
  if (result.mode === "chart") {
    target.append(...chart(result, onSource));
    return;
  }
  if (result.mode === "diagram") {
    for (const group of result.groups) {
      const list = element("ol", undefined, "process-list");
      const heading = element("h4", group.label);
      heading.dir = "auto";
      target.append(heading, list);
      for (const item of group.entries) {
        const step = element("li", undefined, "result-step");
        appendItem(step, item, onSource);
        list.append(step);
      }
    }
    return;
  }
  const container = element("ul", undefined, "map-tree");
  for (const group of result.groups) {
    const branch = element("li", undefined, "map-branch");
    const heading = element("h4", group.label);
    heading.dir = "auto";
    branch.append(heading, itemsList(group.entries, onSource));
    container.append(branch);
  }
  target.append(container);
}
