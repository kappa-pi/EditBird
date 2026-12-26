/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/vendor/purify.min.js";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/sanitize.js";
import "../../src/engine/mention.js";
import { calibrate, limitOf } from "./calibrate.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const { match, rank, html, shorten, mentionsIn, recipientsAfterDelete } = CS.mention;
const element = (source) => {
  const doc = new window.DOMParser().parseFromString(source, "text/html");
  return doc.body.firstElementChild;
};

// "|" marks the caret.
const at = (marked) => match(marked.replace("|", ""), marked.indexOf("|"));

test("match: an @ at the start of a word starts a mention", () => {
  const cases = [
    ["@|", "", 0],
    ["@Sam|", "Sam", 0],
    ["Hello @sam|", "sam", 6],
    ["Hello\u00a0@sam|", "sam", 6],
    ["(@sam|)", "sam", 1],
    ["[@sam|", "sam", 1],
    ["a\n@sam|", "sam", 2],
    ["@Γιώργ|", "Γιώργ", 0],
    ["Γεια @Ελέ| να", "Ελέ", 5],
    ["@Sam Sam|", "Sam Sam", 0],
    ["@Maria\u00a0del Mar|", "Maria del Mar", 0],
    ["@Sam |", "Sam ", 0],
    ["@O'Test-Demo j.|", "O'Test-Demo j.", 0],
    ["@Sa|m", "Sa", 0],
    ["x@example.com @z|", "z", 14],
    ["@Jose\u0301|", "Jose\u0301", 0],
  ];
  for (const [marked, query, start] of cases) {
    assert.deepEqual(at(marked), { query, start }, marked);
  }
});

test("match: after punctuation and opening quotation marks too", () => {
  for (const before of ["Γεια,", "Γεια:", "cc;", "x–", "x—", "“", "„", "‘", "«", "\"", "'", "-", "(\"",
    "Hello \"", "Hello,\"", "a@example.com,", "10:"]) {
    assert.deepEqual(at(`${before}@Νίκ|`), { query: "Νίκ", start: before.length }, before);
  }
  for (const before of ["\"x\"", "x'", "x-", "5\"", "a.", "a/", "https://example.com/a,",
    "see https://example.com/a;b:", "www.example.com/a,", "mailto:", "x”", "x>", "x!"]) {
    assert.equal(at(`${before}@Νίκ|`), null, before);
  }
  // long runs take no time
  const start = performance.now();
  for (const run of ["\"", ",", "@", "a,"]) at(`${run.repeat(5e5)}@a|`);
  assert.ok(performance.now() - start < 2000);
});

test("match: inside an address, a link or plain words there is none", () => {
  for (const marked of ["sam@exam|", "σαμ@παρ|", "http://example.com/@sam|", "mailto:@sam|",
    "a.@sam|", "@@sam|", "@sam@|x.org y|", "\"x\"@sam|", "@ |", "@ sam|", "@sam  t|",
    "@one two three four|", "@sam, |", "@sam\nx|", "no sign|", "|@sam", "@.|", "@<b>|",
    `@${"a".repeat(61)}|`]) {
    assert.equal(at(marked), null, marked);
  }
  assert.equal(match("@a", 9), null);
  assert.equal(match("@a", undefined), null);
  assert.equal(match(null, 1), null);
});

const person = (firstName, lastName, email, name = `${firstName} ${lastName}`) =>
  ({ name, firstName, lastName, email });
const PEOPLE = [
  person("Γιώργος", "Παπαδοκιμής", "gp@example.com"),
  person("Ελένη", "Γεωργίου", "eleni@example.com"),
  person("Νίκος", "Δοκιμαστής", "nikos@example.org"),
  person("Sam", "Sample", "sam@example.com"),
  person("Robin", "Demo", "samuel.r@example.com"),
  person("Alex", "Balsam", "alex@example.com"),
  person("", "", "info@example.net", ""),
];
const emails = (list) => list.map((c) => c.email);

