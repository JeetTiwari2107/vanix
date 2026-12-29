const sheet = document.querySelector(".sheet");
const line = document.querySelector(".sample-lines");
const sticky = document.querySelector(".postit");
const help = document.querySelector("#sample-help");
const tools = document.querySelectorAll("[data-mode]");
for (const [element, name] of [[line, "Example note"], [sticky, "Example sticky"]]) {
  element.contentEditable = "plaintext-only";
  element.setAttribute("role", "textbox");
  element.setAttribute("aria-label", name);
  element.spellcheck = false;
}
const quiz = document.createElement("button");
quiz.className = "quiz";
quiz.hidden = true;
sheet.append(quiz);
let answer = "";
function ask() {
  answer = line.innerText.trim().split(/\s+/u)[0] || "Germination";
  const sentence = line.innerText.trim() || "Germination begins when a seed takes in water.";
  quiz.textContent = "Fill the gap\n\n____" + sentence.slice(answer.length) + "\n\nTap to reveal";
}
quiz.onclick = () => {
  if (quiz.textContent.startsWith("Answer")) ask();
  else quiz.textContent = "Answer\n\n" + answer + "\n\nTry again ↻";
};
tools.forEach(button => button.onclick = () => {
  const mode = button.dataset.mode;
  tools.forEach(b => b.setAttribute("aria-pressed", String(b === button)));
  quiz.hidden = mode !== "quiz";
  if (!quiz.hidden) {
    ask();
    quiz.focus();
    help.textContent = line.innerText.trim() ? "A practice question from your example note." : "Using the starter example because the note is blank.";
  } else {
    (mode === "pin" ? sticky : line).focus();
    help.textContent = "Edit the example. Changes here are temporary.";
  }
});

export function calculate(line) {
  if (line.length > 120) return null;
  const input = line.trim().replace(/=\s*$/, "").replaceAll("×","*").replaceAll("÷","/").replaceAll("−","-");
  if (!/\d/.test(input) || !/[\d)]\s*[+*/-]/.test(input) || /[^0-9()+*/.\s-]/.test(input)) return null;
  const tokens = input.match(/\d+(?:\.\d+)?|\.\d+|[^\s]/g);
  let pos = 0;
  function atom() {
    const token = tokens[pos++];
    if (token === "-") return -atom();
    if (token === "(") {
      const value = sum();
      return tokens[pos++] === ")" ? value : NaN;
    }
    return Number(token);
  }
  function product() {
    let value = atom();
    while (tokens[pos] === "*" || tokens[pos] === "/") {
      value = tokens[pos++] === "*" ? value * atom() : value / atom();
    }
    return value;
  }
  function sum() {
    let value = product();
    while (tokens[pos] === "+" || tokens[pos] === "-") {
      value = tokens[pos++] === "+" ? value + product() : value - product();
    }
    return value;
  }
  const result = sum();
  return pos === tokens.length && Number.isFinite(result) && Math.abs(result) <= Number.MAX_SAFE_INTEGER
    ? (Number.isSafeInteger(result) ? result : Number(result.toPrecision(14))) : null;
}

// A single unknown in ax + b = c. Decline other symbolic forms.
export function solveLinear(line) {
  if (line.length > 100) return null;
  const match = line.match(/^(-?(?:\d+(?:\.\d+)?)?)\s*\*?\s*x(?:\s*([+-])\s*(\d+(?:\.\d+)?))?\s*=\s*(-?\d+(?:\.\d+)?)$/i);
  if (!match || /^-?\s*\*/.test(line)) return null;
  const a = match[1] === "-" ? -1 : Number(match[1] || 1);
  const b = (match[2] === "-" ? -1 : 1) * Number(match[3] || 0);
  const x = (Number(match[4])-b)/a;
  return Number.isFinite(x) && Math.abs(x) <= Number.MAX_SAFE_INTEGER ? (Number.isSafeInteger(x) ? x : Number(x.toPrecision(14))) : null;
}

export function suggestion(text) {
  const lines = text.trimEnd().split(/\r?\n/);
  const last = lines.at(-1)?.trim() || "";
  const solution = solveLinear(last);
  if (solution !== null) return "x ≈ " + solution;
  const answer = calculate(last);
  if (answer !== null) return last.replace(/=\s*$/, "").trim() + " ≈ " + answer;
  const repeat = text.match(/\b([a-z]+)[ \t]+\1\b/i);
  if (repeat) return "Did you mean to repeat “" + repeat[1].slice(0,32) + "”?";
  for (const [rule, fix] of [[/\b(he|she|it) are\b/i,"is"],[/\b(we|you|they) is\b/i,"are"],
    [/\bi is\b/i,"am"],[/\b(he|she|it) have\b/i,"has"],[/\b(we|you|they) has\b/i,"have"]]) {
    const match = text.match(rule);
    if (match) return "Try “" + match[1] + " " + fix + "” instead of “" + match[0] + "”.";
  }
  if (/\bteh\b/i.test(text)) return "Did you mean “the” instead of “teh”?";
  return "";
}

