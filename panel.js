/* Kutipat side panel. Talks only to the tab you are scraping, through chrome.scripting. The only network
   requests are for a site's own robots.txt, and for the files you choose to save. What you collect is never sent anywhere. */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const { readNumber, decimalMark, guard: guardCell, csvCell, tsvCell, uniqueNames, robotsFor } = KutipatRules, VERSION = chrome.runtime.getManifest().version;
const source = new WeakMap(); // row → the page it was read from, and when
const known = {}; // tab id → last address Kutipat could see
const st = { tabId: null, cands: [], ci: 0, cols: [], rows: [], key: null, mode: "next", btn: null, crawling: false, host: "" };
const kindOf = t => /^(Done|Saved|Copied|Collected|Picked|Rebuilt|Extracted|Saved setup applied|Renamed)/.test(t) ? "ok" : /(No |Couldn’t|doesn’t|isn’t|Chrome doesn’t|needs permission|Without|missing|stopped|Stopping|To follow)/.test(t) ? "warn" : "";
const setMsg = (el, t, kind) => { el.textContent = t || ""; el.className = "msg" + ((kind ?? kindOf(t || "")) ? " " + (kind ?? kindOf(t)) : ""); };
const status = (t, kind) => setMsg($("#status"), t, kind);
// progress bar: a fraction from 0 to 1, null for "working", or undefined to hide it
const prog = (sel, f) => { const el = $(sel); if (f === undefined) { el.hidden = true; return; } el.hidden = false; el.classList.toggle("indef", f === null); el.firstElementChild.style.width = f === null ? "" : `${Math.round(Math.min(1, f) * 100)}%`; };
async function tab() {
  if (st.tabId) { try { const t = await chrome.tabs.get(st.tabId); if (t.url) { known[t.id] = t.url; try { st.host = new URL(t.url).host; $("#host").textContent = st.host; } catch {} } return t; } catch {} }
  const q = new URLSearchParams(location.search).get("tab"); const t = q ? await chrome.tabs.get(+q) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  st.tabId = t.id; if (t.url) known[t.id] = t.url; try { st.host = new URL(t.url).host; } catch { st.host = ""; } $("#host").textContent = st.host || "this site"; return t;
}
async function run(fn, ...args) {
  const t = await tab();
  await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["rules.js", "engine.js"] });
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: (name, a) => Promise.resolve(window.__kutipat[name](...a)), args: [fn, args] });
  return result;
}
const canRead = async t => { try { return await chrome.permissions.contains({ origins: [new URL(t.url).origin + "/*"] }); } catch { return false; } };


/* ---------- When Kutipat can't read a page ----------
   Chrome blocks extensions on its own pages, the Web Store and PDFs. On ordinary sites, the usual reason is that
   Kutipat's one-time access (granted when you click its toolbar button) ended because the page changed or you switched
   tabs. Then Kutipat asks for access to that one site, which lasts, and retries what you were doing. */