test("rank: names first, then the address, then inside", () => {
  assert.deepEqual(emails(rank(PEOPLE, "sam")),
    ["sam@example.com", "samuel.r@example.com", "alex@example.com"]);
  assert.deepEqual(emails(rank(PEOPLE, "demo")), ["samuel.r@example.com"]);
  assert.deepEqual(emails(rank(PEOPLE, "info")), ["info@example.net"]);
  assert.deepEqual(rank(PEOPLE, "zzz"), []);
  assert.equal(rank(PEOPLE, "sam")[0], PEOPLE[3]);
});

test("rank: accents, case and the final sigma do not matter", () => {
  for (const query of ["γιωργ", "ΓΙΩΡΓ", "Γιώργος", "γιωργοσ", "ΓΙΏΡΓΟΣ Π", "παπαδοκιμησ",
    "Παπ Γιω", "γιωργος παπ"]) {
    assert.equal(rank(PEOPLE, query)[0]?.email, "gp@example.com", query);
  }
  // "γεωργ" starts Eleni's last name; "ργ" is inside both
  assert.deepEqual(emails(rank(PEOPLE, "γεωργ")), ["eleni@example.com"]);
  assert.deepEqual(emails(rank(PEOPLE, "ργ")), ["gp@example.com", "eleni@example.com"]);
  assert.equal(rank(PEOPLE, "Jose\u0301").length, 0);
  assert.equal(rank([person("José", "Test", "j@example.com")], "jose").length, 1);
});

test("rank: Latin letters find a Greek name and Greek letters a Latin one", () => {
  const people = [person("Γιώργος", "Παπαδοκίμης", "a@example.com"), person("Ευαγγελία", "Μπάμπη", "b@example.com"),
    person("Alexis", "Sample", "c@example.com"), person("Yannis", "Testou", "d@example.com"),
    person("Χαρά", "Ξένου", "e@example.com")];
  for (const [query, email] of [["giorg", "a"], ["Giorgos Pap", "a"], ["yiorgos", "a"], ["papadokimis", "a"],
    ["evangelia", "b"], ["babi", "b"], ["mpampi", "b"], ["αλέξ", "c"], ["Αλεξης", "c"], ["γιάννη", "d"], ["τέστου", "d"],
    ["chara", "e"], ["xara", "e"], ["xenou", "e"], ["ksenou", "e"]]) {
    assert.equal(rank(people, query)[0]?.email, email === null ? undefined : `${email}@example.com`, query);
  }
  // a match as typed stands before one in the other letters
  const both = [person("Γιώργος", "Α", "g@example.com"), person("Test", "Giorgos", "t@example.com")];
  assert.deepEqual(emails(rank(both, "giorg")), ["t@example.com", "g@example.com"]);
  // signs of both scripts, or of neither, are searched as typed
  assert.equal(rank(people, "giorγ").length, 0);
});

test("rank: how a contact matches comes first, recent use only among equals", () => {
  const list = [
    person("Tom", "Baker", "tom.omar@example.com"), // inside the address
    person("Tamar", "Test", "tt@example.com"), // inside the name
    person("Robin", "Demo", "mark@example.com"), // the address starts so
    person("Alex", "Marsh", "alex@example.com"), // a later word of the name
    person("Maria", "Sample", "ms@example.com"), person("Mara", "Demo", "md@example.com"), // the name
  ];
  const byMatch = ["md@example.com", "ms@example.com", "alex@example.com", "mark@example.com",
    "tt@example.com", "tom.omar@example.com"];
  assert.deepEqual(emails(rank(list, "mar")), byMatch);
  assert.deepEqual(emails(rank(list, "mar", { recent: ["tom.omar@example.com"] })), byMatch);
  assert.deepEqual(emails(rank(list, "mar", { recent: ["tom.omar@example.com", "ms@example.com"] })),
    ["ms@example.com", "md@example.com", ...byMatch.slice(2)]);
});

