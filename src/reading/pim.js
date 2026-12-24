/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.reading.pim: meeting and contact data of a parsed TNEF stream, as plain
// values and as iCalendar (RFC 5545) or vCard 3.0 (RFC 2426) text.
// Property numbers after [MS-OXOCAL], [MS-OXOCNTC] and [MS-OXPROPS].
// Needs reading/tnef.js loaded first.
(function (CS) {
  "use strict";
  const reading = (CS.reading = CS.reading || {});

  const APPOINTMENT = "00062002-0000-0000-c000-000000000046";
  const COMMON = "00062008-0000-0000-c000-000000000046";
  const ADDRESS = "00062004-0000-0000-c000-000000000046";
  const MEETING = "6ed8da90-450b-101b-98da-00aa003f1305";

  // The names older senders put into attMessageClass.
  const OLD_CLASSES = Object.freeze({
    "ipm.microsoft schedule.mtgreq": "IPM.Schedule.Meeting.Request",
    "ipm.microsoft schedule.mtgcncl": "IPM.Schedule.Meeting.Canceled",
    "ipm.microsoft schedule.mtgrespp": "IPM.Schedule.Meeting.Resp.Pos",
    "ipm.microsoft schedule.mtgrespn": "IPM.Schedule.Meeting.Resp.Neg",
    "ipm.microsoft schedule.mtgrespa": "IPM.Schedule.Meeting.Resp.Tent",
  });

  const MEETINGS = [
    ["ipm.schedule.meeting.request", "request", "REQUEST"],
    ["ipm.schedule.meeting.canceled", "cancel", "CANCEL"],
    ["ipm.schedule.meeting.resp.pos", "accepted", "REPLY"],
    ["ipm.schedule.meeting.resp.neg", "declined", "REPLY"],
    ["ipm.schedule.meeting.resp.tent", "tentative", "REPLY"],
    ["ipm.appointment", "appointment", "PUBLISH"],
    // Tells the organiser that somebody passed the meeting on: nothing to import.
    ["ipm.schedule.meeting.notification.forward", "forwarded", ""],
  ];

  const classOf = (name) => {
    const key = name.toLowerCase();
    return Object.hasOwn(OLD_CLASSES, key) ? OLD_CLASSES[key] : name;
  };
  const within = (name, base) => name === base || name.startsWith(`${base}.`);

  function meetingKind(messageClass) {
    const name = classOf(messageClass).toLowerCase();
    return MEETINGS.find(([base]) => within(name, base)) ?? null;
  }

  const isContact = (messageClass) => within(messageClass.toLowerCase(), "ipm.contact");

  // A single value longer than this is cut, a list of names or a note later.
  const FIELD_LIMIT = 4096;
  const NAME_LIMIT = 256;
  const NOTE_LIMIT = 65536;

  // Not in the middle of a character of two parts.
  const cut = (value, limit) => (value.length <= limit ? value
    : value.slice(0, limit).replace(/[\ud800-\udbff]$/, ""));

  function readers(props) {
    const { get, named, text, time } = reading.tnef;
    return {
      str: (id) => cut(text(get(props, id)).trim(), FIELD_LIMIT),
      time: (id, set) => time(props, id, set),
      num: (id) => get(props, id),
      lid: (set, id) => named(props, set, id),
      word: (set, id, limit = FIELD_LIMIT) => cut(text(named(props, set, id)).trim(), limit),
    };
  }

  // An address that may stand behind "mailto:" or in a vCard.
  const mailAddress = (value) => {
    const found = String(value ?? "").trim().replace(/^smtp:/i, "");
    // eslint-disable-next-line no-control-regex
    const shape = /^[^\s@<>";:,\\()[\]\u0000-\u001f\u007f-\u009f]+@[^\s@<>";:,\\()[\]\u0000-\u001f\u007f-\u009f]+$/;
    return found.length <= 320 && shape.test(found) ? found : "";
  };

  // Between the years 1601 and 9999; a property of another type can hold anything.
  const iso = (ms) => (typeof ms === "number" && ms >= -11644473600000 && ms < 253402300800000
    ? new Date(ms).toISOString().replace(".000Z", "Z") : "");

  // ---- text formats ----

  // eslint-disable-next-line no-control-regex
  const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

  const escapeValue = (value) => String(value).replace(CONTROLS, "").replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");

  // A parameter value in quotes cannot hold a quote or a line break.
  const quoted = (value) => `"${String(value).replace(CONTROLS, "").replace(/["\r\n]/g, "")}"`;

  // Lines of at most 75 bytes; a continuation starts with a space.
  function fold(line) {
    const parts = [];
    let part = "";
    let size = 0;
    for (const char of line) {
      const code = char.codePointAt(0);
      const bytes = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      if (size + bytes > 75) {
        parts.push(part);
        part = " ";
        size = 1;
      }
      part += char;
      size += bytes;
    }
    parts.push(part);
    return parts.join("\r\n");
  }

  const document = (lines) => `${lines.map(fold).join("\r\n")}\r\n`;

  // ---- meeting ----

  const icsTime = (value) => value.replace(/[-:]/g, "").replace(/\.\d+/, "");

  // All-day times are local midnight written in UTC; the nearest midnight is
  // the day meant, for every offset below twelve hours.
  const nearestDay = (value) => new Date(Math.floor((Date.parse(value.endsWith("Z") ? value : `${value}Z`)
    + 43200000) / 86400000) * 86400000).toISOString().slice(0, 10);

  function uidOf(props) {
    const { named, binary } = reading.tnef;
    const id = binary(named(props, MEETING, 0x23)) ?? binary(named(props, MEETING, 0x03));
    if (!id || id.length === 0 || id.length > 1024) return "";
    // A meeting that came from iCalendar keeps its own UID inside the value.
    const marker = "vCal-Uid";
    if (id.length > 53 && String.fromCharCode(...id.subarray(40, 48)) === marker) {
      const end = id.indexOf(0, 52);
      const own = new globalThis.TextDecoder().decode(id.subarray(52, end < 0 ? id.length : end));
      if (own) return own.replace(CONTROLS, "").replace(/[\r\n]/g, "");
    }
    return Array.from(id, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  }

  function person(name, ...addresses) {
    const email = addresses.map(mailAddress).find((a) => a !== "") ?? "";
    return { name: cut(String(name ?? "").trim(), NAME_LIMIT), email };
  }

  function senderOf(message) {
    const r = readers(message.props);
    const representing = person(r.str(0x0042), r.str(0x5d02), r.str(0x0065));
    const sender = person(r.str(0x0c1a), r.str(0x5d01), r.str(0x0c1f), message.from?.address);
    const best = representing.name || representing.email ? representing : sender;
    return {
      name: best.name || cut(message.from?.name ?? "", NAME_LIMIT),
      email: best.email || (best.name === sender.name ? sender.email : ""),
    };
  }

  function recipientsOf(message) {
    const out = [];
    for (const row of message.recipients) {
      const r = readers(row);
      // Bit 2 of PR_RECIPIENT_FLAGS marks the organiser.
      if ((r.num(0x5ffd) ?? 0) & 2) continue;
      const found = person(r.str(0x3001) || r.str(0x5ff6), r.str(0x39fe), r.str(0x3003));
      if (!found.name && !found.email) continue;
      const kind = r.num(0x0c15);
      out.push({ ...found, role: kind === 2 ? "optional" : kind === 3 ? "resource" : "required" });
    }
    return out;
  }

  // Without a recipient table only the names are known.
  function namesAsAttendees(props) {
    const r = readers(props);
    const list = (id, role) => r.word(APPOINTMENT, id, NOTE_LIMIT).split(";")
      .map((n) => cut(n.trim(), NAME_LIMIT))
      .filter((n) => n !== "").slice(0, 1000).map((name) => ({ name, email: "", role }));
    return [...list(0x823b, "required"), ...list(0x823c, "optional")];
  }

  function meetingIcs(m, stamp) {
    const lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Compose Studio//Reading//EN",
      `METHOD:${m.method}`, "BEGIN:VEVENT", `UID:${escapeValue(m.uid)}`, `DTSTAMP:${stamp}`,
    ];
    if (m.allDay && m.start) {
      lines.push(`DTSTART;VALUE=DATE:${icsTime(nearestDay(m.start))}`);
      if (m.end) lines.push(`DTEND;VALUE=DATE:${icsTime(nearestDay(m.end))}`);
    } else {
      if (m.start) lines.push(`DTSTART:${icsTime(m.start)}`);
      if (m.end) lines.push(`DTEND:${icsTime(m.end)}`);
    }
    if (m.sequence !== null) lines.push(`SEQUENCE:${m.sequence}`);
    if (m.type === "cancel") lines.push("STATUS:CANCELLED");
    lines.push(`SUMMARY:${escapeValue(m.subject)}`);
    if (m.location) lines.push(`LOCATION:${escapeValue(m.location)}`);
    const notes = [m.recurrence, m.description].filter((v) => v !== "").join("\n\n");
    if (notes) lines.push(`DESCRIPTION:${escapeValue(notes)}`);
    if (m.organizer.email) {
      const cn = m.organizer.name ? `;CN=${quoted(m.organizer.name)}` : "";
      lines.push(`ORGANIZER${cn}:mailto:${m.organizer.email}`);
    }
    const ROLES = { required: "REQ-PARTICIPANT", optional: "OPT-PARTICIPANT", resource: "NON-PARTICIPANT" };
    const ANSWERS = { accepted: "ACCEPTED", declined: "DECLINED", tentative: "TENTATIVE" };
    for (const a of m.attendees) {
      // An attendee without an address cannot be written in iCalendar.
      if (!a.email) continue;
      const cn = a.name ? `;CN=${quoted(a.name)}` : "";
      const status = ANSWERS[m.type] ? `;PARTSTAT=${ANSWERS[m.type]}` : "";
      lines.push(`ATTENDEE${cn};ROLE=${ROLES[a.role]}${status}:mailto:${a.email}`);
    }
    lines.push("END:VEVENT", "END:VCALENDAR");
    return document(lines);
  }

  // message: the attributes of a parsed stream; description: its plain text.
  function meeting(message, description = "") {
    const kind = meetingKind(message.messageClass);
    if (!kind) return null;
    const [, type, method] = kind;
    const { props } = message;
    const r = readers(props);
    const time = (...values) => values.filter((v) => v !== null).map(iso).find((v) => v !== "") ?? "";
    const start = time(r.time(0x820d, APPOINTMENT), r.time(0x8516, COMMON), r.time(0x0060))
      || message.dateStart || "";
    const end = time(r.time(0x820e, APPOINTMENT), r.time(0x8517, COMMON), r.time(0x0061))
      || message.dateEnd || "";
    const sender = senderOf(message);
    let organizer = sender;
    let attendees = recipientsOf(message);
    if (method === "REPLY") {
      // The sender of an answer is the attendee; the organiser receives it.
      const first = attendees[0];
      organizer = first ? { name: first.name, email: first.email } : { name: "", email: "" };
      attendees = [{ ...sender, role: "required" }];
    } else if (attendees.length === 0) {
      attendees = namesAsAttendees(props);
    }
    const sequence = r.lid(APPOINTMENT, 0x8201);
    const data = {
      type,
      method,
      subject: cut(message.subject, FIELD_LIMIT),
      start,
      end,
      allDay: r.lid(APPOINTMENT, 0x8215) === true,
      location: r.word(APPOINTMENT, 0x8208) || r.word(MEETING, 0x02),
      organizer,
      attendees,
      recurrence: r.word(APPOINTMENT, 0x8232),
      description: cut(description, NOTE_LIMIT),
      uid: uidOf(props),
      sequence: Number.isInteger(sequence) && sequence >= 0 ? sequence : null,
    };
    // DTSTAMP and UID are required; both come from the message, so that the
    // same message gives the same text. A local time is no DTSTAMP: that is UTC.
    const stamp = time(...[0x3007, 0x0039, 0x0e06, 0x3008].map((id) => r.time(id)))
      || (start.endsWith("Z") ? start : "1970-01-01T00:00:00Z");
    data.uid = data.uid || `${icsTime(stamp)}-${icsTime(start || stamp)}@compose-studio.invalid`;
    data.ics = method ? meetingIcs(data, icsTime(stamp)) : null;
    return data;
  }

  // ---- contact ----

  function addressesOf(r) {
    const make = (type, values) => (values.some((v) => v !== "")
      ? { type, street: values[0], city: values[1], region: values[2], postalCode: values[3], country: values[4] }
      : null);
    const work = [0x8045, 0x8046, 0x8047, 0x8048, 0x8049].map((id) => r.word(ADDRESS, id));
    const business = [0x3a29, 0x3a27, 0x3a28, 0x3a2a, 0x3a26].map((id) => r.str(id));
    return [
      make("work", work.some((v) => v !== "") ? work : business),
      make("home", [0x3a5d, 0x3a59, 0x3a5c, 0x3a5b, 0x3a5a].map((id) => r.str(id))),
    ].filter((a) => a !== null);
  }

  function contactVcf(c) {
    const lines = ["BEGIN:VCARD", "VERSION:3.0"];
    const joined = (values) => values.map(escapeValue).join(";");
    lines.push(`N:${joined([c.family, c.given, c.middle, c.prefix, c.suffix])}`);
    lines.push(`FN:${escapeValue(c.name)}`);
    if (c.company || c.department) lines.push(`ORG:${joined([c.company, c.department])}`);
    if (c.title) lines.push(`TITLE:${escapeValue(c.title)}`);
    for (const email of c.emails) lines.push(`EMAIL;TYPE=INTERNET:${escapeValue(email)}`);
    const PHONES = { work: "WORK,VOICE", home: "HOME,VOICE", mobile: "CELL", workFax: "WORK,FAX", homeFax: "HOME,FAX" };
    for (const p of c.phones) lines.push(`TEL;TYPE=${PHONES[p.type]}:${escapeValue(p.number)}`);
    for (const a of c.addresses) {
      lines.push(`ADR;TYPE=${a.type.toUpperCase()}:;;`
        + joined([a.street, a.city, a.region, a.postalCode, a.country]));
    }
    if (c.website) lines.push(`URL:${escapeValue(c.website)}`);
    if (c.birthday) lines.push(`BDAY:${c.birthday}`);
    if (c.notes) lines.push(`NOTE:${escapeValue(c.notes)}`);
    lines.push("END:VCARD");
    return document(lines);
  }

  function contact(message, notes = "") {
    if (!isContact(message.messageClass)) return null;
    const r = readers(message.props);
    const emails = [];
    for (const base of [0x8080, 0x8090, 0x80a0]) {
      // Address first; for an Exchange address the original display name.
      const email = mailAddress(r.word(ADDRESS, base + 3)) || mailAddress(r.word(ADDRESS, base + 4));
      if (email && !emails.includes(email)) emails.push(email);
    }
    const phones = [
      ["work", 0x3a08], ["work", 0x3a1b], ["mobile", 0x3a1c], ["home", 0x3a09], ["workFax", 0x3a24],
      ["homeFax", 0x3a25],
    ].map(([type, id]) => ({ type, number: r.str(id) })).filter((p) => p.number !== "");
    const given = r.str(0x3a06);
    const family = r.str(0x3a11);
    const company = r.str(0x3a16);
    const birthday = r.time(0x3a42);
    const data = {
      name: r.str(0x3001) || r.word(ADDRESS, 0x8005) || [given, family].filter(Boolean).join(" ")
        || cut(message.subject, FIELD_LIMIT) || company,
      given,
      family,
      middle: r.str(0x3a44),
      prefix: r.str(0x3a45),
      suffix: r.str(0x3a05),
      company,
      title: r.str(0x3a17),
      department: r.str(0x3a18),
      emails,
      phones,
      addresses: addressesOf(r),
      website: r.str(0x3a51) || r.str(0x3a50) || r.word(ADDRESS, 0x802b),
      // Stored as local midnight in UTC, as an all-day time is.
      birthday: birthday !== null && iso(birthday) ? nearestDay(iso(birthday)) : "",
      notes: cut(notes, NOTE_LIMIT),
    };
    data.vcf = contactVcf(data);
    return data;
  }

  reading.pim = { meeting, contact, classOf };
})((globalThis.CS = globalThis.CS || {}));
