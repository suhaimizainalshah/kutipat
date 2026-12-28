/* Kutipat rules: numbers, spreadsheet safety, column names, robots.txt and sitemap rows. Pure functions, no page or network
   access, so the panel and the tests use the same code. */
(root => {
const GROUPED = { ",": /^\d{1,3}(,\d{3})+$|^\d{1,2}(,\d{2})+,\d{3}$/, ".": /^\d{1,3}(\.\d{3})+$/, " ": /^\d{1,3}( \d{3})+$/ };
const CUR = "(?:US\\$|S\\$|A\\$|C\\$|HK\\$|NT\\$|[$€£¥₹₱฿₫₩]|RM|Rp\\.?|USD|SGD|MYR|IDR|EUR|GBP|AUD|INR|THB|PHP|VND|JPY|CNY)";
const SHAPE = new RegExp(`^(-?)\\s?${CUR}?\\s?(-?)(\\d[\\d,. ]*?)\\s?(?:${CUR}|%)?$`, "i");
/* Reads a number only when there is one possible meaning. style is "." or "," for the decimal mark, or "" for not known.
   Returns { n } or { why }: "unclear" (needs a decimal mark to be chosen) or "text" (not a plain number, left alone). */
function readNumber(v, style = "") {
  if (typeof v === "number") return { n: v };
  const m = String(v ?? "").replace(/[\u00a0\u202f\u2009]/g, " ").trim().match(SHAPE); if (!m || (m[1] && m[2])) return { why: "text" };
  const s = m[3], make = (int, dec) => { const i = int.replace(/[,. ]/g, "");
    if ((i.length > 1 && i[0] === "0") || (i + dec).length > 15) return { why: "text" };           // ids: leading zeros or too long to hold exactly
    return { n: Number((m[1] || m[2]) + i + (dec ? "." + dec : "")), mark: null }; };
  const grouped = (x, sep) => /^\d+$/.test(x) || GROUPED[sep].test(x), split = d => { const k = s.lastIndexOf(d); return [s.slice(0, k), s.slice(k + 1)]; };
  if (/^\d+$/.test(s)) return make(s, "");
  const seps = [...new Set(s.replace(/\d/g, ""))];
  if (seps.length === 1 && seps[0] === " ") return grouped(s, " ") ? make(s, "") : { why: "text" };
  if (seps.length > 2) return { why: "text" };
  const dec = d => { const [int, frac] = split(d), other = seps.find(x => x !== d); if (!/^\d+$/.test(frac) || int.includes(d) || !(other ? GROUPED[other].test(int) : /^\d+$/.test(int))) return { why: "text" }; return { ...make(int, frac), mark: d }; };
  if (seps.length === 2) { const last = [...s].reverse().find(c => /\D/.test(c)); if (last === " ") return { why: "text" }; if (style && last !== style) return { why: "text" }; return dec(last); }
  const d = seps[0], count = s.split(d).length - 1, group = GROUPED[d].test(s);
  if (count > 1) return group && style !== d ? { ...make(s, ""), mark: d === "." ? "," : "." } : { why: "text" };
  if (style) return style === d ? dec(d) : group ? make(s, "") : { why: "text" };
  if (group && !s.startsWith("0")) return { why: "unclear" };                                       // 1.234 or 1,234: a thousand, or one and a bit?
  return dec(d);
}
/* The decimal mark a column uses, from its clear values. "" when there is no clear value, or when they disagree. */
function decimalMark(values) { const seen = new Set(values.map(v => readNumber(v).mark).filter(Boolean)); return seen.size === 1 ? [...seen][0] : ""; }
/* A plain number, as a spreadsheet should store it. Anything else stays text, exactly as it was. */
function plainNumber(v) { const t = String(v ?? "").trim(); return /^-?(0|[1-9]\d*)(\.\d+)?$/.test(t) && t.replace(/\D/g, "").length <= 15 ? Number(t) : null; }
/* Text that a spreadsheet could run as a formula gets an apostrophe. Plain numbers such as -5 are left alone. */
function guard(v) { if (typeof v === "number") return v; const s = String(v ?? ""); return /^[\s\u00a0]*[=+\-@＝＋－＠]/.test(s) && plainNumber(s) === null ? "'" + s : s; }
const sheetCell = v => { const n = typeof v === "number" ? v : plainNumber(v); return n === null ? guard(v) : n; };
const csvCell = v => { const s = String(guard(v)); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const tsvCell = v => String(guard(String(v ?? "").replace(/[\t\n\r]+/g, " ")));
/* Score, Score -> Score, Score (2) */
function uniqueNames(names, taken = []) { const used = new Set(taken); return names.map(n => { let k = n, i = 2; while (used.has(k)) k = `${n} (${i++})`; used.add(k); return k; }); }

/* ---------- tables with merged cells ----------
   A cell that spans rows or columns is repeated in each place it covers, so values stay under their own heading. */
function tableGrid(t) {
  const grid = new Map(), sections = new Map(); for (const r of t.rows) { const p = r.parentElement; if (!sections.has(p)) sections.set(p, []); sections.get(p).push(r); }
  for (const rows of sections.values()) { const out = rows.map(() => []);
    rows.forEach((r, i) => { let k = 0; for (const c of r.cells) { while (out[i][k]) k++; const w = Math.min(1000, c.colSpan || 1), h = c.rowSpan === 0 ? rows.length - i : Math.min(c.rowSpan || 1, rows.length - i);
      for (let y = i; y < i + h; y++) for (let x = k; x < k + w; x++) out[y][x] ||= c; k += w; } });
    rows.forEach((r, i) => grid.set(r, Array.from(out[i], c => c || null))); }
  return grid;
}
const wide = cells => new Set(cells.filter(Boolean)).size >= 2; // a caption row, one cell across the whole table, isn't data
function tableData(t, txt) {
  const grid = tableGrid(t), all = [...t.rows], th = c => c?.tagName === "TH"; let head = t.tHead ? [...t.tHead.rows] : [];
  if (!head.length) for (const r of all) { if (grid.get(r).length && grid.get(r).every(th)) head.push(r); else break; }
  if (!head.length && all[0] && wide(grid.get(all[0])) && grid.get(all[0]).slice(1).every(th)) head = [all[0]];
  const isHead = new Set(head), rows = all.filter(r => !isHead.has(r) && wide(grid.get(r)) && !grid.get(r).every(th)), width = Math.max(0, ...rows.map(r => grid.get(r).length));
  const names = uniqueNames(Array.from({ length: width }, (_, k) => [...new Set(head.filter(r => new Set(grid.get(r)).size > 1 || width === 1).map(r => grid.get(r)[k]).filter(Boolean))].map(txt).filter(Boolean).join(" ") || `Column ${k + 1}`));
  return { grid, names, rows, width };
}

/* ---------- robots.txt, following RFC 9309 ---------- */
const norm = p => p.replace(/%[0-9a-f]{2}/gi, h => { const c = String.fromCharCode(parseInt(h.slice(1), 16)); return /[A-Za-z0-9._~-]/.test(c) ? c : h.toUpperCase(); }).replace(/[^\x21-\x7e]/g, c => { try { return encodeURIComponent(c); } catch { return c; } });
function matches(rule, path) { // * is any run of characters, $ at the end anchors; two pointers, so a long rule can't stall
  const end = rule.endsWith("$"), r = end ? rule.slice(0, -1) : rule + "*"; let i = 0, j = 0, star = -1, back = 0;
  while (j < path.length) { if (r[i] === "*") { star = i++; back = j; } else if (i < r.length && r[i] === path[j]) { i++; j++; } else if (star >= 0) { i = star + 1; j = ++back; } else return false; }
  while (r[i] === "*") i++; return i === r.length;
}
function robotsRules(text, agent = "kutipat") {
  const groups = []; let g = null, open = false;
  for (const raw of String(text).slice(0, 512000).replace(/^\ufeff/, "").split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*/, ""), k = line.indexOf(":"); if (k < 0) continue; const key = line.slice(0, k).trim().toLowerCase(), val = line.slice(k + 1).trim();
    if (key === "user-agent") { if (!open) { g = { agents: [], rules: [] }; groups.push(g); open = true; } g.agents.push((val.match(/^[a-z_-]+|^\*/i) || [""])[0].toLowerCase()); }
    else if (key === "allow" || key === "disallow") { open = false; if (g && val) g.rules.push({ allow: key === "allow", path: norm(val), shown: val }); }
  }
  const mine = groups.filter(x => x.agents.includes(agent)), rules = (mine.length ? mine : groups.filter(x => x.agents.includes("*"))).flatMap(x => x.rules);
  return url => { const u = new URL(url), path = norm(u.pathname + u.search); if (u.pathname === "/robots.txt") return { ok: true };
    let best = null; for (const r of rules) if (matches(r.path, path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
    return { ok: !best || best.allow, rule: best?.shown }; };
}
/* Fetches one site's robots.txt. No file (4xx) means everything may be read. A server or network error means nothing may be. */
async function robotsFor(origin, get = fetch) {
  try { const r = await get(origin + "/robots.txt", { credentials: "omit", cache: "no-cache" }), text = r.status < 400 ? await r.text() : "";
    if (r.status >= 500) return { state: `server error ${r.status}`, text: "", check: () => ({ ok: false, unread: true }) };
    return r.status >= 400 ? { state: `none (${r.status})`, text: "", check: () => ({ ok: true }) } : { state: "read", text, check: robotsRules(text) };
  } catch (e) { return { state: "could not be reached", text: "", check: () => ({ ok: false, unread: true }) }; }
}

/* ---------- sitemap rows ----------
   A group holds what was read for one link (or for the start pages). A row that points at a group is filled in from it. If the
   group has nothing, the row is still there, with the reason. */
const newGroup = () => ({ parts: [], why: "" });
function flatten(group, base = {}, out = [], limit = 200000, depth = 0) {
  for (const p of group.parts) for (const r of p.rows) {
    if (out.length >= limit) { out.cut = true; return out; } const fields = { ...base, ...r.fields }, src = { page: p.page, at: p.at };
    if (!r.links.length || depth > 20) { out.push({ fields, status: "Complete", src }); continue; }
    for (const g of r.links) { if (g.parts.some(x => x.rows.length)) flatten(g, fields, out, limit, depth + 1); else out.push({ fields, status: g.why || "No details found on the linked page", src }); }
  }
  return out;
}
root.KutipatRules = { tableGrid, tableData, readNumber, decimalMark, plainNumber, guard, sheetCell, csvCell, tsvCell, uniqueNames, robotsRules, robotsFor, newGroup, flatten };
})(globalThis);
