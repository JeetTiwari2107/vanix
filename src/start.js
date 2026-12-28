
import { openInitialNotebook } from "./notebook-library.js";
import { NOTE_KEY } from "./notebook-backup.js";

const recordStatus = document.getElementById("record-status");

function showRecovery(library, page) {
  const panel = document.getElementById("oversized-recovery");
  const title = document.getElementById("oversized-title");
  const split = document.getElementById("oversized-split");
  const status = document.getElementById("oversized-status");
  document.querySelector(".notebook").hidden = true;
  panel.hidden = false;
  title.focus();
  split.disabled = !library.available;
  if (!library.available) status.textContent = "The page library is unavailable. You can still download the original.";
  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  document.getElementById("oversized-download").addEventListener("click", () => {
    const backup = { format: "vanix-page", version: 1, ...page };
    download(new Blob([JSON.stringify(backup)], { type: "application/json" }), "vanix-recovered-page.json");
  });
  document.getElementById("oversized-text").addEventListener("click", () => {
    download(new Blob([page.data[NOTE_KEY]], { type: "text/plain;charset=utf-8" }), "vanix-recovered-page.txt");
  });
  split.addEventListener("click", async () => {
    split.disabled = true;
    status.textContent = "Creating editable sections…";
    try {
      openPage(await library.recoverSections(page));
    } catch (error) {
      status.textContent = error.message;
      split.disabled = false;
    }
  });

  function openPage(id) {
    const url = new URL(location.href);
    if (id) url.searchParams.set("page", id);
    else url.searchParams.delete("page");
    location.assign(url);
  }

  const list = document.getElementById("oversized-library");
  const select = document.getElementById("oversized-page-select");
  list.addEventListener("submit", event => {
    event.preventDefault();
    openPage(select.value);
  });
  void library.listSummaries().then(pages => {
    for (const item of pages) {
      if (item.id !== library.current.id) select.add(new Option(item.notebook + " / " + item.title, item.id));
    }
    list.hidden = !select.options.length;
  }).catch(() => {
    status.textContent = "Could not list the other pages. You can still download the original.";
  });
}

async function start() {
  const noteStatus = document.getElementById("note-status");
  const library = await openInitialNotebook(message => { noteStatus.textContent = message; });
  const recover = () => {
    const page = library.oversizedPage();
    if (!page) return false;
    showRecovery(library, page);
    return true;
  };
  if (!recover()) {
    try { await import("./app.js"); }
    catch (error) { if (!recover()) throw error; }
  }
}

start().catch(() => {
  if (document.getElementById("record").disabled) {
    recordStatus.textContent = "The notepad could not start. Refresh the page and try again. You can still type or copy text manually.";
  } else {
    document.getElementById("analysis-status").textContent = "The note tools could not start. Recording is available.";
  }
});
