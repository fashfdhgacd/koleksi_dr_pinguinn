import { X_MAX, X_BYTES } from "../../src/lib/videy-antrean/x-batch.js";
import { VIDEY_ANTREAN } from "../../src/lib/videy-antrean/config.js";

const el = (id) => document.getElementById(id);
const send = (action, args) => chrome.runtime.sendMessage({ action, ...args });
const size = (text) => new TextEncoder().encode(text).length;
let active, selected = [], exported = [];
const since = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
const queries = ['"videy.co"', "url:videy.co", '"videy.co/v"', "videy indo", "link videy", "providey",
  "cdn.videy.co", "videil.com", "cdn.slicedrv.com", ...VIDEY_ANTREAN.idWrapperHosts];
for (const q of queries) el("query").add(new Option(q, q));
el("query").onchange = () => {
  el("search").href = "https://x.com/search?f=live&q=" + encodeURIComponent(el("query").value + " since:" + since);
};
el("query").onchange();

function update() {
  selected = [...el("list").querySelectorAll("input:checked")].map((input) => input.item);
  el("export").textContent = "Unduh " + selected.length + " link";
  el("export").disabled = active || !el("consent").checked || !selected.length;
}

async function refresh() {
  const { items = [], active: running, full } = await chrome.storage.session.get();
  active = Boolean(running);
  el("query").hidden = el("search").hidden = active;
  el("count").textContent = items.length;
  el("toggle").textContent = active ? "Berhenti" : "Mulai";
  el("toggle").disabled = !active && full;
  el("info").textContent = active ? "Aktif di satu tab pencarian X. Gulir sendiri, lalu klik Berhenti. Batas sesi 30 menit."
    : full ? "Batas berkas tercapai. Unduh bagian pertama, lalu keluarkan pilihan tersimpan untuk melihat sisanya."
    : "Hasil publik 7 hari terakhir. Data hanya tersimpan selama sesi Chrome.";
  el("review").hidden = active || !items.length;
  if (el("review").hidden) return;
  el("consent").checked = false;
  el("all").checked = true;
  el("next").hidden = true;
  el("list").replaceChildren();
  let bytes = size('{"items":[]}');
  for (const item of items.slice(0, X_MAX)) {
    bytes += size(JSON.stringify(item)) + 1;
    if (bytes > X_BYTES) break;
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = true;
    box.item = item;
    const caption = document.createElement("span");
    caption.textContent = item.caption;
    label.append(box, item.channel + " · " + item.at.slice(0, 10), caption);
    el("list").append(label);
  }
  update();
}

async function run(action, args) {
  el("status").textContent = "";
  try {
    const res = await send(action, args);
    if (res?.error) el("status").textContent = res.error;
    await refresh();
  } catch {
    el("status").textContent = "Tidak bisa membaca sesi. Coba buka lagi ekstensi.";
  }
}
el("toggle").onclick = () => run(active ? "stop" : "start");
el("clear").onclick = () => { if (confirm("Kosongkan seluruh batch di Chrome?")) run("clear"); };
el("next").onclick = () => {
  if (confirm("File sudah tersimpan? Hapus pilihan yang diunduh dari sesi ini?")) run("exported", { ids: exported });
};
el("consent").onchange = update;
el("list").onchange = () => {
  el("all").checked = !el("list").querySelector("input:not(:checked)");
  el("consent").checked = false;
  update();
};
el("all").onchange = () => {
  for (const input of el("list").querySelectorAll("input")) input.checked = el("all").checked;
  el("consent").checked = false;
  update();
};
el("export").onclick = () => {
  if (!selected.length || active || !el("consent").checked) return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify({ items: selected })], { type: "application/json" }));
  link.download = "videy-x-" + new Date().toISOString().slice(0, 10) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 3000);
  exported = selected.map((item) => item.id);
  el("next").hidden = false;
  el("status").textContent = "Pilih JSON ini di /pemilik → Antrean Videy → Impor X.";
};
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && (changes.active || changes.items)) refresh();
});
run("state");