test("rank: letters without an accent mark and apostrophes", () => {
  const list = [person("Łukasz", "Demo", "a@example.com"), person("Søren", "Test", "b@example.com"),
    person("Seán", "O'Sample", "c@example.com"), person("Zoë", "d’Example", "d@example.com"),
    person("Đorđe", "Weiß", "e@example.com"), person("Ægir", "Müller", "f@example.com")];
  for (const [query, email] of [["lukasz", "a@example.com"], ["ŁUK", "a@example.com"],
    ["soren", "b@example.com"], ["osample", "c@example.com"], ["o'sam", "c@example.com"],
    ["O’Sam", "c@example.com"], ["sample", "c@example.com"], ["dexa", "d@example.com"],
    ["d'exa", "d@example.com"], ["dorde weiss", "e@example.com"], ["aegir", "f@example.com"],
    ["muller", "f@example.com"]]) {
    assert.deepEqual(emails(rank(list, query)).slice(0, 1), [email], query);
  }
  assert.deepEqual(rank(list, "mueller"), []);
  assert.deepEqual(rank(list, "'"), [], "signs only");
});

// Values no caller should give, and broken stored data.
const ODD = [null, undefined, "", "sam@example.com", 0, 5, NaN, true, [], [null, 5, {}], {}, { length: 2 },
  Object.create(null), Symbol("s"), 1n, () => 1, { toString() { throw new Error("no"); } }, new Map()];

test("rank: broken contacts, queries and options give a list, never an exception", () => {
  for (const value of ODD) {
    assert.ok(Array.isArray(rank(value, "sam")));
    assert.ok(Array.isArray(rank(PEOPLE, value)));
    assert.equal(rank(PEOPLE, "sam", value).length, 3);
    assert.equal(rank(PEOPLE, "sam", { recent: value, limit: value }).length, 3);
    assert.equal(rank(PEOPLE, "sam", { recent: [value] }).length, 3);
    const odd = { name: value, firstName: value, lastName: value, email: value };
    assert.equal(rank([...PEOPLE, value, odd], "robin")[0], PEOPLE[4]);
    assert.equal(rank([{ ...odd, email: "x@example.com" }], "x@").length, 1);
  }
  assert.deepEqual(rank(PEOPLE, "s".repeat(61)), []);
  // a name of accent marks without end: only its beginning is searched
  const start = performance.now();
  const marks = person("Sam" + "\u0301\u0323".repeat(150000), "", "m@example.com");
  assert.equal(rank([marks], "sam")[0], marks);
  assert.ok(performance.now() - start < 2000);
});

test("rank: a long list of recent addresses does not slow it down", () => {
  const many = Array.from({ length: 20000 }, (_, i) => person("Sam", `No${i}`, `s${i}@example.com`));
  const recent = Array.from({ length: 100000 }, (_, i) => `r${i}@example.com`).concat("s777@example.com");
  const start = performance.now();
  assert.equal(rank(many, "sam", { recent })[0].email, "s777@example.com");
  assert.ok(performance.now() - start < 2000);
});

test("rank: one line per address, a limit", () => {
  const recent = ["Alex@Example.com", "eleni@example.com", "samuel.r@example.com"];
  assert.deepEqual(emails(rank(PEOPLE, "sam", { recent })),
    ["sam@example.com", "samuel.r@example.com", "alex@example.com"]);
  // an empty query lists everybody; the order of the rest follows the reader's alphabet
  assert.deepEqual(emails(rank(PEOPLE, "", { recent, limit: 3 })),
    ["alex@example.com", "eleni@example.com", "samuel.r@example.com"]);
  assert.equal(rank(PEOPLE, "").length, PEOPLE.length);
  const twice = [PEOPLE[3], { name: "Sam S.", email: "SAM@example.com" }, { name: "Sam" }, null];
  assert.equal(rank(twice, "sam").length, 1);
  const many = Array.from({ length: 20 }, (_, i) => person("Sam", `No${i}`, `s${i}@example.com`));
  assert.equal(rank(many, "sam").length, 8);
});

