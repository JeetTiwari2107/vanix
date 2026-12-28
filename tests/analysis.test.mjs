
import test from "node:test";
import assert from "node:assert/strict";
import { analysisCsv, anchorResult, analyzeBuiltIn } from "../src/analysis.js";

test("extracts and counts unique names without changing the scripts", () => {
  const note = "Names: Ravi Kumar, Meera and Aisha. Later, Lucia Nguyen presented the roadmap.\nहमने रवि और मानसी से मुलाकात की।\nNames: Meera, Aisha.";
  const { groups } = analyzeBuiltIn(note, "Extract names and count them");
  assert.equal(groups[0].count, 6);
  assert.deepEqual(groups[0].entries.map(item => item.label), ["Ravi Kumar", "Meera", "Aisha", "Lucia Nguyen", "रवि", "मानसी"]);
  assert(groups[0].entries.every(item => note.includes(item.quote)));
});

test("extracts places in a separate request and handles an explicitly labeled custom field", () => {
  const note = "Names: Anil and Reema.\nPlaces: Pune and New Delhi.\nPriority: Book the room before Friday.";
  const get = prompt => analyzeBuiltIn(note, prompt).groups.flatMap(group => group.entries.map(item => item.label));
  assert.deepEqual(get("Show the places"), ["Pune", "New Delhi"]);
  assert.deepEqual(get("Extract the priority"), ["Book the room before Friday"]);
  assert.deepEqual(get("List equipment prices"), []);
});

test("builds a topic map and an explicit sequence from original text", () => {
  const note = "Venue: Main hall.\nEquipment: Microphone.\nEquipment: Cable.\nFirst, book the hall. Then, check the speakers.";
  assert.equal(analyzeBuiltIn(note, "Map the main topics", "mindmap").groups[1].entries.length, 2);
  assert.deepEqual(analyzeBuiltIn(note, "Show the steps in order", "diagram").groups[0].entries.map(item => item.label),
    ["book the hall", "check the speakers"]);
});

test("charts measurements in separate units and accepts Hindi digits and negative decimals", () => {
  const note = "Temperature: -2.5 C\nAttendance: २५ people\nAttendance: 36 people\nDue: 2026-07-21\nतारीख: 15 जुलाई";
  const { groups } = analyzeBuiltIn(note, "Compare the values", "chart");
  assert.deepEqual(groups.map(group => [group.label, group.entries.map(item => item.value)]), [["C", [-2.5]], ["people", [25, 36]]]);
  assert.equal(analyzeBuiltIn("Attendance was discussed.", "", "chart").groups.length, 0);
});

test("extracts mixed-script names from spoken Hindi attendance and introductions", () => {
  const note = "आज की मीटिंग में मीरा शर्मा, Daniel Reed और कबीर मेहता आए थे।\nफिर हमने पुणे में आमिर खान से मुलाकात की।";
  const [group] = analyzeBuiltIn(note, "Extract names and count them").groups;
  assert.deepEqual(group.entries.map(item => item.label), ["मीरा शर्मा", "Daniel Reed", "कबीर मेहता", "आमिर खान"]);
  assert.equal(group.count, 4);
  assert(group.entries.every(item => note.includes(item.quote)));
});

test("counts clear adjacent name pairs when speech recognition omits a comma", () => {
  const notes = [
    "आज सुबह मैंने मीरा शर्मा कबीर मेहता और आमिर खान से मुलाकात की।",
    "आज की मीटिंग में मीरा शर्मा Daniel Reid और कबीर मेहता आए थे।"
  ];
  const extract = note => analyzeBuiltIn(note, "Extract names").groups[0].entries.map(item => item.label);
  assert.deepEqual(extract(notes[0]), ["मीरा शर्मा", "कबीर मेहता", "आमिर खान"]);
  assert.deepEqual(extract(notes[1]), ["मीरा शर्मा", "Daniel Reid", "कबीर मेहता"]);
});

test("extracts names from explicit Roman Hindi meeting phrases without changing their spelling", () => {
  const note = "Aaj humne Meera Sharma aur Daniel Reed se baat ki hai.\nNaam: Aisha and Meera Sharma.";
  const [group] = analyzeBuiltIn(note, "Extract names and count them").groups;
  assert.deepEqual(group.entries.map(item => item.label), ["Meera Sharma", "Daniel Reed", "Aisha"]);
  assert(group.entries.every(item => note.includes(item.quote)));
});

test("returns name and custom tables together and exports formula-safe spreadsheet text", () => {
  const note = "Names: Meera and Ravi.\nVenue: Main hall.\nTag: =1+1.";
  const result = analyzeBuiltIn(note, "Extract names, venue and tag");
  assert.deepEqual(result.groups.map(group => group.label), ["Names", "Venue", "Tag"]);
  const csv = analysisCsv(result);
  assert.ok(csv.startsWith('\uFEFF"Table","Value","Detail","Source quote","Number","Unit"\r\n'));
  assert.ok(csv.includes('"Names","Meera"') && csv.includes('"Venue","Main hall"'));
  assert.ok(csv.includes("\"'=1+1\""));
});

test("anchors evidence to exact current-note offsets and discards unsupported quotes", () => {
  const note = "  Names: मीरा शर्मा  and David.\n";
  const result = { groups: [{ label: "Names", entries: [{ label: "मीरा शर्मा", quote: "names: मीरा शर्मा and David." },
    { label: "Unknown", quote: "Invented name" }] }] };
  const [row] = anchorResult(result, note).groups[0].entries;
  assert.deepEqual(row.evidence, { start: 2, end: note.length - 1 });
  assert.equal(note.slice(row.evidence.start, row.evidence.end), row.quote);
});

test("organizes source lines and highlights explicitly marked passages", () => {
  const note = "Biology: Cell structure.\nBiology: Mitochondria.\nFormula: F = ma.\nपरिभाषा: बल।";
  const outline = anchorResult(analyzeBuiltIn(note, "", "outline"), note);
  assert.equal(outline.groups[0].label, "Biology");
  assert.equal(outline.groups[0].entries.length, 2);
  const highlights = anchorResult(analyzeBuiltIn(note, "", "highlights"), note);
  assert.equal(highlights.groups[0].entries.length, 2);
  assert(highlights.groups[0].entries.every(item => note.slice(item.evidence.start, item.evidence.end) === item.quote));
});