const RESTRICTED = /^(chrome|edge|brave|opera|vivaldi|about|chrome-extension|devtools|view-source|file):|^https:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com|microsoftedge\.microsoft\.com\/addons)|\.pdf(\?|#|$)/i;
let pendingRetry = null;
chrome.runtime.onMessage.addListener(m => {
  if (m?.type !== "kutipat-activated") return;
  known[m.tabId] = m.url;
  if (m.tabId === st.tabId && !$("#sitePerm").hidden && pendingRetry) { $("#sitePerm").hidden = true; status("Access granted. Continuing…", ""); const r = pendingRetry; pendingRetry = null; setTimeout(r, 150); }
});
async function rememberedUrl(id) { if (known[id]) return known[id]; try { const k = "seen:" + id, v = (await chrome.storage.session.get(k))[k]; if (v) known[id] = v; return v || ""; } catch { return ""; } }
async function explainAccess(e, retry) {
  pendingRetry = retry || null;
  const t = await tab().catch(() => null), msg = String(e?.message || e), url = t?.url || (t ? await rememberedUrl(t.id) : "");
  $("#sitePerm").hidden = true; $("#allowSite").hidden = false;
  // Chrome's own pages, extension stores and similar: no extension may read them
  if (/chrome:\/\/|edge:\/\/|about:|chrome-extension:\/\/|extensions gallery|cannot be scripted|webstore|devtools/i.test(msg) || (url && RESTRICTED.test(url))) return status("Chrome doesn’t let extensions read this kind of page, such as Chrome’s own pages, extension stores and PDFs. Open a normal website.", "warn");
  // an ordinary site where Kutipat's access has ended (Chrome then hides the address too)
  if (/must request permission|Cannot access contents/i.test(msg)) {
    if (url && /^https?:/.test(url)) {
      const u = new URL(url); $("#sitePermInfo").textContent = `Kutipat’s access to ${u.host} ended, because the page changed or you switched tabs. Allow it on this site so it keeps working.`;
      $("#allowSite").textContent = `Allow on ${u.host}`;
      $("#allowSite").onclick = async () => { const ok = await chrome.permissions.request({ origins: [u.origin + "/*"] }).catch(() => false); if (!ok) return status(`Kutipat can’t read ${u.host} without permission. You can also click Kutipat’s toolbar button while on the page.`, "warn"); $("#sitePerm").hidden = true; status(`Allowed on ${u.host}.`, "ok"); retry?.(); };
    } else {
      $("#sitePermInfo").textContent = "Kutipat’s access to this page ended, because the page changed, redirected or you switched tabs. Click Kutipat’s button in the toolbar while on this page, and Kutipat will carry on automatically."; $("#allowSite").hidden = true;
    }
    $("#sitePerm").hidden = false; status(""); if (!$("#allowSite").hidden) $("#allowSite").focus(); return;
  }
  status("Couldn’t read this page. Reload it and try again.", "warn");
}

/* ---------- finding data ---------- */
async function find() {
  status("Looking for tables and lists…");
  try { st.cands = await run("detect"); } catch (e) { return explainAccess(e, find); }
  $("#sitePerm").hidden = true;
  if (!st.cands.length) { status("No repeated data found. Try Pick by clicking."); return; }
  st.ci = 0; await show(0);
}
async function show(i) {
  st.ci = (i + st.cands.length) % st.cands.length; let d; try { d = await run("extract", st.ci); await run("highlight", st.ci); } catch (e) { return explainAccess(e, () => show(i)); }
  load(d); $("#candRow").hidden = st.cands.length < 2; $("#candInfo").textContent = `Table ${st.ci + 1} of ${st.cands.length} · ${st.cands[st.ci].rows} rows`;
  status(st.cands.length > 1 ? "Not the right data? Try another, or Pick by clicking." : "");
  const nb = await run("findNext"); setBtn(nb);
}
function load(d, append = false) {
  if (!d) return; const src = { page: d.url || known[st.tabId] || "", at: new Date().toISOString() }; d.rows.forEach(r => source.set(r, src));
  st.files = []; if (!append) { if (!st.crawling) st.run = null; const prev = Object.fromEntries(st.cols.map(c => [c.key, c])); st.cols = d.cols.map(c => ({ ...c, name: prev[c.key]?.name || c.name, on: prev[c.key]?.on ?? true })); st.rows = d.rows; st.key = d.key; }
  else { d.cols.forEach(c => { if (!st.cols.some(x => x.key === c.key)) st.cols.push({ ...c, on: true }); }); st.rows.push(...d.rows); }
  ["#sData", "#sPages", "#sExport"].forEach(s => $(s).hidden = false); $("#empty").hidden = true; render();
}

/* ---------- the table ---------- */
// price: only currency symbols or codes may sit around the number, so "Post 1" is not a price
const TYPES = { url: /^https?:\/\//i, email: /^[\w.%+-]+@[\w-]+(\.[\w-]+)+$/, price: /^(?:[$€£¥₹]|RM|S\$|Rp|USD|SGD|MYR|IDR|EUR|GBP|AUD|INR)?\s?-?\d[\d,.\s]*\s?(?:[$€£¥₹]|USD|SGD|MYR|IDR|EUR|GBP|%|k|K|m|M)?$/, date: /^(\d{4}-\d{2}-\d{2}|\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4}|\d{1,2} [A-Za-z]{3,9} \d{4})/ };
function typeOf(c) { const vals = st.rows.map(r => r[c.key]).filter(Boolean).slice(0, 50); if (!vals.length) return "empty"; for (const [k, re] of Object.entries(TYPES)) if (vals.filter(v => re.test(String(v).trim())).length >= vals.length * 0.8) return /\.(jpe?g|png|gif|webp|avif|svg)(\?|$)/i.test(vals[0]) || /@src$/.test(c.key) ? "image" : k === "price" && !/[$€£¥₹]|RM|S\$|Rp|USD|SGD|MYR|IDR/i.test(vals.join("")) ? "number" : k; return "text"; }
/* The rows to show and export. Clean numbers changes a value only when it has one possible meaning; the rest stay as they were
   and are counted in left. extras adds the source trail, for exports. */
function output(extras = false) {
  const on = st.cols.filter(c => c.on), clean = $("#clean").checked, keep = $("#keepRaw").checked, types = Object.fromEntries(on.map(c => [c.key, typeOf(c)])), raw = (r, c) => (r[c.key] ?? "").toString().trim();
  const cols = [], read = [], left = { unclear: 0, text: 0 };
  for (const c of on) {
    if (!clean || !["price", "number"].includes(types[c.key])) { cols.push(c); read.push(r => raw(r, c)); continue; }
    const style = $("#decimal").value || decimalMark(st.rows.map(r => raw(r, c)));
    cols.push(c); read.push((r, count) => { const v = raw(r, c), x = readNumber(v, style); if (v && x.why && count) left[x.why]++; return x.n ?? v; });
    if (keep) { cols.push({ key: c.key + "@shown", name: `${c.name} (as shown)`, extra: true }); read.push(r => raw(r, c)); }
  }
  let kept = st.rows.map(r => ({ r, v: read.map(f => f(r, true)) }));
  if ($("#dedupe").checked) { const seen = new Set(); kept = kept.filter(({ v }) => { const k = JSON.stringify(v); if (seen.has(k)) return false; seen.add(k); return true; }); }
  if (extras && $("#trail").checked) { const rule = st.key ? `${st.key.kind}: ${st.key.container}` : "";
    ["Source page", "Read at (UTC)", "Selector", "Row status", "Kutipat version"].forEach(name => cols.push({ key: "@" + name, name, extra: true }));
    kept.forEach(({ r, v }) => { const s = source.get(r) || {}, gaps = on.filter(c => !raw(r, c)).length; v.push(s.page || "", s.at || "", rule, gaps ? `${gaps} empty value${gaps === 1 ? "" : "s"}` : "Complete", VERSION); }); }
  const names = uniqueNames(cols.map(c => c.name)); return { cols: cols.map((c, i) => ({ ...c, name: names[i] })), rows: kept.map(k => k.v), types, left };
}
function render() {
  const { cols, rows, types, left } = output(), all = st.cols; const e = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  $("#count").textContent = `${rows.length} row${rows.length === 1 ? "" : "s"}, ${cols.length} column${cols.length === 1 ? "" : "s"}`;
  const tAll = Object.fromEntries(all.map(c => [c.key, types[c.key] || typeOf(c)]));
  const TL = { url: "Link", image: "Image", price: "Price", number: "Number", date: "Date", email: "Email", text: "Text", empty: "Empty" };
  $("#grid").innerHTML = `<thead><tr>${all.map((c, i) => `<th class="${c.on ? "" : "off"}"><div class="colhead"><div class="ctl"><label class="mini" title="${c.on ? "Leave this column out" : "Include this column"}"><input type="checkbox" data-on="${i}" ${c.on ? "checked" : ""} aria-label="Include ${e(c.name)}"><span></span></label><span contenteditable="true" spellcheck="false" data-name="${i}" aria-label="Column name">${e(c.name)}</span></div><span class="type t" data-type="${tAll[c.key]}" title="${TL[tAll[c.key]] || tAll[c.key]}"><svg aria-hidden="true"><use href="#t-${tAll[c.key]}"/></svg>${(TL[tAll[c.key]] || tAll[c.key]) === c.name ? `<span class="sr">${TL[tAll[c.key]] || tAll[c.key]}</span>` : TL[tAll[c.key]] || tAll[c.key]}</span></div></th>`).join("")}</tr></thead><tbody>${st.rows.slice(0, 60).map(r => `<tr>${all.map(c => `<td class="${c.on ? "" : "off"}" title="${e(r[c.key])}">${e(r[c.key])}</td>`).join("")}</tr>`).join("")}</tbody>`;
  $("#cleanOpts").hidden = !$("#clean").checked; const n = left.unclear + left.text, note = $("#cleanNote"); note.hidden = !$("#clean").checked || !n;
  note.textContent = `${n} value${n === 1 ? " was" : "s were"} left exactly as shown.${left.unclear ? ` ${left.unclear} could be read two ways, such as 1,234. Choose the decimal mark to settle ${left.unclear === 1 ? "it" : "them"}.` : ""}${left.text ? ` ${left.text} ${left.text === 1 ? "is" : "are"} not plain numbers, such as a range, an ID or 2M.` : ""}`;
  // personal data warning
  const sample = rows.slice(0, 300).flat().join(" "), em = (sample.match(/[\w.%+-]+@[\w-]+\.[\w.-]+/g) || []).length, ph = (sample.match(/(\+\d{1,3}[\s-]?)?\b\d{3,4}[\s-]?\d{3,4}[\s-]?\d{0,4}\b/g) || []).filter(x => x.replace(/\D/g, "").length >= 8).length;
  const pii = $("#pii"); pii.hidden = !(em || ph > 2); pii.textContent = `This data seems to include personal details (${[em && `${em} email address${em > 1 ? "es" : ""}`, ph > 2 && "phone numbers"].filter(Boolean).join(" and ")}). Data protection laws such as GDPR or the PDPA may apply to collecting and using it: only keep what you need, for a lawful purpose.`;
}
$("#grid").addEventListener("change", e => { const i = e.target.dataset.on; if (i != null) { st.cols[+i].on = e.target.checked; render(); saveRecipe(); } });
$("#grid").addEventListener("input", e => { const i = e.target.dataset.name; if (i != null) { st.cols[+i].name = e.target.textContent.trim() || st.cols[+i].name; saveRecipe(); const { cols } = output(); $("#count").textContent = `${output().rows.length} rows, ${cols.length} columns`; } });
$("#grid").addEventListener("keydown", e => { if (e.target.dataset.name != null && e.key === "Enter") { e.preventDefault(); e.target.blur(); } });
["#dedupe", "#clean", "#keepRaw", "#decimal"].forEach(s => $(s).onchange = render);

/* ---------- more pages ---------- */
function setBtn(b) { st.btn = b; $("#btnInfo").textContent = st.mode === "scroll" ? "Kutipat scrolls to the bottom to load more." : b ? `Button: “${b.text || "found"}”` : "No button found yet."; $("#btnRow").hidden = false; $("#markBtn").hidden = st.mode === "scroll"; }
$$("[data-mode]").forEach(b => b.onclick = () => { st.mode = b.dataset.mode; $$("[data-mode]").forEach(x => x.setAttribute("aria-pressed", String(x === b))); setBtn(st.btn); saveRecipe(); });
$("#markBtn").onclick = async function mark() { status("Click the button on the page…"); let r; try { r = await run("pick", "next"); } catch (e) { return explainAccess(e, mark); } status(""); if (r?.selector) { st.btnMarked = true; setBtn(r); saveRecipe(); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitForPage(tabId, ms = 15000) { return new Promise(res => { let done = false; const t = setTimeout(() => { if (!done) { done = true; chrome.tabs.onUpdated.removeListener(l); res(false); } }, ms); const l = (id, info) => { if (id === tabId && info.status === "complete" && !done) { done = true; clearTimeout(t); chrome.tabs.onUpdated.removeListener(l); res(true); } }; chrome.tabs.onUpdated.addListener(l); }); }
const robotsRead = {}; // one copy per site while the panel is open
async function robotsCheck(t) {
  const u = new URL(t.url), site = robotsRead[u.origin] ||= await robotsFor(u.origin), { ok, rule, unread } = site.check(t.url), n = $("#robots"); if (unread) delete robotsRead[u.origin];
  if (!ok) { n.hidden = false; n.textContent = unread ? `This site’s robots.txt couldn’t be read (${site.state}), so its wishes about automated tools aren’t known. Treat that as a no unless you have permission.` : `This site’s robots.txt asks automated tools not to visit “${rule}”. Respect it unless you have permission.`; }
  return { ok, rule: rule || "", state: site.state, text: site.text };
}
$("#crawl").onclick = async () => {
  const t = await tab(), origin = new URL(t.url).origin;
  // pages that load a new address need permission for this one site; nothing else is ever requested
  if (st.mode === "next" && !(await canRead(t))) { const ok = await chrome.permissions.request({ origins: [origin + "/*"] }).catch(() => false); if (!ok) return status(`To follow Next on new pages, allow Kutipat to read ${new URL(t.url).host}. Only this site is affected.`); }
  const advice = {}; if (await canRead(t)) advice[t.url] = await robotsCheck(t); st.run = { started: new Date().toISOString(), advice, end: "" };
  if (st.mode !== "scroll" && !st.btn) return status("Point to the button first.");
  $("#robots").hidden = $("#robots").hidden || Object.values(advice).every(a => a.ok); st.endedNaturally = false; st.crawling = true; $("#crawl").hidden = true; $("#stop").hidden = false; prog("#progress", 0);
  const max = Math.min(500, +$("#maxPages").value || 10), wait = Math.max(1, +$("#delay").value || 2) * 1000; let page = 1, stale = 0;
  while (st.crawling && page < max) {
    const before = st.rows.length, firstBefore = JSON.stringify(st.rows[st.rows.length - 1] || {});
    if (st.mode === "scroll") { const h = await run("scrollMore"); await sleep(wait + Math.random() * 500); const h2 = await run("height"); if (h2 <= h) { if (++stale >= 2) break; } else stale = 0; }
    else {
      const navigated = waitForPage(t.id, 15000), ok = await run("press", st.btn.selector).catch(() => false);
      if (!ok) { st.endedNaturally = true; break; } // the button is gone or disabled: the last page was reached
      if (st.mode === "next") { const loaded = await Promise.race([navigated, sleep(4000).then(() => null)]); if (loaded === null) await sleep(wait); else await sleep(wait / 2 + Math.random() * 500); } else await sleep(wait + Math.random() * 500);
    }
    let d = null; try { d = await run("relocate", st.key); } catch {}
    if (st.mode === "next") { const now = await tab(); if (now.url && now.url !== t.url && await canRead(now)) advice[now.url] = await robotsCheck(now); }
    if (!d) { status("Couldn’t find the data on the next page."); break; }
    if (st.mode === "next") load(d, true); // a new page: add its rows
    else { st.rows = []; load(d, true); } // the same page grew: it now holds every row so far
    if (st.mode === "next" && JSON.stringify(st.rows[st.rows.length - 1] || {}) === firstBefore) { status("The next page showed the same rows, so Kutipat stopped."); break; }
    page++;
    // keep a button you pointed to yourself; otherwise find Next again, as it can move between pages
    if (st.mode === "next" && !st.btnMarked) { const nb = await run("findNext").catch(() => null); if (nb) st.btn = nb; }
    status(`Collected ${output().rows.length} rows from ${page} page${page > 1 ? "s" : ""}…`, ""); prog("#progress", st.mode === "next" ? page / max : null);
    if (st.mode !== "next" && st.rows.length <= before) { if (++stale >= 2) { status("No new rows appeared, so Kutipat stopped."); break; } } else stale = 0;
  }
  st.crawling = false; $("#crawl").hidden = false; $("#stop").hidden = true; prog("#progress"); render(); if (st.endedNaturally || !/stopped|Couldn’t|Stopping/.test($("#status").textContent)) status(`Done: ${output().rows.length} rows from ${page} page${page > 1 ? "s" : ""}${st.endedNaturally ? ", up to the last page" : ""}.`, "ok"); st.run.end = $("#status").textContent; st.run.pages = page;
};
$("#stop").onclick = () => { st.crawling = false; status("Stopping after this page…"); };

/* ---------- export ---------- */
const fname = ext => `${(st.host || "data").replace(/[^\w.-]+/g, "-")}-${new Date().toISOString().slice(0, 10)}.${ext}`;
function save(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
const sha256 = async blob => [...new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))].map(b => b.toString(16).padStart(2, "0")).join("");
// Each exported file is fingerprinted, so the run file can show later that a file has not changed.
async function saveData(blob, name, rows, list = st.files ||= []) { save(blob, name); list.push({ file: name, rows, bytes: blob.size, sha256: await sha256(blob), exportedAt: new Date().toISOString() }); }
const csvText = (names, rows) => "\ufeff" + [names, ...rows].map(r => r.map(csvCell).join(",")).join("\r\n");
const objects = (names, rows) => JSON.stringify(rows.map(r => Object.fromEntries(names.map((n, i) => [n, r[i]]))), null, 2);
const sheet = (names, rows, title) => XlsxLite.build(names, rows.map(r => r.map(guardCell)), title);
const exported = () => { const { cols, rows } = output(true); return [cols.map(c => c.name), rows]; };
$("#csv").onclick = () => { const [n, r] = exported(); return saveData(new Blob([csvText(n, r)], { type: "text/csv" }), fname("csv"), r.length); };
$("#json").onclick = () => { const [n, r] = exported(); return saveData(new Blob([objects(n, r)], { type: "application/json" }), fname("json"), r.length); };
$("#xlsx").onclick = () => { const [n, r] = exported(); return saveData(sheet(n, r, st.host || "Data"), fname("xlsx"), r.length); };
$("#copy").onclick = async () => { const [n, r] = exported(); await navigator.clipboard.writeText([n, ...r].map(x => x.map(tsvCell).join("\t")).join("\n")); status("Copied. Paste into Google Sheets or Excel."); };
// The run file: how the data was collected, in one JSON file to keep beside it.
$("#runFile").onclick = () => { if (!st.files?.length) return status("Export the data first, then the run file can carry its fingerprint.", "warn"); const { cols, rows, left } = output(true), pages = {};
  st.rows.forEach(r => { const s = source.get(r); if (s) (pages[s.page] ||= { page: s.page, readAt: s.at, rows: 0 }).rows++; });
  save(new Blob([JSON.stringify({ tool: "Kutipat", version: VERSION, madeAt: new Date().toISOString(), browser: navigator.userAgent, files: st.files, data: st.key, columns: cols.map(c => c.name), rowsRead: st.rows.length, rowsExported: rows.length,
    settings: { removeDuplicates: $("#dedupe").checked, cleanNumbers: $("#clean").checked, decimalMark: $("#decimal").value || "decided per column", sourceColumns: $("#trail").checked, morePages: st.run ? { mode: st.mode, mostPages: +$("#maxPages").value, waitSeconds: +$("#delay").value } : null },
    numbersLeftAsShown: left, pages: Object.values(pages), robotsTxt: st.run?.advice || {}, morePages: st.run ? { started: st.run.started, pages: st.run.pages, result: st.run.end } : null }, null, 2)], { type: "application/json" }), fname("run.json")); };

/* ---------- saved setups (on this device only) ---------- */
async function saveRecipe() { if (!$("#remember").checked || !st.host || !st.key) return; const { recipes = {} } = await chrome.storage.local.get("recipes"); recipes[st.host] = { key: st.key, cols: st.cols.map(({ key, name, on }) => ({ key, name, on })), mode: st.mode, btn: st.btn, saved: Date.now() }; await chrome.storage.local.set({ recipes }); }
$("#remember").onchange = async () => { if (!$("#remember").checked) { const { recipes = {} } = await chrome.storage.local.get("recipes"); delete recipes[st.host]; await chrome.storage.local.set({ recipes }); status("This site’s saved setup was removed."); } else saveRecipe(); };
async function offerRecipe() {
  await tab(); const { recipes = {} } = await chrome.storage.local.get("recipes"), r = recipes[st.host]; if (!r) return;
  const n = $("#saved"); n.hidden = false; n.innerHTML = `Saved setup for ${st.host}. <button class="btn" id="useSaved">Use it</button>`;
  $("#useSaved").onclick = async function useIt() { let d; try { d = await run("relocate", r.key); } catch (e) { return explainAccess(e, useIt); } if (!d) return status("The saved setup doesn’t match this page. Use Find data instead."); st.cols = r.cols.map(c => ({ ...c })); load(d); st.mode = r.mode; $$("[data-mode]").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.mode === r.mode))); setBtn(r.btn); n.hidden = true; status("Saved setup applied."); };
}
$("#find").onclick = find; $("#prev").onclick = () => show(st.ci - 1); $("#next").onclick = () => show(st.ci + 1);
$("#pick").onclick = async function pickIt() { status("Click one item on the page…"); let r; try { r = await run("pick", "items"); } catch (e) { return explainAccess(e, pickIt); } if (!r) return status(""); if (r.error) return status(r.error); st.cands = await run("detect").catch(() => []); const d = await run("extract", 0); load(d); status(`Picked: ${r.rows} items.`); setBtn(await run("findNext")); };
chrome.tabs.onActivated.addListener(async ({ tabId }) => { if (st.crawling || new URLSearchParams(location.search).get("tab")) return; try { if ((await chrome.tabs.get(tabId)).url?.startsWith(chrome.runtime.getURL(""))) return; } catch {} st.tabId = tabId; st.cols = []; st.rows = []; ["#sData", "#sPages", "#sExport", "#candRow"].forEach(s => $(s).hidden = true); $("#empty").hidden = false; status(""); tab().then(offerRecipe); });
offerRecipe();

/* ---------- Saving a page or lesson (academic testing) ----------
   Everything comes from what the browser already has access to: the tab's pages and the files they load. Cookies are
   sent as your browser would send them, so content behind your own login can be saved, but no access control is
   bypassed. Chrome requires each permission request to come straight from a click, so frames from other sites get
   their own Allow button. */
let pendingSave = null;
const originOf = u => { try { return new URL(u).origin; } catch { return ""; } };
const has = async o => { try { return await chrome.permissions.contains({ origins: [o + "/*"] }); } catch { return false; } };