test("html: a mailto link with the name, safe for mail", () => {
  const link = html(PEOPLE[3]);
  assert.equal(link, "<a href=\"mailto:sam@example.com\">@Sam Sample</a>");
  assert.equal(html(PEOPLE[3], { form: "first" }), "<a href=\"mailto:sam@example.com\">@Sam</a>");
  assert.equal(html(PEOPLE[0], { form: "first" }), "<a href=\"mailto:gp@example.com\">@Γιώργος</a>");
  assert.equal(html(PEOPLE[6]), "<a href=\"mailto:info@example.net\">@info@example.net</a>");
  assert.deepEqual(CS.out.lintHtml(link, { window }), []);
  assert.equal(CS.sanitize.clean(link, { window }).html, link);
});

test("html: a name of spaces or control characters falls through to the next one", () => {
  const email = "x@example.com";
  const name = (contact, opts) => element(html({ email, ...contact }, opts)).textContent;
  assert.equal(name({ name: "  ", firstName: "Άννα", lastName: "Demo" }), "@Άννα Demo");
  assert.equal(name({ name: "\u0000\n", firstName: " ", lastName: "\u202e" }), "@x@example.com");
  assert.equal(name({ name: [], firstName: {}, lastName: "Demo" }), "@Demo");
  assert.equal(name({ name: "Μαρία Demo", firstName: "Μα\nρία\u0000\u0007" }, { form: "first" }), "@Μα ρία");
  assert.equal(name({ name: "Sam Demo", firstName: " \n" }, { form: "first" }), "@Sam");
  assert.equal(name({ name: "Sam\u202e Demo\u2066" }), "@Sam Demo");
});

test("html: hostile names and addresses", () => {
  for (const name of ["<img src=x onerror=alert(1)>", "\"><script>alert(1)</script>",
    "</a><a href=javascript:alert(1)>x", "a & b 'c'"]) {
    const link = element(html({ name, email: "x@example.com" }));
    assert.equal(link.textContent, `@${name}`);
    assert.equal(link.children.length, 0);
    assert.deepEqual([...link.attributes].map((a) => a.name), ["href"]);
  }
  for (const email of ["", "none", "a b@example.com", "x@example.com?subject=hi",
    "x@example.com&bcc=y", "a@b@example.com", "x@example.com>", "javascript:alert(1)", "a\"@example.com"]) {
    assert.equal(html({ name: "X", email }), null, email);
  }
  assert.equal(element(html({ name: "X", email: "a?b=c#d%e@example.com" })).getAttribute("href"),
    "mailto:a%3Fb%3Dc%23d%25e@example.com");
  assert.ok(html({ name: "X", email: "a+b\ud800@example.com" }).startsWith("<a href=\"mailto:a+b%"));
});

test("shorten: the full name is cut to the first name", () => {
  const short = (text, opts) => shorten(element(`<a href="mailto:s@example.com">${text}</a>`), opts);
  const to = (name) => `<a href="mailto:s@example.com">@${name}</a>`;
  assert.equal(short("@Sam Sample"), to("Sam"));
  assert.equal(short("@Γιώργος\u00a0Παπαδοκιμής"), to("Γιώργος"));
  assert.equal(short("@Παπαδοκιμής, Γιώργος"), to("Γιώργος"));
  assert.equal(short("@Dr. Sam Sample"), to("Sam"));
  assert.equal(short("@Sam Sample, PhD"), to("Sam"));
  assert.equal(short("@Mary Ann Test", { firstName: "Mary Ann" }), to("Mary Ann"));
  assert.equal(short("@Mary Ann", { firstName: "Mary Ann" }), null);
  assert.equal(short("@Sam"), null);
  assert.equal(short("@info@example.net"), null);
  assert.equal(short("Sam Sample"), null, "an ordinary mail link");
  assert.equal(shorten(element("<a href=\"https://example.com/\">@Sam Sample</a>")), null);
  assert.equal(short("@&lt;b&gt; x"), to("&lt;b&gt;"));
});

