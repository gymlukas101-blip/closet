// 👕 Closet: finds sales in your e-mail (used by server/closet.js).
//
// Depop, Grailed and Vinted all e-mail the seller when an item sells. Every 5 minutes this reads (never changes, never
// sends) the new mail from those three in your inbox over IMAP, and hands each sale to closet.js, which marks the item
// sold and takes it down everywhere else. This works the same for all three marketplaces and needs no access to them.
//
// Setup (the 🔑 box, "Closet: sale e-mails"): your address and an app password. Gmail: turn on 2-Step Verification,
// then make an app password at myaccount.google.com/apppasswords. Saved in config.json (Settings › Sale e-mails) as
//   mail: { user, pass, host? (default from the address: imap.gmail.com, outlook.office365.com, imap.mail.me.com) }
// Only the newest 7 days are read the first time; after that, only mail newer than the last one seen.
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { parseSaleMail, senderVerified } from "../web/logic.js";

const HOSTS = { "gmail.com": "imap.gmail.com", "googlemail.com": "imap.gmail.com", "outlook.com": "outlook.office365.com", "hotmail.com": "outlook.office365.com",
  "live.com": "outlook.office365.com", "icloud.com": "imap.mail.me.com", "me.com": "imap.mail.me.com", "yahoo.com": "imap.mail.yahoo.com" };
export const hostFor = (user) => HOSTS[String(user).split("@")[1]?.toLowerCase()] || null;
const SENDERS = ["depop.com", "grailed.com", "vinted.com", "vinted.co.uk"];

export function createClosetMail({ readCfg, getMark, setMark, onSale, onStatus = () => {}, imapFactory = (o) => new ImapFlow(o), everyMs = 5 * 60_000 }) {
  let timer = null, busy = false;
  const cfg = () => { const m = readCfg().mail; return m && m.user && m.pass ? { user: String(m.user), pass: String(m.pass), host: String(m.host || hostFor(m.user) || "") } : null; };

  async function check() {
    const c = cfg();
    if (!c) { onStatus({ state: "off", msg: "" }); return { ok: false, off: true }; }
    if (!c.host) { onStatus({ state: "error", msg: "The Closet doesn't know your mail server. Connect again and fill in Mail server." }); return { ok: false }; }
    if (busy) return { ok: true, busy: true };
    busy = true;
    const client = imapFactory({ host: c.host, port: 993, secure: true, auth: { user: c.user, pass: c.pass }, logger: false, socketTimeout: 60_000 });
    let found = 0;
    try {
      await client.connect();
      const lock = await client.getMailboxLock("INBOX");
      try {
        const mark = getMark(); // { uid, validity, since }
        const box = client.mailbox;
        const fresh = !mark || String(mark.validity) !== String(box.uidValidity);
        const since = new Date(Date.now() - 7 * 86400000);
        let uids = [];
        for (const s of SENDERS) {
          const q = fresh ? { from: s, since } : { from: s, uid: `${(mark.uid || 0) + 1}:*` };
          const r = await client.search(q, { uid: true });
          if (r) uids.push(...r);
        }
        uids = [...new Set(uids)].filter((u) => fresh || u > (mark.uid || 0)).sort((a, b) => a - b).slice(-200);
        let top = fresh ? 0 : mark.uid || 0;
        for (const uid of uids) {
          // one message that can't be read is skipped, never a reason to stop reading the ones after it
          try {
            const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
            if (msg?.source) {
              const m = await simpleParser(msg.source);
              const sale = parseSaleMail({ from: m.from?.text || "", subject: m.subject || "", text: (m.text || "") + "\n" + String(m.html || "").replace(/<[^>]+>/g, " ") });
              if (sale) {
                found++;
                // only the topmost Authentication-Results: your mail server adds it; ones further down could be forged
                const ar = m.headers?.get?.("authentication-results"), top = Array.isArray(ar) ? ar[0] : ar;
                const verified = senderVerified(top, sale.where);
                await onSale({ ...sale, verified, mailId: `${box.uidValidity}:${uid}`, at: (m.date || new Date()).toISOString() });
              }
            }
          } catch { /* a broken message: skipped */ }
          top = Math.max(top, uid);
        }
        // the watermark moves to the newest message in the box, so old mail is never read twice
        top = Math.max(top, (box.uidNext || 1) - 1);
        setMark({ uid: top, validity: String(box.uidValidity), at: new Date().toISOString() });
      } finally { lock.release(); }
      await client.logout().catch(() => {});
      onStatus({ state: "on", msg: found ? `Found ${found} sale e-mail${found === 1 ? "" : "s"}.` : "", at: new Date().toISOString() });
      return { ok: true, found };
    } catch (e) {
      try { client.close(); } catch {}
      const auth = /auth|login|credentials|AUTHENTICATIONFAILED/i.test(String(e.message) + String(e.responseText || ""));
      onStatus({ state: "error", msg: auth ? "Your mail provider refused the sign-in. Connect again with the address and a new app password." : "Couldn't read your mail just now; the Closet tries again in 5 minutes. (" + String(e.message).slice(0, 100) + ")", at: new Date().toISOString() });
      return { ok: false };
    } finally { busy = false; }
  }
  return {
    check,
    start() { clearInterval(timer); timer = setInterval(() => check().catch(() => {}), everyMs); setTimeout(() => check().catch(() => {}), 15_000); },
    stop() { clearInterval(timer); },
  };
}
