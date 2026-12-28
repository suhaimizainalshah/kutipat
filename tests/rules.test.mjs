// Run: node --test tests/
import test from "node:test"; import assert from "node:assert/strict"; import "../rules.js";
const K = globalThis.KutipatRules, num = (v, s) => { const r = K.readNumber(v, s); return r.n ?? r.why; };
test("numbers: clear values are read, everything else is left alone", () => {
  for (const [v, want] of [["12,5", 12.5], ["1.234.567", 1234567], ["1,234,567.89", 1234567.89], ["1.299,00", 1299], ["S$1,299.00", 1299], ["RM 45", 45], ["12,34,567", 1234567], ["1 234 567", 1234567], ["1\u00a0234,5", 1234.5], ["-5", -5], ["-$5.20", -5.2], ["45%", 45], ["0,125", .125], ["0.125", .125], ["€ 9,99", 9.99], ["9,99 €", 9.99],
    ["1,234", "unclear"], ["1.234", "unclear"], ["2M", "text"], ["1.5k", "text"], ["10-20", "text"], ["(50)", "text"], ["00123", "text"], ["12345678901234567890", "text"], ["1.2.3", "text"], ["12,3456,7", "text"], ["Post 1", "text"], ["", "text"], ["--5", "text"], ["2026-12-28", "text"]]) assert.equal(num(v), want, v);
});
test("numbers: a chosen decimal mark settles unclear values and never bends clear ones", () => {
  assert.equal(num("1,234", "."), 1234); assert.equal(num("1,234", ","), 1.234); assert.equal(num("1.234", ","), 1234); assert.equal(num("1.234", "."), 1.234); assert.equal(num("12,5", "."), "text"); assert.equal(num("1.299,00", "."), "text"); assert.equal(num("1.234.567", "."), "text");
});
test("numbers: a column's own clear values decide", () => {
  assert.equal(K.decimalMark(["1,234", "56.7"]), "."); assert.equal(K.decimalMark(["1.234", "5,5"]), ","); assert.equal(K.decimalMark(["1,234", "2,345"]), ""); assert.equal(K.decimalMark(["5,5", "5.5"]), "");
});
test("spreadsheets: numbers stay numbers, ids and formulas stay text", () => {
  assert.equal(K.csvCell("-5"), "-5"); assert.equal(K.csvCell(-12.5), "-12.5"); assert.equal(K.csvCell("=1+1"), "'=1+1"); assert.equal(K.csvCell(' =HYPERLINK("a","b")'), `"' =HYPERLINK(""a"",""b"")"`); assert.equal(K.csvCell("+65 1234"), "'+65 1234"); assert.equal(K.csvCell("-5+cmd"), "'-5+cmd"); assert.equal(K.csvCell("a\rb"), '"a\rb"');
  assert.equal(K.tsvCell("=1+1"), "'=1+1"); assert.equal(K.tsvCell("\t=1"), "' =1"); assert.equal(K.sheetCell("00123"), "00123"); assert.equal(K.sheetCell("12345678901234567890"), "12345678901234567890"); assert.equal(K.sheetCell("42"), 42); assert.equal(K.sheetCell("@x"), "'@x");
});
test("names: repeats are numbered", () => { assert.deepEqual(K.uniqueNames(["Score", "Score", "Score (2)", "Page"], ["Page"]), ["Score", "Score (2)", "Score (2) (2)", "Page (2)"]); });
test("robots.txt: RFC 9309 matching", () => {
  const ok = (t, u) => K.robotsRules(t)("https://e.org" + u).ok, S = "User-agent: *\n";
  assert.ok(ok(S + "Disallow: /*?sort=", "/reports")); assert.ok(!ok(S + "Disallow: /*?sort=", "/reports?sort=a"));
  assert.ok(!ok("User-agent: *\nUser-agent: Foo\nDisallow: /private", "/private/a")); assert.ok(!ok("User-agent: * # all\nDisallow: /private # no", "/private/a"));
  assert.ok(ok(S + "Disallow: /a\nAllow: /a/open", "/a/open")); assert.ok(!ok(S + "Disallow: /a\nAllow: /a/open", "/a/shut")); assert.ok(!ok(S + "Disallow: /search?q=", "/search?q=1"));
  assert.ok(ok(S + "Allow: /p\nDisallow: /p", "/p")); assert.ok(!ok(S + "Disallow: /*.pdf$", "/x/y.pdf")); assert.ok(ok(S + "Disallow: /*.pdf$", "/x/y.pdf?z")); assert.ok(ok(S + "Disallow:", "/x"));
  assert.ok(ok("User-agent: *\nDisallow: /\n\nUser-agent: Kutipat\nAllow: /", "/x")); assert.ok(!ok("User-agent: *\nDisallow: /a\n\nUser-agent: b\nDisallow: /c\n\nUser-agent: *\nDisallow: /d", "/d")); assert.ok(ok("User-agent: *\nDisallow: /a\n\nUser-agent: b\nDisallow: /c", "/c"));
  assert.ok(!ok(S + "Disallow: /caf%C3%A9", "/café")); assert.ok(!ok(S + "Disallow: /~joe", "/%7Ejoe")); assert.ok(ok(S + "Disallow: /", "/robots.txt"));
  const t0 = Date.now(); ok(S + "Disallow: /" + "*a".repeat(2000) + "b", "/" + "a".repeat(4000)); assert.ok(Date.now() - t0 < 2000);
});
test("robots.txt: a missing file allows, a server or network error stops", async () => {
  const f = s => async () => ({ status: s, text: async () => "User-agent: *\nDisallow: /x" });
  assert.ok((await K.robotsFor("https://e.org", f(404))).check("https://e.org/x").ok); assert.ok(!(await K.robotsFor("https://e.org", f(503))).check("https://e.org/a").ok); assert.ok(!(await K.robotsFor("https://e.org", async () => { throw new Error("x"); })).check("https://e.org/a").ok); assert.ok(!(await K.robotsFor("https://e.org", f(200))).check("https://e.org/x").ok);
});