test("shorten: a known first name is kept, whatever the order of the name", () => {
  const short = (text, opts) => shorten(element(`<a href="mailto:s@example.com">${text}</a>`), opts);
  const to = (name) => `<a href="mailto:s@example.com">@${name}</a>`;
  assert.equal(short("@Δοκιμαστική Μαρία", { firstName: "Μαρία" }), to("Μαρία"));
  assert.equal(short("@ΔΟΚΙΜΑΣΤΙΚΗ ΜΑΡΙΑ", { firstName: "Μαρία" }), to("Μαρία"));
  assert.equal(short("@Test Mary Ann", { firstName: " Mary\nAnn " }), to("Mary Ann"));
  assert.equal(short("@Test, Sam", { firstName: "Sam" }), to("Sam"));
  assert.equal(short("@Bob Sample", { firstName: "Robert" }), to("Robert"));
  assert.equal(short("@Bob", { firstName: "Robert" }), null, "never longer than it was");
  assert.equal(short("@Δοκιμαστική Μαρία", { firstName: " " }), to("Δοκιμαστική"), "not known");
});

test("the guess of a first name: families of several words, titles, what follows a name", () => {
  const first = (name) => element(html({ name, email: "x@example.com" }, { form: "first" })).textContent;
  for (const [name, expected] of [["van der Test, Jan", "Jan"], ["Test, Sam", "Sam"],
    ["Test, Dr Anna", "Anna"], ["Dr Anna Test", "Anna"], ["Δρ Άννα Demo", "Άννα"], ["κα Άννα Demo", "Άννα"],
    ["Prof Dr. Sam Test", "Sam"], ["Sam Test, PhD", "Sam"], ["Sam Test, Ph.D.", "Sam"], ["Sam Test, Jr.", "Sam"],
    ["Test, Sam, PhD", "Sam"], ["Dr", "Dr"], [",", ","], ["Sam,", "Sam"]]) {
    assert.equal(first(name), `@${expected}`, name);
  }
});

test("the guess of a first name: a comma behind a whole name", () => {
  const first = (name) => element(html({ name, email: "x@example.com" }, { form: "first" })).textContent;
  for (const [name, expected] of [["Sam Sample, Architect", "Sam"], ["Dr Sam Sample, Civil Engineer", "Sam"],
    ["Sam J. Sample, Partner", "Sam"], ["Γιώργος Παπαδοκιμής, Αρχιτέκτων", "Γιώργος"],
    ["Δρ Άννα Demo, Πολιτικός Μηχανικός", "Άννα"], ["Παπαδοκιμής, Γιώργος", "Γιώργος"],
    ["Sample, Sam", "Sam"], ["Dr Sample, Anna", "Anna"], ["Prof. Sample, Anna", "Anna"],
    ["van der Test, Jan", "Jan"], ["Van Demo, Anna", "Anna"], ["de la Test, Maria", "Maria"],
    ["Al Demo, Omar", "Omar"], ["Dr von Test, Jan", "Jan"], ["Jan van Test, Architect", "Jan"],
    ["Sam Sample, MBA", "Sam"], ["Sample Engineering, Athens Office", "Sample"],
    ["Sample Engineering Ltd", "Sample"], ["info@example.net", "info@example.net"]]) {
    assert.equal(first(name), `@${expected}`, name);
  }
  const link = element("<a href=\"mailto:s@example.com\">@Sam Sample, Architect</a>");
  assert.equal(shorten(link), "<a href=\"mailto:s@example.com\">@Sam</a>");
  assert.equal(element(html({ email: "info@example.net" }, { form: "first" })).textContent,
    "@info@example.net");
});

