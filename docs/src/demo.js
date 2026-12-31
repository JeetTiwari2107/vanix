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
tools.forEach(button => button.onclick = () => {
  const mode = button.dataset.mode;
  tools.forEach(b => b.setAttribute("aria-pressed", String(b === button)));
  (mode === "pin" ? sticky : line).focus();
  help.textContent = "Edit the example. Changes here are temporary.";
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

// A single folded leaf. No duplicate editor, screenshot or copy of the page.
function turnSheet(sheet,back) {
  sheet.querySelector(".turn-leaf")?.remove();
  if(matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const leaf=document.createElement("div");
  leaf.className="turn-leaf";
  leaf.setAttribute("aria-hidden","true");
  if(back) leaf.classList.add("back");
  sheet.append(leaf);
  leaf.addEventListener("animationend",event=>{if(event.target===leaf)leaf.remove()});
  setTimeout(()=>leaf.remove(),650);
}

function swatches(select, colors) {
  const group = document.createElement("div");
  group.className = "paper-dots";
  group.setAttribute("role","group");
  group.setAttribute("aria-label",select.getAttribute("aria-label"));
  select.hidden = true;
  (select.closest("label") || select).after(group);
  const caption=document.createElement("span");
  caption.className="tint-name";
  group.after(caption);
  function sync() {
    caption.textContent=select.selectedOptions[0].text;
    [...group.children].forEach((button,i) => button.setAttribute("aria-pressed",String(select.selectedIndex === i)));
  }
  [...select.options].forEach((option,i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.title = option.text;
    button.setAttribute("aria-label",option.text);
    button.style.setProperty("--tint",colors[i]);
    button.onclick = () => {
      select.selectedIndex = i;
      select.dispatchEvent(new Event("change",{bubbles:true}));
    };
    button.onpointerenter=button.onfocus=()=>caption.textContent=option.text;
    button.onpointerleave=button.onblur=()=>caption.textContent=select.selectedOptions[0].text;
    group.append(button);
  });
  select.addEventListener("change",sync);
  sync();
  return sync;
}

// Short local cards. Source notes in STUDIO.md. Never send the page to a search provider.
export function relatedFacts(text) {
  return [
    [/\b(sun|solar|light|space)\b|सूर्य|सूरज/i,"Sunlight takes about eight minutes to reach Earth."],
    [/\b(venus|space|planet[s]?)\b|शुक्र|ग्रह/i,"Venus takes longer to spin once than to orbit the Sun."],
    [/\b(mars|space|moon[s]?)\b|मंगल|चाँद/i,"Mars has two tiny moons, Phobos and Deimos."],
    [/\b(saturn|space|titan|rain)\b|शनि|बारिश/i,"On Titan, methane falls as rain."],
    [/\b(music|film|cinema|oscar[s]?)\b|संगीत|सिनेमा/i,"Naatu Naatu won the original song Oscar in 2023."],
    [/\b(math|triangle|geometry)\b|गणित|त्रिभुज/i,"In flat geometry, the three angles of a triangle add up to 180°."],
    [/\b(numbers?|math|square[s]?)\b|गणित|संख्या/i,"Add the first n odd numbers and you get n². Try 1 + 3 + 5."]
  ].filter(([pattern])=>pattern.test(text.slice(-2000))).map(([,fact])=>fact);
}

function roamingPip(pet,toggle,home,tip,editor,read,pen,paper,dialog,thoughtFor) {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const pick = items => items[Math.floor(Math.random()*items.length)];
  const awake = () => toggle.getAttribute("aria-checked")==="true";
  const blocked = () => !awake() || document.hidden || (dialog.tagName==="DIALOG"?dialog.open:!dialog.hidden) || paper.hasAttribute("data-drawing");
  let timer, flight, hint, expire, lastFact="", nextFact=0, lastPlace="", nextPraise=0;
  let sticky, celebrate=false;
  const replay=document.getElementById("replay");
  let lastThought;
  function forget(){
    dismiss();
    replay.hidden=true;
    lastThought=null;
  }
  const visor=pet.querySelector(".visor"), mouth=document.createElement("span");
  visor.replaceChildren(mouth,pet.querySelector(".sprout"));
  for(const side of ["left","right"]){
    const arm=document.createElement("span");
    arm.className="arm "+side;
    pet.append(arm);
  }
  pet.title="Talk to Vega · drag or use arrow keys to move · shake for a surprise";
  let hold, suppressClick=false, gazeFrame, recover, dancing;
  const clamp=(v,low,high)=>Math.max(low,Math.min(high,v));
  const place=(x,y)=>"translate3d("+clamp(x,1,innerWidth-47)+"px,"+clamp(y,1,innerHeight-47)+"px,0)";
  function gaze(e){
    if(pet.hidden||hold||e.pointerType==="touch"||pet.classList.contains("dizzy")||gazeFrame)return;
    gazeFrame=requestAnimationFrame(()=>{
      gazeFrame=0;
      if(pet.hidden||hold)return;
      const r=pet.getBoundingClientRect(), dx=e.clientX-r.x-23, dy=e.clientY-r.y-23;
      const distance=Math.hypot(dx,dy);
      pet.style.setProperty("--look-x",Math.round(3*dx/(distance+30))+"px");
      pet.style.setProperty("--look-y",Math.round(2*dy/(distance+30))+"px");
      pet.style.setProperty("--turn",Math.round(15*dx/(distance+40))+"deg");
      pet.classList.toggle("curious",distance<58);
    });
  }
  function pickUp(){
    const r=pet.getBoundingClientRect();
    clearTimeout(timer);
    flight?.cancel();
    flight=undefined;
    pet.classList.remove("running","dance","dizzy","curious");
    pet.style.transform=place(r.x,r.y);
    pet.dataset.place="held";
    return r;
  }
  pet.onpointerdown=e=>{
    if(blocked()||hold||motion.matches||e.button!==0||!e.isPrimary)return;
    suppressClick=false;
    const r=pickUp();
    pet.setPointerCapture(e.pointerId);
    hold={id:e.pointerId,x:e.clientX,y:e.clientY,ox:r.x-e.clientX,oy:r.y-e.clientY,
      t:e.timeStamp,vx:0,vy:0,turns:0,last:0};
    pet.classList.add("held");
  };
  pet.onpointermove=e=>{
    if(!hold||hold.id!==e.pointerId)return;
    const dx=e.clientX-hold.x,dy=e.clientY-hold.y;
    if(!suppressClick&&Math.hypot(dx,dy)<5)return;
    suppressClick=true;
    const dt=Math.max(8,e.timeStamp-hold.t);
    const vx=clamp(dx/dt,-2,2),vy=clamp(dy/dt,-2,2);
    if(Math.hypot(vx,vy)>.32){
      if(e.timeStamp-hold.last>480)hold.turns=0;
      if(vx*hold.vx+vy*hold.vy<-.1&&++hold.turns>=2)pet.classList.add("dizzy");
      Object.assign(hold,{vx,vy,last:e.timeStamp});
    }
    Object.assign(hold,{x:e.clientX,y:e.clientY,t:e.timeStamp});
    pet.style.transform=place(e.clientX+hold.ox,e.clientY+hold.oy);
    pet.style.setProperty("--swing",Math.round(-vx*14)+"deg");
  };
  function drop(e){
    if(!hold||hold.id!==e.pointerId)return;
    const {vx,vy,last}=hold;
    hold=null;
    pet.classList.remove("held");
    pet.style.removeProperty("--swing");
    if(suppressClick){
      const {x,y}=pet.getBoundingClientRect();
      const inertia=e.type==="pointerup"&&e.timeStamp-last<90?14:0;
      const frames=Array.from({length:24},(_,i)=>{
        const t=i/23, bounce=1-Math.exp(-6*t)*Math.cos(12*t);
        return {transform:place(x+vx*inertia*bounce,y+(vy*inertia+6)*bounce)};
      });
      pet.style.transform=place(x+vx*inertia,y+vy*inertia+6);
      flight=pet.animate(frames,{duration:500});
      clearTimeout(recover);
      recover=setTimeout(()=>pet.classList.remove("dizzy"),1900);
    }
    timer=setTimeout(fly,3800);
  }
  pet.onpointerup=pet.onlostpointercapture=pet.onpointercancel=drop;
  pet.onkeydown=e=>{
    if(hold||blocked()||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
    e.preventDefault();
    const r=pickUp(),step=e.shiftKey?36:12;
    pet.style.transform=place(r.x+step*((e.key==="ArrowRight")-(e.key==="ArrowLeft")),
      r.y+step*((e.key==="ArrowDown")-(e.key==="ArrowUp")));
  };
  function mood(name){
    pet.dataset.mood=name;
    mouth.textContent=name==="sad"?"⌢":name==="happy"?"◡":"⌣";
  }
  function dismiss() {
    mood("calm");
    clearTimeout(hint);
    clearTimeout(expire);
    tip.hidden=true;
    tip.textContent="";
  }
  function suggest(event) {
    sticky=event?.target?.matches(".sticky-sheet")?event.target:null;
    forget();
    if(blocked()) return;
    hint=setTimeout(()=>{
      if(blocked()) return;
      const text=sticky?.isConnected ? sticky.value : read(), tail=text.length>2000 ? text.slice(-2001).replace(/^[^\n]*(?:\n|$)/,"") : text;
      const thought=thoughtFor(sticky?.isConnected?sticky:editor,tail);
      if(thought)return say(thought.text,thought.actions);
      const idea=suggestion(tail);
      if(idea) say(idea);
      else {
        fact(text);
        if(text.trim() && tip.hidden && Date.now()>=nextPraise){
          nextPraise=Date.now()+45000;
          say(sticky?"Nice little reminder. Want to sketch it too?":
            /\d/.test(text)?"Nice work collecting numbers. Try a graph with one label and value per line.":
            pick(["Good start. I like how your notes are taking shape!","One thought at a time. You’re doing beautifully.","Lovely progress. Want to turn these ideas into a map?"]));
        }
      }
    },850);
  }
  function renderThought(target,thought) {
    target.textContent="Vega · "+thought.text;
    for(const [label,action] of thought.actions){
      const button=document.createElement("button");
      button.textContent=label;
      button.onclick=()=>{
        if(thought!==lastThought||!awake())return;
        forget();
        action();
      };
      target.append(button);
    }
  }
  function expireSoon(){
    clearTimeout(expire);
    expire=setTimeout(()=>{
      const reading=tip.matches(":focus-within") ||
        (matchMedia("(hover: hover)").matches && tip.matches(":hover"));
      if(!reading)dismiss();
    },2000);
  }
  function say(text,actions=[]) {
    mood(text.startsWith("Did you")?"sad":"happy");
    lastThought={text,actions};
    replay.hidden=false;
    renderThought(tip,lastThought);
    tip.hidden=false;
    expireSoon();
  }
  tip.onpointerleave=tip.onfocusout=expireSoon;
  tip.onkeydown=e=>{if(e.key==="Escape"){dismiss();home.focus()}};
  replay.onclick=()=>{if(awake()&&lastThought)renderThought(document.getElementById("reply"),lastThought)};
  function fact(sample) {
    if(!tip.hidden || Date.now()<nextFact || blocked()) return;
    const facts=relatedFacts(sample ?? (sticky?.isConnected ? sticky.value : read())).filter(x=>x!==lastFact);
    if(facts.length) nextFact=Date.now()+26000+Math.random()*23000;
    if(facts.length) say(lastFact=pick(facts));
  }
  function target() {
    const rect=editor.getBoundingClientRect(), nib=pen().getBoundingClientRect();
    const places=[];
    const controls=Array.from(document.querySelectorAll(
      ".app-chrome,.top-tools,.activity,.page-status,.mobile-dock,.desk-header,#desk .tools,.find-tools,.paper-dots"
    ),el=>el.getBoundingClientRect()).filter(r=>r.width&&r.height&&r.top<innerHeight&&r.bottom>0);
    const obstructs=(x,y)=>controls.some(r=>x+46>r.left&&x<r.right&&y+46>r.top&&y<r.bottom);
    function add(kind,x,y) {
      if(x<2 || x>innerWidth-48 || y<4 || y>innerHeight-50 || obstructs(x,y)) return;
      const under=document.elementFromPoint(x+23,y+23);
      if(under?.closest("button, select, summary, input, [role=status], nav, .sticky-note, #scraps")) return;
      if(kind==="explore" && under?.closest("textarea, [contenteditable], a")) return;
      places.push({kind,x,y});
    }
    for(const face of document.querySelectorAll(".sticky-face")){
      const r=face.getBoundingClientRect();
      const x=r.left+r.width*.63-23, y=r.top-44;
      if(x>0 && x<innerWidth-46 && y>4 && y<innerHeight-46 && !obstructs(x,y) &&
        !document.elementFromPoint(x+23,y+22)?.closest("button,summary,select,input,nav,.app-chrome"))
        places.push({kind:"sticky",x,y});
    }
    if(places.some(p=>p.kind==="sticky") && lastPlace!=="sticky") return places.find(p=>p.kind==="sticky");
    if(nib.width) add("pencil",nib.left+nib.width/2-23,nib.top>=50?nib.top-46:nib.bottom);
    const line=parseFloat(getComputedStyle(editor).lineHeight)||30;
    for(let i=1;i<=12;i++) add("line",rect.left+Math.random()*Math.max(0,rect.width-48),rect.top+i*line-45);
    if(editor.isContentEditable) {
      const walker=document.createTreeWalker(editor,NodeFilter.SHOW_TEXT), range=document.createRange();
      for(let i=0,node;i<12 && (node=walker.nextNode());i++) {
        for(const m of node.data.slice(0,220).matchAll(/\S+/gu)){
          range.setStart(node,m.index);range.setEnd(node,m.index+m[0].length);
          const word=range.getBoundingClientRect();
          if(word.width) add("word",word.left+word.width/2-23,word.top-44);
        }
      }
    } else if(editor.value.trim() && !editor.scrollTop) {
      const style=getComputedStyle(editor), brush=document.createElement("canvas").getContext("2d");
      brush.font=style.font;
      const width=brush.measureText(editor.value.trimStart().split(/\s+/,1)[0].slice(0,40)).width;
      if(width<rect.width) add("word",rect.left+parseFloat(style.paddingLeft)+width/2-23,rect.top+parseFloat(style.paddingTop)-44);
    }
    add("explore",4+Math.random()*Math.max(1,innerWidth-56),12+Math.random()*Math.max(1,innerHeight-76));
    // Keep the static launcher available when a short viewport has no free perch.
    if(!places.length)return;
    const kinds=[...new Set(places.map(p=>p.kind))];
    const kind=pick(kinds.filter(k=>k!==lastPlace))||kinds[0];
    return pick(places.filter(p=>p.kind===kind));
  }
  function stop() {
    clearTimeout(timer);
    clearTimeout(recover);
    clearTimeout(dancing);
    document.removeEventListener("pointermove",gaze);
    cancelAnimationFrame(gazeFrame);
    gazeFrame=0;
    if(hold&&pet.hasPointerCapture(hold.id))pet.releasePointerCapture(hold.id);
    hold=null;
    pet.classList.remove("dance","held","dizzy","curious","running");
    pet.style.removeProperty("transform");
    flight?.cancel();
    pet.hidden=true;
    home.removeAttribute("data-awake");
  }
  function fly() {
    if(blocked() || motion.matches || !pet.animate) return stop();
    if(hold||pet.matches(":focus-visible")) return;
    const start=(pet.hidden?home:pet).getBoundingClientRect(), end=target();
    if(!end) { stop(); timer=setTimeout(fly,3500); return; }
    stop();
    pet.hidden=false;
    document.addEventListener("pointermove",gaze,{passive:true});
    home.setAttribute("data-awake","");
    pet.dataset.place=lastPlace=end.kind;
    pet.classList.add("running");
    pet.classList.toggle("left",end.x<start.x);
    const bend=(Math.random()-.5)*160, height=36+Math.random()*85;
    const frames=Array.from({length:21},(_,i)=>{
      const t=i/20, arc=4*t*(1-t);
      const x=Math.min(innerWidth-47,Math.max(1,start.x*(1-t)+end.x*t+bend*arc));
      const y=Math.min(innerHeight-47,Math.max(2,start.y*(1-t)+end.y*t-height*arc));
      return {transform:"translate3d("+x+"px,"+y+"px,0)"};
    });
    flight=pet.animate(frames,{duration:1100+Math.random()*700,easing:"ease-in-out",fill:"forwards"});
    flight.onfinish=()=>{
      pet.classList.remove("running");
      if(celebrate){
        celebrate=false;
        pet.classList.add("dance");
        mood("happy");
        dancing=setTimeout(()=>pet.classList.remove("dance"),2080);
      }
      fact();
      timer=setTimeout(fly,4300+Math.random()*4600);
    };
  }
  function reset() { stop();dismiss();fly(); }
  toggle.title=awake()?"Put Vega to sleep":"Wake Vega for local hints";
  toggle.disabled=false;
  toggle.onclick=()=>{
    toggle.setAttribute("aria-checked",String(!awake()));
    toggle.textContent=awake()?"On":"Off";
    toggle.title=awake()?"Put Vega to sleep":"Wake Vega for local hints";
    nextFact=0;
    forget();
    reset();
  };
  document.getElementById("dance").onclick=()=>{
    if(!awake())toggle.click();
    celebrate=!motion.matches;
    if(dialog.tagName==="DIALOG") dialog.close(); else dialog.hidden=true;
    home.focus({preventScroll:true});
    if(motion.matches) home.title="Vega smiles · reduced motion";
  };
  document.addEventListener("input",event=>{
    if(!event.target.matches(".sticky-sheet"))return;
    suggest(event);
    settle();
  });
  const tint=document.getElementById("paper-color")||document.getElementById("tint");
  tint.addEventListener("change",()=>{
    if(blocked())return;
    dismiss();
    say(tint.selectedOptions[0].text+" looks lovely. "+(tint.value.toLowerCase()==="night"?"Light lettering stands out nicely here.":"Try berry ink for headings."));
  });
  tip.onclick=e=>{if(e.target===tip)dismiss()};
  pet.onclick=e=>{
    if(e.detail&&suppressClick){suppressClick=false;return}
    home.focus({preventScroll:true});home.click();
  };
  pet.onfocus=()=>{clearTimeout(timer);if(!hold)flight?.pause()};
  pet.onblur=()=>{if(!pet.hidden&&!hold){clearTimeout(timer);timer=setTimeout(fly,600)}};
  editor.addEventListener("beforeinput",settle);
  document.addEventListener("visibilitychange",reset);
  motion.addEventListener("change",reset);
  function settle() {
    if(!awake()) return;
    stop();
    timer=setTimeout(fly,1100);
  }
  window.addEventListener("resize",settle);
  window.addEventListener("scroll",settle,{capture:true,passive:true});
  new MutationObserver(reset).observe(paper,{attributes:true,attributeFilter:["data-drawing"]});
  new MutationObserver(reset).observe(dialog,{attributes:true,attributeFilter:["open","hidden"]});
  reset();
  function pinHint(color){
    if(blocked())return;
    say(color==="Honey"?"Try a top corner for a reminder. Rose stands out for deadlines.":
      "Tuck this into a free corner. Mint is lovely for follow-ups.");
  }
  return {suggest,forget,pinHint};
}



{
function pinMovement(card, handle, board, sheet, note, commit, reorder, report) {
  let drag;
  const clamp = (value, max) => Math.round(Math.max(0, Math.min(max, value)));
  function bounds() {
    const top = board.getBoundingClientRect().top - sheet.getBoundingClientRect().top;
    return { top, right: board.clientWidth - card.offsetWidth,
      bottom: Math.min(1000000, top + board.clientHeight - card.offsetHeight) };
  }
  function paint(position = note.position) {
    if (!position) { card.style.translate = ""; return; }
    const { top, right, bottom } = bounds();
    const x = clamp(position.x * right / 1000, right);
    const y = clamp(position.y, bottom);
    card.style.translate = `${x - card.offsetLeft}px ${y - top - card.offsetTop}px`;
  }
  function locate(left, top) {
    const { right, bottom } = bounds();
    const x = clamp(left - board.getBoundingClientRect().left, right);
    const y = clamp(top - sheet.getBoundingClientRect().top, bottom);
    return { x: right > 0 ? Math.round(x * 1000 / right) : 0, y };
  }
  function place(position) {
    if (position) note.position = position;
    else delete note.position;
    paint();
    if (commit()) report(position ? "Sticky moved. Press Home on the handle to reset." : "Sticky returned to its starting point.");
  }
  const directions = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1] };
  function nudge(dx, dy) {
    const { left, top } = card.getBoundingClientRect();
    place(locate(left + 16 * dx, top + 16 * dy));
    handle.scrollIntoView({ block: "nearest" });
  }
  const controls = document.createElement("div");
  controls.className = "pin-steps";
  controls.hidden = true;
  for (const [label, key] of [["←", "ArrowLeft"], ["↑", "ArrowUp"], ["↓", "ArrowDown"], ["→", "ArrowRight"], ["Reset", "Home"]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-label", key === "Home" ? "Reset position" : "Move " + key.slice(5).toLowerCase());
    button.onclick = () => key === "Home" ? place(null) : nudge(...directions[key]);
    controls.append(button);
  }
  card.append(controls);
  handle.setAttribute("aria-expanded", "false");
  let moved = false;
  handle.addEventListener("click", event => {
    if (moved && event.detail) return;
    controls.hidden = !controls.hidden;
    handle.setAttribute("aria-expanded", String(!controls.hidden));
    if (!controls.hidden) controls.firstChild.focus({ preventScroll: true });
  });
  handle.addEventListener("keydown", event => {
    if (drag) return;
    if (event.key === "Home") { event.preventDefault(); place(null); return; }
    if (!Object.hasOwn(directions, event.key)) return;
    event.preventDefault();
    const [dx, dy] = directions[event.key];
    if (!event.shiftKey && !note.position && reorder) return reorder(dx + dy > 0);
    nudge(dx, dy);
  });
  card.addEventListener("pointerdown", event => {
    if (!handle.contains(event.target) && event.target.closest("button, input, label, select, summary, textarea, svg, details")) return;
    if (drag || !event.isPrimary || event.button !== 0) return;
    const rect = card.getBoundingClientRect();
    event.target.setPointerCapture(event.pointerId);
    moved = false;
    drag = { id: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top };
    card.dataset.lifted = "";
  });
  card.addEventListener("pointermove", event => {
    if (event.pointerId !== drag?.id) return;
    const rect = card.getBoundingClientRect();
    if (!moved && Math.hypot(rect.left + drag.x - event.clientX, rect.top + drag.y - event.clientY) < 4) return;
    moved = true;
    drag.position = locate(event.clientX - drag.x, event.clientY - drag.y);
    paint(drag.position);
  });
  function finish(event) {
    if (event.pointerId !== drag?.id) return;
    const { position } = drag;
    drag = undefined;
    delete card.dataset.lifted;
    if (position && event.type === "pointerup") place(position);
    else paint();
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) card.addEventListener(type, finish);
  return () => { if (!drag) paint(); };
}

const stickyInks = new Map([["#252824", "Graphite"], ["#005443", "Forest"], ["#78365b", "Plum"], ["#28398c", "Indigo"], ["#923500", "Rust"]]);
function validInkColors(note) {
  return Array.isArray(note.sketch) && validSketch(note.sketch) && Array.isArray(note.inkColors) &&
    note.inkColors.length === note.sketch.length && note.inkColors.every(color => stickyInks.has(color));
}

// Backups contain only RGB pixels. One pixel is exactly four base64 characters.
function validStickyImage(image) {
  return image && Number.isInteger(image.width) && image.width > 0 && image.width <= 144 &&
    Number.isInteger(image.height) && image.height > 0 && image.height <= 112 &&
    typeof image.rgb === "string" && image.rgb.length === image.width * image.height * 4 &&
    !/[^A-Za-z0-9+/]/.test(image.rgb);
}

function stickyImageCanvas(image) {
  if (!validStickyImage(image)) return null;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  const pixels = ctx.createImageData(image.width, image.height);
  const raw = atob(image.rgb);
  for (let i = 0, j = 0; i < raw.length;) {
    pixels.data[j++] = raw.charCodeAt(i++);
    pixels.data[j++] = raw.charCodeAt(i++);
    pixels.data[j++] = raw.charCodeAt(i++);
    pixels.data[j++] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Attached sticky note image");
  return canvas;
}

function stickyRasterSize(data, type) {
  if (data.byteLength < 33) return null;
  if (type === "image/png" && data.getUint32(0) === 0x89504e47 && data.getUint32(4) === 0x0d0a1a0a &&
      data.getUint32(8) === 13 && data.getUint32(12) === 0x49484452) {
    return [data.getUint32(16), data.getUint32(20)];
  }
  if (type !== "image/jpeg" || data.getUint16(0) !== 0xffd8) return null;
  for (let offset = 2; offset + 9 < data.byteLength;) {
    if (data.getUint8(offset) !== 0xff) return null;
    const marker = data.getUint8(offset + 1);
    const size = data.getUint16(offset + 2);
    if (size < 2 || offset + size + 2 > data.byteLength || marker === 0xda) return null;
    if ([0xc0, 0xc1, 0xc2].includes(marker) && size >= 8) {
      return [data.getUint16(offset + 7), data.getUint16(offset + 5)];
    }
    offset += 2 + size;
  }
  return null;
}

async function stickyThumbnail(file) {
  if (!file?.size || file.size > 1000000 || !["image/png", "image/jpeg"].includes(file.type)) return null;
  const bytes = await file.arrayBuffer();
  const size = stickyRasterSize(new DataView(bytes), file.type);
  if (!size || !size.every(n => n > 0 && n <= 2048)) return null;
  const bitmap = await createImageBitmap(new Blob([bytes], { type: file.type }));
  try {
    if (bitmap.width > 2048 || bitmap.height > 2048) return null;
    const ratio = Math.min(1, 144 / bitmap.width, 112 / bitmap.height);
    const canvas = document.createElement("canvas");
    const width = canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    const height = canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    let rgb = "";
    for (let i = 0; i < pixels.length; i += 4) rgb += String.fromCharCode(pixels[i], pixels[i + 1], pixels[i + 2]);
    return { width, height, rgb: btoa(rgb) };
  } finally {
    bitmap.close();
  }
}

function stickyAttachment(card, note, face, save, report) {
  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = "image/png,image/jpeg";
  picker.hidden = true;
  const attach = document.createElement("button"), remove = document.createElement("button");
  attach.type = remove.type = "button";
  attach.title = "Choose or drop one PNG or JPEG up to 1 MB and 2048 px per side";
  remove.textContent = "Remove image";
  const tools = document.createElement("section");
  tools.className = "sticky-images";
  tools.append(picker, attach, remove);
  card.append(tools);
  let request = 0;
  function render() {
    face.querySelector("canvas")?.remove();
    if (note.image) face.append(stickyImageCanvas(note.image));
    attach.textContent = note.image ? "Replace image" : "Add image";
    remove.hidden = !note.image;
  }
  async function load(files) {
    const id = ++request;
    const image = files.length === 1 && await stickyThumbnail(files[0]).catch(() => null);
    if (request !== id || !card.isConnected) return;
    if (!image) return report(attach.title + ".");
    const prior = note.image;
    note.image = image;
    if (save() === false) {
      if (prior) note.image = prior;
      else delete note.image;
      return;
    }
    render();
    report("Small image attached.");
  }
  attach.onclick = () => picker.click();
  picker.onchange = () => { load(picker.files); picker.value = ""; };
  remove.onclick = () => {
    request++;
    delete note.image;
    render();
    save();
    attach.focus();
  };
  card.addEventListener("dragover", event => {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault();
  });
  card.addEventListener("drop", event => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    load(event.dataTransfer.files);
  });
  render();
}

function stickyLayout(card, note) {
  const face = card.querySelector(".sticky-face");
  const width = note.width ?? 220;
  card.style.setProperty("--sticky-width", width + "px");
  card.style.setProperty("--sticky-height", (note.height ?? 155) + "px");
  const height = face.offsetHeight;
  // Reserve one stable pivot for a full turn, including any sketch or photo.
  const span = Math.ceil(Math.hypot(width, height));
  const room = Math.max(1, card.parentElement.clientWidth - 12);
  const scale = Math.min(1, room / span);
  card.style.setProperty("--sticky-space", Math.min(room, span) + "px");
  card.style.setProperty("--sticky-scale", String(scale));
  card.style.setProperty("--sticky-tilt", note.tilt + "deg");
}

function setupStickyFace(card, note, save, report) {
  const frame = card.querySelector(".sticky-surface");
  const face = document.createElement("section");
  face.className = "sticky-face";
  face.append(card.querySelector("textarea"), card.querySelector(".sticky-sketch svg"));
  frame.append(face);
  stickyAttachment(card, note, face, save, report);
  const tilt = card.querySelector("input[name=tilt]");
  const turn = document.createElement("button");
  turn.className = "sticky-turn";
  turn.type = "button";
  turn.textContent = "↻";
  turn.title = "Drag to rotate, tap to straighten or use the arrow keys.";
  turn.setAttribute("aria-label", "Rotate sticky note");
  turn.setAttribute("aria-description", turn.title);
  card.querySelector(".sticky-move").after(turn);
  let drag, moved;
  function rotate(value) {
    tilt.value = ((value % 360) + 360) % 360;
    tilt.dispatchEvent(new Event("input"));
  }
  turn.onkeydown = event => {
    if (!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home"].includes(event.key)) return;
    event.preventDefault();
    rotate(event.key === "Home" ? 0 : note.tilt + (["ArrowLeft","ArrowDown"].includes(event.key) ? -1 : 1));
  };
  turn.onclick = event => { if (!moved || !event.detail) rotate(0); };
  turn.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    turn.setPointerCapture(event.pointerId);
    const rect = frame.getBoundingClientRect();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const angle = e => Math.atan2(e.clientY - y, e.clientX - x) * 180 / Math.PI;
    drag = { id: event.pointerId, angle, offset: note.tilt - angle(event), start: note.tilt };
    moved = false;
  };
  turn.onpointermove = event => {
    if (drag?.id !== event.pointerId) return;
    const next = drag.angle(event) + drag.offset;
    if (!moved && Math.abs(next - drag.start) < 3) return;
    moved = true;
    rotate(next);
  };
  turn.onpointerup = () => { drag = undefined; };
  turn.onlostpointercapture = turn.onpointercancel = () => {
    if (drag) rotate(drag.start);
    drag = undefined;
  };
  new ResizeObserver(() => requestAnimationFrame(() => {
    if (card.isConnected) stickyLayout(card, note);
  })).observe(face);
}

const stickyFonts = new Map([
  ["journal", "Journal"], ["script", "Calligraphy"], ["round", "Rounded"],
  ["book", "Book"], ["sans", "Sans serif"], ["serif", "Serif"], ["mono", "Mono"],
]);

function setupStickyFont(select, field, note, save) {
  for (const [key, label] of stickyFonts) select.add(new Option(label, key));
  select.value = note.font ?? "journal";
  function preview() {
    select.dataset.stickyFont = field.dataset.stickyFont = select.value;
  }
  preview();
  select.addEventListener("change", () => {
    if (!stickyFonts.has(select.value)) return;
    note.font = select.value;
    preview();
    save();
  });
}

const sketchWidth = 240, sketchHeight = 120;
const maxSketchStrokes = 20, maxSketchPoints = 80;

function setupSketch(card, note, save, report) {
  const panel = card.querySelector(".sticky-sketch");
  const surface = panel.querySelector("svg");
  const undo = panel.querySelector(".sticky-sketch-undo");
  const redo = panel.querySelector(".sticky-sketch-redo");
  const strokes = note.sketch ?? [];
  const colors = note.inkColors ?? strokes.map(() => "#252824");
  const ink = document.createElement("select");
  ink.setAttribute("aria-label", "Sticky drawing color");
  ink.className = "sticky-ink";
  for (const [color, name] of stickyInks) ink.add(new Option(name, color));
  surface.before(ink);
  const future = [];
  let active;

  function draw(stroke, color = ink.value) {
    const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    line.style.stroke = color;
    updateLine(line, stroke);
    surface.append(line);
    return line;
  }
  function updateLine(line, stroke) {
    const points = stroke.length > 1 ? stroke : [stroke[0], [stroke[0][0] + .01, stroke[0][1]]];
    line.setAttribute("points", points.map(point => point.join(",")).join(" "));
  }
  function commit() {
    if (colors.some(color => color !== "#252824")) note.inkColors = colors;
    else delete note.inkColors;
    if (strokes.length) note.sketch = strokes;
    else delete note.sketch;
    undo.disabled = !strokes.length;
    redo.disabled = !future.length;
    save();
  }
  function append(stroke) {
    if (active || strokes.length >= maxSketchStrokes) {
      report("The sticky sketch is full. Undo a stroke or add another sticky.");
      return;
    }
    strokes.push(stroke);
    colors.push(ink.value);
    future.length = 0;
    draw(stroke);
    commit();
  }
  strokes.forEach((stroke, index) => draw(stroke, colors[index]));
  undo.disabled = !strokes.length;
  redo.disabled = true;
  undo.addEventListener("click", () => {
    if (active || !strokes.length) return;
    future.push({ stroke: strokes.pop(), color: colors.pop() });
    surface.lastElementChild.remove();
    commit();
  });
  redo.addEventListener("click", () => {
    if (active || !future.length || strokes.length >= maxSketchStrokes) return;
    const { stroke, color } = future.pop();
    strokes.push(stroke);
    colors.push(color);
    draw(stroke, color);
    commit();
  });
  panel.querySelector(".sticky-sketch-box").addEventListener("click", () =>
    append([[30, 24], [145, 24], [145, 96], [30, 96], [30, 24]]));
  panel.querySelector(".sticky-sketch-arrow").addEventListener("click", () =>
    append([[145, 60], [211, 60], [197, 47], [211, 60], [197, 73]]));
  for (const [name, points] of [
    ["Diamond", [[110, 10], [180, 60], [110, 110], [40, 60], [110, 10]]],
    ["Triangle", [[120, 12], [210, 105], [30, 105], [120, 12]]],
    ["Circle", Array.from({ length: 33 }, (_, i) => [
      Math.round(120 + 49 * Math.cos(i * Math.PI / 16)), Math.round(60 + 49 * Math.sin(i * Math.PI / 16))])],
  ]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = name;
    button.onclick = () => append(points);
    undo.before(button);
  }

  function point(event) {
    const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(surface.getScreenCTM().inverse());
    return [Math.round(Math.max(0, Math.min(sketchWidth, local.x))),
      Math.round(Math.max(0, Math.min(sketchHeight, local.y)))];
  }
  surface.addEventListener("pointerdown", event => {
    if (!panel.open || active || event.button !== 0) return;
    if (strokes.length >= maxSketchStrokes) {
      report("The sticky sketch is full. Undo a stroke or add another sticky.");
      return;
    }
    event.preventDefault();
    const points = [point(event)];
    surface.setPointerCapture(event.pointerId);
    active = { pointer: event.pointerId, points, line: draw(points), color: ink.value };
  });
  surface.addEventListener("pointermove", event => {
    if (event.pointerId !== active?.pointer) return;
    const next = point(event);
    const last = active.points.at(-1);
    if (Math.abs(next[0] - last[0]) + Math.abs(next[1] - last[1]) < 2) return;
    if (active.points.length >= maxSketchPoints) active.points = active.points.filter((_, i) => i % 2 === 0);
    active.points.push(next);
    updateLine(active.line, active.points);
  });
  function finish(event, keep) {
    if (event.pointerId !== active?.pointer) return;
    const { points, line, color } = active;
    active = undefined;
    if (!keep) {
      line.remove();
      return;
    }
    const tip = point(event);
    if (tip[0] !== points.at(-1)[0] || tip[1] !== points.at(-1)[1]) {
      if (points.length >= maxSketchPoints) points.pop();
      points.push(tip);
      updateLine(line, points);
    }
    strokes.push(points);
    colors.push(color);
    future.length = 0;
    commit();
  }
  surface.addEventListener("pointerup", event => finish(event, true));
  surface.addEventListener("pointercancel", event => finish(event, false));
  surface.addEventListener("lostpointercapture", event => finish(event, false));
}


function brushWidths(select, tool, value) {
  const choices = {
    pen:[[3,"Fine"],[7,"Bold"]],
    pencil:[[3,"Fine"],[7,"Soft"],[13,"Shade"]],
    highlight:[[24,"Broad"],[36,"Extra broad"]],
    erase:[]
  }[tool];
  select.hidden = !choices.length;
  select.replaceChildren(...choices.map(([n,label])=>new Option(label,String(n))));
  if(choices.some(([n])=>n===Number(value))) select.value=String(value);
  return select.value;
}

function brushArt(tool, ink) {
  const shapes={
    pen:'<path d="M3 29 6 17 19 3Q22 0 26 4L28 6Q31 9 28 12L15 25Z" fill="#ffe3ec" stroke="#583744"/><path d="m3 29 3-12 9 8Z" fill="#f8c365" stroke="#583744"/><path d="m3 29 6-7m8-13 5 5" stroke="'+ink+'" stroke-width="2"/><path d="m12 15 10-10" stroke="white" stroke-width="2"/>',
    pencil:'<path d="m3 29 3-10 15-16q2-2 5 1l2 2q3 3 0 6L13 27Z" fill="#f9d196" stroke="#593f44"/><path d="M6 19 18 6l8 8-13 13Z" fill="'+ink+'"/><path d="m3 29 2-5 3 4Z" fill="'+ink+'"/><path d="m19 6 7 7" stroke="#ffb3c0" stroke-width="4"/><path d="m10 18 8-8" stroke="white" stroke-linecap="round" stroke-width="2"/>',
    highlight:'<path d="M3 29 5 19 21 3Q23 1 26 4L29 7Q31 9 28 12L12 27Z" fill="#ffdb88" stroke="#583744"/><path d="m6 19 6 7m-3-10 7 7" stroke="'+ink+'" stroke-width="2"/>',
    erase:'<path d="m3 16 10-12 8 7-9 10H8Z" fill="#f3c6ba" stroke="#20282b" stroke-width="1.5"/><path d="m8 10 8 7" stroke="#20282b"/>'
  };
  return "data:image/svg+xml,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">'+shapes[tool]+'</svg>');
}

function setInkCursor(surface, {tool, color}) {
  const ink = (/^#[a-f0-9]{6}$/i.test(color) ? color : "#265947");
  (surface.parentElement ?? surface).style.setProperty("--ink-cursor",
    'url("'+brushArt(tool,ink)+'") 3 '+(tool==="erase"?16:29)+', auto');
}


const simplify = text => text.normalize("NFC").replace(/\s+/gu, " ").trim();
const identity = text => simplify(text).toLowerCase();
const splitNote = text => text.split(/\n+|[!?।。！？]+|\.(?![\p{Nd}.,])/u)
  .map(part => part.trim()).filter(Boolean);
const entry = (label, quote, detail = "") => ({ label, detail, quote });

function numericTokens(text) {
  const ascii = text.replace(/[०-९০-৯٠-٩۰-۹]/gu, digit => {
    const start = /[०-९]/u.test(digit) ? 0x966 : /[০-৯]/u.test(digit) ? 0x9e6 :
      /[٠-٩]/u.test(digit) ? 0x660 : 0x6f0;
    return String(digit.codePointAt(0) - start);
  });
  // Consume the entire numeric run before validating it. Never salvage
  // a prefix or suffix from a malformed comma group.
  const result = [];
  for (const match of ascii.matchAll(/[-−+]?[.,]?\d[\d.,]*/gu)) {
    const raw = match[0];
    const text = raw.replace(/[.,]$/u, "");
    const index = match.index;
    if (/[-−+.,]/u.test(ascii[index - 1] || "") ||
        !/^[-−+]?(?:(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d+)?|\.\d+)$/u.test(text)) return [];
    const value = Number(text.replaceAll(",", "").replace("−", "-"));
    if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) return [];
    result.push({ text, index, value });
  }
  return result;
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


function numericGroups(lines, prompt) {
  const groups = new Map();
  for (const quote of focusLines(lines, prompt, /\b(?:values?|numbers?|quantit(?:y|ies)|units?|chart|graph|compare|plot|count|all|the|by)\b/giu)) {
    if (categories[3].labeled.test(quote) || /\b\d{4}-\d{2}-\d{2}\b/u.test(quote)) continue;
    const tokens = numericTokens(quote);
    if (tokens.length !== 1) continue;
    const [{ index, text, value }] = tokens;
    const before = quote.slice(0, index).trim().replace(/[\s:=–—]+$/u, "");
    const after = quote.slice(index + text.length).trim().replace(/[.,]$/u, "");
    if (!before || !Number.isFinite(value)) continue;
    if (after && !/^(?:%|[\p{L}\p{M}][\p{L}\p{M}\s]{0,24})$/u.test(after)) continue;
    const unit = after || before.match(/[$₹€£]$/u)?.[0] || "";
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
// Two fixed sheets in memory, with no account or notebook database.
const get = id => document.getElementById(id);
const inputs = ["face","size","tint","pattern","ink","width"];
const fresh = () => ({text:"",pins:[],strokes:[],redo:[],star:false,weight:false,slant:false,tool:"Pen",
  ...Object.fromEntries(inputs.map(id=>[id,get(id).value]))});
const pages = [fresh(),fresh()];
const writing = get("writing"), canvas = get("drawing"), ctx = canvas.getContext("2d");
const fonts = ["system-ui,sans-serif","Georgia,serif","'Segoe Print',cursive","'Lucida Calligraphy','Segoe Script',cursive","monospace","'Comic Sans MS',cursive","Palatino,serif"];
const colors = ["#fffdf5","#fff1f1","#edf7ff","#eff5e8","#f7f1ff","#252f32"];
const pressed = (id,b) => get(id).setAttribute("aria-pressed",String(b));
let generation=0;
let page = pages[0], stroke, recognition, frame, vega;
[...get("face").options].forEach((opt,i)=>opt.style.fontFamily=fonts[i]);
const syncColor=swatches(get("tint"),colors);
const brushes=[...get("drawing-tools").children];
for(const button of brushes)button.onclick=()=>{
 if(stroke)return;
 page.tool=button.textContent;
 stylePage();
};
function stylePage(){
 syncColor();
 const tool=brushes.find(button=>button.textContent===page.tool).dataset.tool;
 for(const button of brushes){
  button.setAttribute("aria-pressed",String(button.dataset.tool===tool));
  button.querySelector("img").src=brushArt(button.dataset.tool,page.ink);
 }
 page.width=brushWidths(get("width"),tool,page.width);
 get("ink").hidden=tool==="erase";
 get("pencil").querySelector("img").src=brushArt(tool,page.ink);
 setInkCursor(canvas,{tool,color:page.ink});
 const family=fonts[get("face").selectedIndex];
 get("face").style.fontFamily=family;
 writing.style.fontFamily=family;
 writing.style.fontSize=page.size+"px";
 writing.style.fontWeight=page.weight?"700":"400";
 writing.style.fontStyle=page.slant?"italic":"normal";
 const book=get("leaf").closest(".book");
 book.style.setProperty("--sheet",colors[get("tint").selectedIndex]);
 book.toggleAttribute("data-night",page.tint==="Night");
 get("leaf").toggleAttribute("data-night",page.tint==="Night");
 get("leaf").style.backgroundColor="var(--sheet)";
 get("leaf").dataset.pattern=page.pattern;
 writing.style.color=page.tint==="Night"?"#fff":"#442e3a";
 for(const id of ["weight","slant","star"])pressed(id,page[id]);
 get("star").textContent=page.star?"★":"☆";
 for(const [i,id] of ["one","two"].entries()){
   pressed(id,pages[i]===page);
   get(id).textContent=(pages[i].star?"★ ":"")+"Page "+(i+1);
 }
}
// The standalone exporter includes pinMovement and setupSketch from sticky-notes.js.
const pinPainters = [];
const pinObserver = new ResizeObserver(()=>requestAnimationFrame(()=>pinPainters.forEach(paint=>paint())));
function selectPin(card) {
 const active=get("scraps").querySelector("[data-selected]");
 if(active===card)return;
 if(active){
  active.removeAttribute("data-selected");
  const tools=get(active.dataset.tools);
  tools.hidden=true;
  tools.querySelector("details").open=false;
  tools.querySelector(".pin-steps").hidden=true;
  active.querySelector(".sticky-move").setAttribute("aria-expanded","false");
  active.removeAttribute("data-sketch");
 }
 if(card){
  card.dataset.selected="";
  get(card.dataset.tools).hidden=false;
 }
}
function focusPin(event){
 if(!event.target.closest("#pin-tools"))selectPin(event.target.closest("#scraps>div"));
}
document.addEventListener("pointerdown",focusPin);
document.addEventListener("focusin",focusPin);
get("desk").addEventListener("keydown",event=>{
 if(event.key==="Escape"&&event.target.closest("#pin-tools,#scraps"))writing.focus();
});
function renderPins(){
 pinObserver.disconnect();
 pinPainters.length=0;
 pinObserver.observe(get("leaf"));
 pinObserver.observe(get("scraps"));
 get("scraps").replaceChildren();
 get("pin-tools").replaceChildren();
 page.pins.forEach((pin,i)=>{
  const wrap=document.createElement("div"),field=document.createElement("textarea"),color=document.createElement("select");
  field.spellcheck=false;field.value=pin.text;field.maxLength=1200;field.placeholder="Remember…";field.setAttribute("aria-label","Sticky "+(i+1));
  field.oninput=()=>{page.visual=null;pin.text=field.value;clearReply()};
  for(const name of ["Honey","Rose","Sky","Mint","Lilac"])color.add(new Option(name,name));
  color.setAttribute("aria-label","Sticky color");color.value=pin.color;
  const tints=["#fff0b8","#ffdae4","#dae8fc","#d5eadf","#e9ddff"];
  color.onchange=()=>{
   pin.color=color.value;
   wrap.style.setProperty("--sticky-tint",tints[color.selectedIndex]);
   vega.pinHint(pin.color);
  };
  const handle=document.createElement("button");
  handle.type="button";handle.textContent="⠿";handle.className="sticky-move";
  handle.setAttribute("aria-label","Move sticky "+(i+1));
  handle.title="Drag, tap or use arrow keys to move. Home resets.";
  const panel=document.createElement("details"),summary=document.createElement("summary");
  panel.className="sticky-sketch";summary.textContent="Handwrite";
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 240 120");svg.setAttribute("preserveAspectRatio","none");
  svg.setAttribute("role","img");svg.setAttribute("aria-label","Sticky "+(i+1)+" handwriting");
  panel.append(summary,svg);
  for(const label of ["Box","Arrow","Undo","Redo"]){
   const button=document.createElement("button");
   button.type="button";button.textContent=label;button.className="sticky-sketch-"+label.toLowerCase();
   panel.append(button);
  }
  const font=document.createElement("select");
  font.className="sticky-font";font.setAttribute("aria-label","Sticky "+(i+1)+" writing style");
  setupStickyFont(font,field,pin,()=>{});
  const frame=document.createElement("section"),tilt=document.createElement("input");
  frame.className="sticky-surface";field.className="sticky-sheet";frame.append(field);
  tilt.type="range";tilt.name="tilt";tilt.min="0";tilt.max="360";tilt.step="0.5";
  const angle=document.createElement("label"),degree=document.createElement("span");
  pin.tilt??=357;tilt.value=pin.tilt;
  tilt.oninput=()=>{
   pin.tilt=Number(tilt.value);
   degree.textContent=tilt.value+"°";
   tilt.setAttribute("aria-valuetext",degree.textContent);
   wrap.style.setProperty("--sticky-tilt",pin.tilt+"deg");
  };
  tilt.oninput();
  color.onchange();wrap.append(handle,color,font,tilt,frame,panel);get("scraps").append(wrap);
  const report=message=>{get("feedback").textContent=message};
  setupSketch(wrap,pin,()=>true,report);
  setupStickyFace(wrap,pin,()=>true,report);
  stickyLayout(wrap,pin);
  pinPainters.push(()=>stickyLayout(wrap,pin));
  pinPainters.push(pinMovement(wrap,handle,get("scraps"),get("leaf"),pin,()=>true,null,report));
  const tools=document.createElement("section"),done=document.createElement("button");
  tools.className="tools";
  tools.id=wrap.dataset.tools="pin-options-"+i;
  tools.setAttribute("aria-label","Sticky "+(i+1)+" tools");
  tools.hidden=true;
  angle.append("Rotate ",tilt,degree);
  done.textContent="Done";done.onclick=()=>writing.focus();
  panel.ontoggle=()=>wrap.toggleAttribute("data-sketch",panel.open);
  tools.append(color,font,angle,wrap.querySelector(".sticky-images"),panel,wrap.querySelector(".pin-steps"),done);
  get("pin-tools").append(tools);
  swatches(color,tints);
  wrap.append(handle,wrap.querySelector(".sticky-turn"));
  pinObserver.observe(wrap);
 });
}
const prior=document.createElement("canvas");
prior.width=1200;prior.height=800;
const previous=prior.getContext("2d");
function redraw(target=ctx,data=page,currentOnly=false){
 target.clearRect(0,0,1200,800);
 if(currentOnly){
  target.globalCompositeOperation="source-over";target.globalAlpha=1;target.drawImage(prior,0,0);
 }
 for(const s of currentOnly?[stroke]:data.strokes){
  target.globalCompositeOperation=s.tool==="Eraser"?"destination-out":"source-over";
  target.globalAlpha=s.tool==="Highlighter"?.26:s.tool==="Pencil"?.64:1;
  target.lineCap=s.tool==="Highlighter"?"square":"round";target.lineJoin="round";
  target.setLineDash(s.tool==="Pencil"?[1,.65,2,.4]:[]);
  target.lineWidth=s.tool==="Eraser"?28:Number(s.width)*1.2;
  const nightInks={"#222126":"#faf4fa","#78365b":"#ffbfdb","#333271":"#bdbaff","#387269":"#99e0ce"};
  target.strokeStyle=data.tint==="Night" ? nightInks[s.ink]||s.ink : s.ink;target.beginPath();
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
 const samples=e.getCoalescedEvents?.();
 for(const p of samples?.length?samples:[e]){
  if(stroke.points.length>=1500)break;
  stroke.points.push([(p.clientX-r.left)*1200/r.width,(p.clientY-r.top)*800/r.height]);
 }
 if(!frame)frame=requestAnimationFrame(()=>{frame=0;if(stroke)redraw(ctx,page,true)});

}
canvas.onpointerdown=e=>{
 if(stroke||e.button!==0)return;
 if(page.strokes.length>=120){get("feedback").textContent="Sketch full. Undo a line to keep drawing.";return}
 previous.clearRect(0,0,1200,800);previous.drawImage(canvas,0,0);
 canvas.setPointerCapture(e.pointerId);
 stroke={points:[],id:e.pointerId,tool:page.tool,width:page.width,ink:page.ink};
 page.strokes.push(stroke);page.redo=[];plot(e);
};
canvas.onpointermove=plot;
canvas.onlostpointercapture=canvas.onpointercancel=canvas.onpointerup=e=>{if(stroke?.id===e.pointerId){
 if(e.type==="pointerup")plot(e);
 cancelAnimationFrame(frame);frame=0;redraw(ctx,page,true);stroke=null;
 }};
get("undo").onclick=()=>{if(!stroke&&page.strokes.length)page.redo.push(page.strokes.pop());redraw()};
get("redo").onclick=()=>{if(!stroke&&page.redo.length)page.strokes.push(page.redo.pop());redraw()};
function drawing(active){
 get("leaf").toggleAttribute("data-drawing",active);
 get("brushes").hidden=!active;canvas.classList.toggle("active",active);
 pressed("pencil",active);writing.readOnly=active;
}
function clearReply(){
 get("whisper").hidden=true;get("reply").textContent="";

}
function show(i){
 if(recognition||stroke){get("feedback").textContent="Finish drawing or stop dictation before switching.";return}
 cancelVoice();resetSelection();clearStudySelection();vega?.forget();
 const changing=page!==pages[i];
 page=pages[i];writing.value=page.text;
 for(const id of inputs)get(id).value=page[id];
 clearReply();drawing(false);get("coach").hidden=true;get("limit").hidden=true;
 get("feedback").textContent="";get("spoken").textContent="";
 stylePage();renderPins();redraw();
 if(changing)turnSheet(get("leaf"),i===0);
}
get("one").onclick=()=>show(0);get("two").onclick=()=>show(1);
get("more").onclick=()=>{get("limit").hidden=false;get("limit").querySelector("a").focus()};
for(const id of inputs)get(id).onchange=()=>{page[id]=get(id).value;stylePage()};
for(const id of ["weight","slant","star"])get(id).onclick=()=>{page[id]=!page[id];stylePage()};
get("pencil").onclick=()=>drawing(get("brushes").hidden);
get("finish-drawing").onclick=()=>{drawing(false);get("pencil").focus()};
function addPin(text=""){
 if(page.pins.length>=4){get("feedback").textContent="Four stickies per demo page.";return}
 clearStudySelection();
 vega.forget();
 page.pins.push({text,color:"Honey"});renderPins();get("scraps").lastChild.querySelector("textarea").focus();
 vega.pinHint("Honey");
}
get("pin").onclick=()=>addPin();
writing.oninput=()=>{
 page.visual=null;page.text=writing.value;clearReply();vega.suggest();
};
get("buddy").onclick=()=>{
 get("coach").hidden=!get("coach").hidden;clearReply();
 get("reply").textContent="I can spot repeated words, check simple English and solve a calculation on the last line.";
};
get("close").onclick=()=>{get("coach").hidden=true;get("buddy").focus();clearReply()};
const source=get("source"),selectionOption=source.options[2];
let studyField;
function clearStudySelection(){
 if(source.value==="Selection")source.value=studyField===writing?"Page":"Sticky";
 studyField=null;
 selectionOption.disabled=true;
 get("study-selection").hidden=true;
}
function trackSelection(event){
 const field=event.target;
 if(!field.matches("#writing,.sticky-sheet")||!field.isConnected)return;
 if(event.type==="selectionchange"&&document.activeElement!==field)return;
 clearStudySelection();
 if(field.selectionStart===field.selectionEnd)return;
 studyField=field;
 selectionOption.disabled=false;
 source.value="Selection";
 get("study-selection").hidden=false;
}
for(const type of ["select","selectionchange","focusin","keyup","pointerup","input"])
 get("leaf").addEventListener(type,trackSelection);
function selected(){
 if(source.value==="Selection")return studyField?.isConnected?
  studyField.value.slice(studyField.selectionStart,studyField.selectionEnd):"";
 return source.value==="Page"?page.text:page.pins.map(p=>p.text).join("\n");
}
get("source").onchange=clearReply;
get("insights").onclick=()=>{clearReply();get("reply").textContent=inspectWriting(selected())};
function visualize(kind,sample=selected()){
 clearReply();
 page.visual=null;
 const lines=splitNote(sample), chart=kind!=="map";
 const groups=chart?numericGroups(lines,""):groupTopics(lines);
 const reply=get("reply");
 if(!groups.length){
  reply.textContent=chart?"Use a label and a value per line, like Monday: 30 km.":"Write a sentence or try Topic: idea.";
  return;
 }
 const view=document.createElement("div");
 view.className=kind==="table"?"values":chart?"bars":"branches";
 const heading=document.createElement("strong");
 heading.textContent=kind==="table"?"Data table":chart?"Values by unit":"Mind map";
 view.append(heading);
 let shown=0,total=0;
 for(const group of groups)total+=group.entries.length;
 for(const group of groups.slice(0,12)){
  if(kind==="table"){
   const table=document.createElement("table");
   table.createCaption().textContent=group.label;
   const head=table.createTHead().insertRow();
   for(const title of ["Label","Value"]){
    const th=document.createElement("th");th.scope="col";th.textContent=title;head.append(th);
   }
   const body=table.createTBody();
   for(const item of group.entries.slice(0,24)){
    const row=body.insertRow();
    row.insertCell().textContent=item.label;
    row.insertCell().textContent=item.value;
    shown++;
   }
   view.append(table);
   continue;
  }
  const branch=document.createElement("div"), label=document.createElement("b");
  label.textContent=group.label;branch.append(label);
  const max=chart?group.entries.reduce((n,e)=>Math.max(n,Math.abs(e.value)),0)||1:1;
  for(const item of group.entries.slice(0,chart?24:8)){
   const row=document.createElement("div");
   row.textContent=item.label.slice(0,150)+(item.label.length>150?"…":"");
   if(chart){
    row.append(" · "+item.value+" "+item.unit);
    const bar=document.createElement("meter");
    bar.max=max;bar.value=Math.abs(item.value);bar.setAttribute("aria-label","Magnitude");
    row.append(bar);
   }
   branch.append(row);shown++;
  }
  view.append(branch);
 }
 view.append("Showing "+shown+" of "+total+(kind==="table"?" labeled values":chart?" labeled values · bars show magnitude":" ideas"));
 reply.append(view);
 page.visual=view.cloneNode(true);
}
for(const kind of ["map","graph","table"]){
 get(kind).onclick=()=>visualize(kind);
 get(kind+"-picked").onclick=()=>{
 if(!studyField?.isConnected)return clearStudySelection();
 source.value="Selection";
 get("coach").hidden=false;
 visualize(kind);
 get(kind).focus();
 get("coach").scrollIntoView({block:"nearest"});
 };
}
let translation, restore, voiceController;
function pageLanguage(text){
 const sample=text.slice(-600);
 const hi=(sample.match(/(?=\p{L})\p{Script=Devanagari}/gu)||[]).length;
 const en=(sample.match(/\p{Script=Latin}/gu)||[]).length;
 const total=(sample.match(/\p{L}/gu)||[]).length;
 return !total||Math.max(hi,en)<total*.6?"original":hi>en?"hi":"en";
}
async function readyTranslator(sourceLanguage,targetLanguage,signal){
 const pair={sourceLanguage,targetLanguage};
 const api=window.Translator;
 if(!api?.create||!api.availability||await api.availability(pair)!=="available"){
  throw new Error("No ready local translation pack. Try Original speech or type instead.");
 }
 signal.throwIfAborted();
 return api.create({...pair,signal});
}
function cancelSelection(){
 translation?.abort();translation=null;
 get("picked-preview").hidden=true;
 get("picked-result").textContent="";
 get("apply-picked").onclick=null;
 get("translate-picked").textContent="Translate selection";
}
get("dismiss-picked").onclick=cancelSelection;
function resetSelection(){
 cancelSelection();restore=null;get("restore-picked").hidden=true;
}
writing.addEventListener("input",resetSelection);
get("translate-picked").onclick=async()=>{
 const status=get("feedback");
 if(translation){cancelSelection();status.textContent="Translation cancelled.";return}
 if(recognition||writing.readOnly){status.textContent="Stop dictation or drawing first.";return}
 const start=writing.selectionStart,end=writing.selectionEnd,before=writing.value,current=page;
 const text=before.slice(start,end),source=pageLanguage(text);
 if(source==="original"){status.textContent="Select English or Hindi text on the page first.";return}
 const operation=translation=new AbortController();
 const target=source==="hi"?"en":"hi";
 get("translate-picked").textContent="Cancel translation";
 status.textContent="Translating on this device…";
 let translator;
 try{
  translator=await readyTranslator(source,target,operation.signal);
  operation.signal.throwIfAborted();
  const result=(await translator.translate(text.trim(),{signal:operation.signal})).trim();
  operation.signal.throwIfAborted();
  if(current!==page||before!==writing.value||writing.readOnly||recognition)throw new Error("Select the text again.");
  if(!result||pageLanguage(result)!==target)throw new Error("Could not verify the translation. Original kept.");
  const replacement=text.replace(text.trim(),()=>result);
  if(before.length+replacement.length-(end-start)>writing.maxLength)throw new Error("Translation does not fit on this page.");
  get("picked-preview").hidden=false;get("picked-result").textContent=replacement;
  get("translate-picked").textContent="Dismiss translation";
  status.textContent="Review the translation before replacing your selection.";
  get("apply-picked").onclick=()=>{
   cancelSelection();
   if(current!==page||before!==writing.value||writing.readOnly||recognition){status.textContent="Select the text again.";return}
   writing.setRangeText(replacement,start,end,"select");writing.oninput();
   restore={before,start,end,after:writing.value,current};
   get("restore-picked").hidden=false;status.textContent="Selection translated.";
  };
 }catch(error){if(!operation.signal.aborted)status.textContent=error.message}
 finally{translator?.destroy();if(translation===operation&&get("picked-preview").hidden)cancelSelection()}
};
get("restore-picked").onclick=()=>{
 if(!restore||restore.current!==page||restore.after!==writing.value)return;
 writing.value=restore.before;writing.setSelectionRange(restore.start,restore.end);writing.oninput();
 resetSelection();get("feedback").textContent="Original selection restored.";
};
show(0);
function cancelVoice(){
 generation++;
 voiceController?.abort();voiceController=null;
 cancelSelection();
 const active=recognition;
 recognition=null;
 if(active) active.abort();
 get("listen").disabled=false;
 get("listen").textContent="Start local dictation";
 get("spoken").textContent="";
}
get("language").onchange=cancelVoice;
get("voice-output").onchange=cancelVoice;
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
 const source=lang.slice(0,2);
 const choice=get("voice-output").value;
 const target=choice==="auto"?pageLanguage(writing.value):choice;
 const controller=voiceController=new AbortController();
 const {signal}=controller;
 let translator,failed=false,queue=Promise.resolve();
 status.textContent="Checking local packs…";
 get("listen").disabled=true;
 try{
  const available=await Speech.available({langs:[lang],processLocally:true});
  if(ticket!==generation || document.hidden || page!==current || get("speaking").hidden)return;
  if(available!=="available"){status.textContent=fallback;return}
  if(target!=="original"&&target!==source){
   translator=await readyTranslator(source,target,signal);
   if(signal.aborted){translator.destroy();return}
   signal.addEventListener("abort",()=>translator.destroy(),{once:true});
  }
  resetSelection();
  const rec=new Speech();
  rec.lang=lang;rec.processLocally=true;rec.interimResults=true;rec.continuous=true;
  rec.onresult=e=>{
   if(recognition!==rec||page!==current)return;
   let partial="";
   for(let n=e.resultIndex;n<e.results.length;n++){
    const r=e.results[n];
    if(!r.isFinal){partial+=r[0].transcript;continue}
    const raw=r[0].transcript.trim();
    if(!raw)continue;
    queue=queue.then(async()=>{
     if(signal.aborted||failed)return;
     const text=translator?(await translator.translate(raw,{signal})).trim():raw;
     if(signal.aborted||recognition!==rec||page!==current)return;
     if(!text)throw new Error();
     const next=(writing.value+" "+text).trimStart();
     if(next.length>writing.maxLength){failed=true;status.textContent="Page full. Dictation stopped.";rec.stop();return}
     writing.value=next;writing.oninput();
    }).catch(()=>{
     if(signal.aborted||failed)return;
     failed=true;status.textContent="Local translation failed. Try Original speech.";rec.stop();
    });
   }
   if(!failed)status.textContent=partial||"Listening…";
  };
  rec.onerror=()=>{if(recognition===rec&&!failed){failed=true;status.textContent="Dictation interrupted. Check microphone access."}};
  rec.onend=async()=>{
   await queue;
   if(recognition!==rec)return;
   controller.abort();
   recognition=null;get("listen").textContent="Start local dictation";
   if(!failed)status.textContent="Stopped.";
  };
  rec.start();recognition=rec;
  status.textContent="Listening… Writing in "+({hi:"Hindi",en:"English",original:"original speech"}[target])+".";
  get("listen").textContent="Stop";
 }catch(error){
  controller.abort();
  if(ticket===generation)status.textContent=error.name==="NotAllowedError"?"Allow microphone access to dictate.":error.message||fallback;
 }finally{if(ticket===generation)get("listen").disabled=false}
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
  if(data.visual)section.append(data.visual.cloneNode(true));
  data.pins.forEach((pin,index)=>{
   if(pin.image){
    const picture=new Image();picture.alt="Sticky "+(index+1)+" attachment";
    picture.src=stickyImageCanvas(pin.image).toDataURL();section.append(picture);
   }
   if(!pin.sketch?.length)return;
   const copy=document.createElement("canvas");copy.width=240;copy.height=120;
   const brush=copy.getContext("2d");brush.lineWidth=2;brush.lineCap="round";
   for(const [j,points] of pin.sketch.entries()){
    brush.strokeStyle=pin.inkColors?.[j]||"#252824";
    brush.beginPath();
    for(const [x,y] of points)brush.lineTo(x,y);
    brush.stroke();
   }
   const img=new Image();img.src=copy.toDataURL();img.alt="Sticky "+(index+1)+" sketch";section.append(img);
  });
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

// Hints only propose edits. Keep their closures in memory for the current page.
function thoughtFor(field,tail){
 const last=tail.trimEnd().split("\n").at(-1).trim();
 if(!last)return null;
 const current=page,before=field.value;
 const action=(label,apply)=>[label,()=>{
  if(page!==current||!field.isConnected||field.value!==before||field.readOnly||recognition){
   get("feedback").textContent="Check the note and try again after editing or dictation.";
   return;
  }
  clearReply();
  apply();
 }];
 const x=solveLinear(last),value=x===null?calculate(last):x;
 if(value!==null){
  const result=x===null?"≈ "+value:"x ≈ "+x;
  return {text:result,actions:[action("Insert answer",()=>{
   const end=before.trimEnd().length;
   const start=x===null?before.slice(0,end).replace(/\s*=$/,"").length:end;
   const insert=(x===null?" ":"  →  ")+result;
   if(before.length-end+start+insert.length>field.maxLength){
    get("feedback").textContent="Not enough room to insert the answer.";return;
   }
   field.setRangeText(insert,start,end,"end");
   field.dispatchEvent(new Event("input",{bubbles:true}));
   field.focus();
  })]};
 }
 if(field===writing&&page.pins.length<4&&last.length<=1200&&
    /^(?:important|remember|deadline|todo|key point|ज़रूरी|याद रखें)\s*[:：-]\s*\S/iu.test(last)){
  return {text:"Keep this last line in sight?",actions:[
   action("Pin it",()=>addPin(last)),
   action("Select line",()=>{
    const end=before.trimEnd().length;
    field.focus();
    field.setSelectionRange(end-last.length,end);
   })
  ]};
 }
 if(numericGroups(splitNote(tail),"").reduce((n,g)=>n+g.entries.length,0)>=2){
  return {text:"Compare these numbers?",actions:["graph","table"].map(kind=>
   action(kind==="graph"?"Graph":"Table",()=>{
    get("coach").hidden=false;
    const {selectionStart:start,selectionEnd:end}=field;
    visualize(kind,start===end?before:before.slice(start,end));
    get(kind).focus();
    get("coach").scrollIntoView({block:"nearest"});
   }))};
 }
 if(field!==writing){
  const card=field.closest("[data-tools]");
  const color=get(card.dataset.tools).querySelector('[aria-label="Sticky color"]');
  const next=color.value==="Mint"?"Rose":"Mint";
  return {text:"Try "+next+" for contrast. Drag the grip to move this note.",actions:[
   action("Use "+next,()=>{
    color.value=next;color.dispatchEvent(new Event("change"));field.focus();
   })]};
 }
 return null;
}
document.body.append(get("pip-pet"));
vega=roamingPip(get("pip-pet"),get("wake"),get("buddy"),get("whisper"),writing,
 ()=>page.text,()=>get("pencil"),get("leaf"),get("coach"),thoughtFor);

}