export function inspectWriting(text) {
  const words = text.match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  if (!words.length) return "Give me a few words to work with first.";
  const counts = new Map();
  for (const word of words) {
    const key = word.toLowerCase();
    if (key.length >= 4) counts.set(key,(counts.get(key) || 0)+1);
  }
  const terms = [...counts].filter(([,n])=>n>1).sort((a,b)=>b[1]-a[1]).slice(0,3);
  return [words.length + (words.length === 1 ? " word" : " words") + " in this sample.",
    terms.length ? "Recurring words · " + terms.map(([w,n])=>w.slice(0,36)+" × "+n).join(", ") : "",
    suggestion(text) || "No match for my basic writing rules. Try a calculation like (8 + 4) × 3 on the last line."].filter(Boolean).join("\n");
}


{
// Two fixed sheets in memory, with no account or notebook database.
const get = id => document.getElementById(id);
const inputs = ["face","size","tint","pattern","ink","width","tool"];
const fresh = () => ({text:"",pins:[],strokes:[],redo:[],star:false,weight:false,slant:false,
  ...Object.fromEntries(inputs.map(id=>[id,get(id).value]))});
const pages = [fresh(),fresh()];
const writing = get("writing"), canvas = get("drawing"), ctx = canvas.getContext("2d");
const fonts = ["system-ui,sans-serif","Georgia,serif","'Segoe Print',cursive","'Lucida Calligraphy','Segoe Script',cursive","monospace","'Comic Sans MS',cursive","Palatino,serif"];
const colors = ["#fffdf5","#fff1f1","#edf7ff","#eff5e8","#f7f1ff","#252f32"];
const pressed = (id,b) => get(id).setAttribute("aria-pressed",String(b));
let generation=0;
let page = pages[0], stroke, recognition, timer, answer, awake=true;
[...get("face").options].forEach((opt,i)=>opt.style.fontFamily=fonts[i]);
function stylePage(){
 const family=fonts[get("face").selectedIndex];
 get("face").style.fontFamily=family;
 writing.style.fontFamily=family;
 writing.style.fontSize=page.size+"px";
 writing.style.fontWeight=page.weight?"700":"400";
 writing.style.fontStyle=page.slant?"italic":"normal";
 get("leaf").style.backgroundColor=colors[get("tint").selectedIndex];
 get("leaf").dataset.pattern=page.pattern;
 writing.style.color=page.tint==="Night"?"#fff":"#183f34";
 for(const id of ["weight","slant","star"])pressed(id,page[id]);
 get("star").textContent=page.star?"★":"☆";
 for(const [i,id] of ["one","two"].entries()){
   pressed(id,pages[i]===page);
   get(id).textContent=(pages[i].star?"★ ":"")+"Page "+(i+1);
 }
}
function renderPins(){
 get("scraps").replaceChildren();
 page.pins.forEach((pin,i)=>{
  const wrap=document.createElement("div"),field=document.createElement("textarea"),color=document.createElement("select");
  field.spellcheck=false;field.value=pin.text;field.maxLength=1200;field.placeholder="Remember…";field.setAttribute("aria-label","Sticky "+(i+1));
  field.oninput=()=>{pin.text=field.value;clearReply()};
  for(const name of ["Honey","Rose","Sky","Mint","Lilac"])color.add(new Option(name,name));
  color.setAttribute("aria-label","Sticky color");color.value=pin.color;
  color.onchange=()=>{pin.color=color.value;field.style.backgroundColor=colors[color.selectedIndex]===colors[0]?"#ffef99":colors[color.selectedIndex]};
  color.onchange();wrap.append(field,color);get("scraps").append(wrap);
 });
}
function redraw(target=ctx,data=page){
 target.clearRect(0,0,1200,800);
 for(const s of data.strokes){
  target.globalCompositeOperation=s.tool==="Eraser"?"destination-out":"source-over";
  target.globalAlpha=s.tool==="Marker"?.35:1;
  target.lineCap=target.lineJoin="round";target.lineWidth=s.width*(s.tool==="Pencil"?2:6);
  target.strokeStyle=s.ink;target.beginPath();
  const pts=s.points;
  target.moveTo(...pts[0]);
  for(let i=1;i<pts.length;i++){
   const [x,y]=pts[i-1], [u,v]=pts[i];
   target.quadraticCurveTo(x,y,(x+u)/2,(y+v)/2);
  }
  target.lineTo(pts.at(-1)[0]+.01,pts.at(-1)[1]);target.stroke();
 }
}
function plot(e){
 if(!stroke||e.pointerId!==stroke.id||stroke.points.length>=1500)return;
 const r=canvas.getBoundingClientRect();
 stroke.points.push([(e.clientX-r.left)*1200/r.width,(e.clientY-r.top)*800/r.height]);
 redraw();
}
canvas.onpointerdown=e=>{
 if(stroke||e.button!==0)return;
 if(page.strokes.length>=120){get("feedback").textContent="Sketch full. Undo a line to keep drawing.";return}
 canvas.setPointerCapture(e.pointerId);
 stroke={points:[],id:e.pointerId,tool:page.tool,width:page.width,ink:page.ink};
 page.strokes.push(stroke);page.redo=[];plot(e);
};
canvas.onpointermove=plot;
canvas.onlostpointercapture=canvas.onpointercancel=canvas.onpointerup=e=>{if(stroke?.id===e.pointerId)stroke=null};
get("undo").onclick=()=>{if(!stroke&&page.strokes.length)page.redo.push(page.strokes.pop());redraw()};
get("redo").onclick=()=>{if(!stroke&&page.redo.length)page.strokes.push(page.redo.pop());redraw()};
function drawing(active){
 get("brushes").hidden=!active;canvas.classList.toggle("active",active);
 pressed("pencil",active);writing.readOnly=active;
}
function clearReply(){
 clearTimeout(timer);get("whisper").hidden=true;get("reply").textContent="";
 get("reveal").hidden=true;answer="";
}
function show(i){
 if(recognition||stroke){get("feedback").textContent="Finish drawing or stop dictation before switching.";return}
 cancelVoice();
 page=pages[i];writing.value=page.text;
 for(const id of inputs)get(id).value=page[id];
 clearReply();drawing(false);get("coach").hidden=true;get("limit").hidden=true;
 get("feedback").textContent="";get("spoken").textContent="";
 stylePage();renderPins();redraw();
}
get("one").onclick=()=>show(0);get("two").onclick=()=>show(1);
get("more").onclick=()=>{get("limit").hidden=false;get("limit").querySelector("a").focus()};
for(const id of inputs)get(id).onchange=()=>{page[id]=get(id).value;stylePage()};
for(const id of ["weight","slant","star"])get(id).onclick=()=>{page[id]=!page[id];stylePage()};
get("pencil").onclick=()=>drawing(get("brushes").hidden);
get("pin").onclick=()=>{
 if(page.pins.length>=4){get("feedback").textContent="Four stickies per practice page.";return}
 page.pins.push({text:"",color:"Honey"});renderPins();get("scraps").lastChild.firstChild.focus();
};
writing.oninput=()=>{
 page.text=writing.value;clearReply();
 if(awake)timer=setTimeout(()=>{
  const hint=suggestion(page.text);
  get("whisper").textContent="Pip · "+hint+"   ×";get("whisper").hidden=!hint;
 },650);
};
get("whisper").onclick=clearReply;
get("wake").onclick=()=>{
 awake=!awake;get("wake").setAttribute("aria-checked",String(awake));get("wake").textContent=awake?"On":"Off";
 get("desk").classList.toggle("asleep",!awake);clearReply();
};
get("buddy").onclick=()=>{
 get("coach").hidden=!get("coach").hidden;clearReply();
 get("reply").textContent="I can spot repeated words, check simple English and solve a calculation on the last line.";
};
get("close").onclick=()=>{get("coach").hidden=true;get("buddy").focus();clearReply()};
const selected=()=>get("source").value==="Page"?page.text:page.pins.map(p=>p.text).join("\n");
get("source").onchange=clearReply;
get("insights").onclick=()=>{clearReply();get("reply").textContent=inspectWriting(selected())};
get("practice").onclick=()=>{
 clearReply();const line=selected().split("\n").find(s=>s.trim())?.trim();
 if(!line){get("reply").textContent="Write a sentence or a term and definition first.";return}
 const split=line.indexOf(":");
 answer=split>0&&line.slice(split+1).trim()?line.slice(split+1).trim():line.split(/\s+/)[0];
 get("reply").textContent=line.replace(answer,"____");get("reveal").hidden=false;
};
get("reveal").onclick=()=>{get("reply").textContent=answer;get("reveal").hidden=true};
show(0);
function cancelVoice(){
 generation++;
 const active=recognition;
 recognition=null;
 if(active) active.abort();
 get("listen").disabled=false;
 get("listen").textContent="Start local dictation";
 get("spoken").textContent="";
}
get("language").onchange=cancelVoice;
get("voice").onclick=()=>{
 if(recognition){recognition.stop();return}
 cancelVoice();
 get("speaking").hidden=!get("speaking").hidden;pressed("voice",!get("speaking").hidden);
};
get("listen").onclick=async()=>{
 if(recognition){recognition.stop();return}
 const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
 const status=get("spoken");
 const fallback="No ready local speech pack. Use your keyboard’s dictation if you trust its privacy settings.";
 if(!Speech?.available||!("processLocally" in Speech.prototype)){status.textContent=fallback;return}
 const lang=get("language").value, current=page, ticket=++generation;
 get("listen").disabled=true;
 try{
  const available=await Speech.available({langs:[lang],processLocally:true});
  if(ticket!==generation || document.hidden || page!==current || get("speaking").hidden)return;
  if(available!=="available"){status.textContent=fallback;return}
  const rec=new Speech();
  rec.lang=lang;rec.processLocally=true;rec.interimResults=true;rec.continuous=true;
  rec.onresult=e=>{
   if(recognition!==rec||page!==current)return;
   let partial="";
   for(let n=e.resultIndex;n<e.results.length;n++){
    const r=e.results[n];
    if(!r.isFinal){partial+=r[0].transcript;continue}
    const next=writing.value+" "+r[0].transcript;
    if(next.length>writing.maxLength){status.textContent="Page full. Dictation stopped.";rec.stop();return}
    writing.value=next.trimStart();writing.oninput();
   }
   status.textContent=partial||"Listening…";
  };
  rec.onerror=()=>{if(recognition===rec)status.textContent="Dictation interrupted. Check microphone access."};
  rec.onend=()=>{
   if(recognition!==rec)return;
   recognition=null;get("listen").textContent="Start local dictation";
   if(!status.textContent.includes("interrupted")&&!status.textContent.includes("full"))status.textContent="Stopped.";
  };
  rec.start();recognition=rec;status.textContent="Listening…";get("listen").textContent="Stop";
 }catch{if(ticket===generation)status.textContent=fallback}finally{if(ticket===generation)get("listen").disabled=false}
};
window.addEventListener("pagehide",cancelVoice);
document.addEventListener("visibilitychange",()=>{if(document.hidden)cancelVoice()});
function exportSheets(){
 const out=document.createElement("article");out.id="print-pages";
 pages.forEach((data,i)=>{
  const section=document.createElement("section");
  const title=document.createElement("h2");title.textContent="Vanix · Page "+(i+1)+(data.star?" ★":"");section.append(title);
  for(const text of [data.text,...data.pins.map(p=>"Sticky · "+p.text)]){
   const p=document.createElement("p");p.textContent=text;section.append(p);
  }
  if(data.strokes.length){
   const copy=document.createElement("canvas");copy.width=1200;copy.height=800;const brush=copy.getContext("2d");
   redraw(brush,data);
   brush.globalCompositeOperation="destination-over";
   brush.globalAlpha=1;
   brush.fillStyle=colors[[...get("tint").options].findIndex(opt=>opt.value===data.tint)];
   brush.fillRect(0,0,copy.width,copy.height);
   const img=new Image();img.src=copy.toDataURL();img.alt="Page sketch";section.append(img);
  }
  out.append(section);
 });
 return out;
}
get("download").onclick=()=>{
 const html='<!doctype html><html lang="en"><meta charset="utf-8"><title>My Vanix pages</title><style>body{max-width:48rem;margin:auto;padding:1rem;font:18px/1.6 system-ui}p{white-space:pre-wrap;overflow-wrap:anywhere}img{max-width:100%}section+section{break-before:page}</style>'+exportSheets().outerHTML+'</html>';
 const link=document.createElement("a");
 link.href=URL.createObjectURL(new Blob([html],{type:"text/html;charset=utf-8"}));link.download="Vanix-pages.html";link.click();
 setTimeout(()=>URL.revokeObjectURL(link.href),60000);
 get("feedback").textContent="Check Downloads for Vanix-pages.html. You can also print both pages to PDF.";
};
get("print").onclick=()=>{document.querySelector("#print-pages")?.remove();document.body.append(exportSheets());window.print()};
window.addEventListener("afterprint",()=>document.querySelector("#print-pages")?.remove());

// Keep controls in place and let the companion explore only the paper margin.
const rover=document.createElement("button");
rover.id="rover";rover.type="button";rover.setAttribute("aria-label","Ask Pip about this page");
rover.append(get("buddy").querySelector("img").cloneNode());get("leaf").append(rover);
rover.onclick=()=>{get("buddy").click();get("buddy").focus()};
const reduced=matchMedia("(prefers-reduced-motion: reduce)");
function travel(){
 rover.hidden=!awake||reduced.matches||!get("brushes").hidden||document.hidden;
 get("desk").classList.toggle("travel",!rover.hidden);
}
get("wake").addEventListener("click",travel);
get("pencil").addEventListener("click",travel);
for(const id of ["one","two"])get(id).addEventListener("click",travel);
reduced.addEventListener("change",travel);
document.addEventListener("visibilitychange",travel);travel();

}