test("broken data gives nothing, never an exception", () => {
  const link = element("<a href=\"mailto:s@example.com\">@Sam Sample</a>");
  const added = [{ field: "to", entry: "s@example.com" }];
  const mentions = ["s@example.com"];
  for (const value of ODD) {
    assert.equal(match(value, 1), null);
    assert.equal(match("@a", value), null);
    assert.equal(html(value), null);
    if (value !== "sam@example.com") assert.equal(html({ name: "X", email: value }), null);
    assert.match(html(PEOPLE[3], value), /@Sam Sample</);
    assert.equal(shorten(value), null);
    assert.match(shorten(link, value), />@Sam</);
    assert.deepEqual(mentionsIn(value), []);
    assert.deepEqual(recipientsAfterDelete(value, value), []);
    assert.deepEqual(recipientsAfterDelete({ mentions, added: value }, { mentions: [], to: mentions }), []);
    assert.deepEqual(recipientsAfterDelete({ mentions: value, added }, { mentions: [], to: mentions }), []);
    assert.deepEqual(recipientsAfterDelete({ mentions, added: [value, ...added] }, { mentions: [], to: mentions }),
      added);
    for (const field of ["__proto__", "mentions", "constructor", value]) {
      assert.deepEqual(recipientsAfterDelete({ mentions, added: [{ field, entry: "s@example.com" }] },
        { mentions: [], to: mentions }), []);
    }
    // mentions that are not a list say nothing about what is gone
    if (!Array.isArray(value)) {
      assert.deepEqual(recipientsAfterDelete({ mentions, added }, { mentions: value, to: mentions }), []);
    }
  }
  for (const node of [link.firstChild, element("<span href=\"mailto:a@example.com\">@Sam Sample</span>"),
    element("<a>@Sam Sample</a>")]) assert.equal(shorten(node), null);
});

test("mentionsIn: the writer's own mentions only, the tree unchanged", () => {
  const body = element("<div><p><a href=\"mailto:Sam@example.com\">@Sam</a> and "
    + "<a href=\"mailto:%3F@example.com\">@Q</a> <a href=\"mailto:no@example.com\">plain</a>"
    + "<a href=\"mailto:%E0%A4%A@example.com\">@bad</a></p>"
    + "<blockquote type=\"cite\"><a href=\"mailto:old@example.com\">@Old</a></blockquote>"
    + "<div class=\"moz-signature\"><a href=\"mailto:me@example.com\">@me</a></div></div>");
  const before = body.outerHTML;
  assert.deepEqual(mentionsIn(body), ["sam@example.com", "?@example.com", "%e0%a4%a@example.com"]);
  assert.equal(body.outerHTML, before);
});

test("recipientsAfterDelete: only what a mention added, after its last mention is gone", () => {
  const sam = { field: "to", entry: "Sam Sample <Sam@example.com>" };
  const eleni = { field: "cc", entry: "eleni@example.com" };
  const before = { mentions: ["sam@example.com", "eleni@example.com", "own@example.com"],
    added: [sam, eleni] };
  const fields = { to: [sam.entry, "own@example.com"], cc: [eleni.entry] };
  const gone = (mentions, more) => recipientsAfterDelete(before, { ...fields, mentions, ...more });
  assert.deepEqual(gone([]), [sam, eleni]);
  assert.deepEqual(gone(["SAM@example.com"]), [eleni], "one mention of Sam is left");
  assert.deepEqual(gone([], { to: ["Sam <sam@example.com>"] }), [eleni], "the entry was changed");
  assert.deepEqual(gone([], { to: [], cc: eleni.entry }), [eleni], "a field as a plain string");
  assert.deepEqual(gone([], { to: [], cc: [] }), []);
  // a mention that was already gone before this change removes nothing
  assert.deepEqual(recipientsAfterDelete({ mentions: [], added: [sam] }, { ...fields, mentions: [] }), []);
  assert.deepEqual(recipientsAfterDelete({}, {}), []);
});

test("rank: a word of the domain finds nobody, and no contact is listed that cannot be taken", () => {
  const contacts = [{ name: "Sam Sample", email: "first.sam@example.com" }];
  for (const query of ["example", "com", "xample.c"]) assert.deepEqual(CS.mention.rank(contacts, query), [], query);
  assert.equal(CS.mention.rank(contacts, "rst").length, 1);
  assert.equal(CS.mention.rank(contacts, "first.sam@exa").length, 1);
  for (const email of ["a@example.com>, <b@example.com", "a@example.com\u202e", "a\u200bb@example.com", "nobody"]) {
    assert.deepEqual(CS.mention.rank([{ name: "Sam Sample", email }], "sam"), [], email);
    assert.equal(CS.mention.html({ name: "Sam Sample", email }), null, email);
  }
});

test("rank: h is χ in one place and η in another, t is also θ", () => {
  const people = [person("Δημήτρης", "Δοκιμάκης", "a@example.com"), person("Νίκη", "Αγάπη", "b@example.com"),
    person("Αφροδίτη", "Πόπη", "c@example.com"), person("Καίτη", "Χατζής", "d@example.com"),
    person("Θανάσης", "Τέστη", "e@example.com")];
  const found = (query) => rank(people, query).map((c) => c.email[0]).join("");
  for (const [query, who] of [["dhmhtrhs", "a"], ["dhmhtris", "a"], ["dimitris", "a"], ["dokimakhs", "a"], ["nikh", "b"], ["niki", "b"],
    ["agaph", "b"], ["afrodith", "c"], ["poph", "c"], ["kaith", "d"], ["xatzhs", "d"], ["testh", "e"], ["t", "e"], ["th", "e"],
    ["thanashs", "e"]]) {
    assert.equal(found(query)[0], who, query);
  }
  for (const query of ["ch", "cha", "χ"]) assert.doesNotMatch(found(query), /e/, query);
});

test("rank: h, x and b as Greek writers type them, ou, and ch is not θ", () => {
  const people = [person("Χρίστος", "Α", "a@example.com"), person("Βασίλης", "Β", "b@example.com"),
    person("Ελένη", "Γ", "c@example.com"), person("Νίκος", "Οικονόμου", "d@example.com"),
    person("Θανάσης", "Δ", "e@example.com"), person("Αθηνά", "Χατζή", "f@example.com"),
    person("Ουρανία", "Γιώργου", "g@example.com")];
  for (const [query, email] of [["xristos", "a"], ["hristos", "a"], ["christos", "a"], ["basilis", "b"], ["vasilis", "b"],
    ["elenh", "c"], ["eleni", "c"], ["oikonomou", "d"], ["economou", "d"], ["thanasis", "e"], ["than", "e"],
    ["xatzi", "f"], ["xatzh", "f"], ["ath", "f"], ["athina", "f"], ["at", "f"], ["ourania", "g"], ["ou", "g"],
    ["giorgou", "g"], ["giorgo", "g"]]) {
    assert.equal(rank(people, query)[0]?.email, `${email}@example.com`, query);
  }
  // "ch" is χ, never θ
  for (const query of ["ch", "cha", "χ"]) assert.equal(emails(rank(people, query)).includes("e@example.com"), false, query);
  // the other way: Greek letters find θ in a Latin name
  assert.equal(rank([person("Smith", "Test", "s@example.com")], "σμιθ")[0]?.email, "s@example.com");
  // a Greek name is still found by the letters of its Latin address
  assert.equal(rank([person("Γιώργος", "Α", "alexis@example.com")], "αλεξ")[0]?.email, "alexis@example.com");
});

test("rank: a book of 5,000 is searched within a calibrated limit (100 ms on a free machine)", () => {
  const book = Array.from({ length: 5000 }, (_, i) => {
    const n = String(i).padStart(4, "0"), greek = i % 4 === 0;
    return person(greek ? "Δοκιμή" : "Zelda", greek ? `Πλήθος${n}` : `Bulk${n}`, `bulk${n}@example.test`);
  });
  CS.mention.prepare(book);
  const slowBefore = calibrate(window);
  const times = ["zel", "zelda b", "bulk49", "δοκ", "πληθοσ0", "quen", "example", "zzz", "z", "xatzh", "dokimh"]
    .map((query) => {
      const start = performance.now();
      rank(book, query);
      return [query, performance.now() - start];
    });
  const limit = limitOf(100, 8, slowBefore, calibrate(window));
  console.log(`5,000 contacts, ms: ${times.map(([q, ms]) => `${q} ${ms.toFixed(0)}`).join(", ")}; limit ${limit.toFixed(0)}`);
  for (const [query, ms] of times) assert.ok(ms < limit, `${query}: ${ms.toFixed(0)} ms, limit ${limit.toFixed(0)} ms`);
});
