// Vercel Serverless Function: שליחת סיכום אירועי השבוע הקרוב במייל לכל הרשימה ב-Brevo.
//
// משתני סביבה (Vercel → Settings → Environment Variables):
//   BREVO_API_KEY       (חובה) מפתח ה-API של Brevo
//   BREVO_SENDER_EMAIL  (חובה) כתובת שולח שאומתה ב-Brevo (Senders & IP → Senders)
//   BREVO_SENDER_NAME   (אופציונלי) שם השולח. ברירת מחדל: ALL EVENTS מזכרת בתיה
//   BREVO_LIST_ID       (אופציונלי) מספר הרשימה. ברירת מחדל: 5
//   BREVO_AGE_ATTRIBUTE (אופציונלי) שם התכונה ב-Brevo שבה נשמרים קהלי היעד של הנרשם. ברירת מחדל: TARGET_AGE
//   SITE_URL            (אופציונלי) כתובת האתר לקישור במייל "אין אירועים". ברירת מחדל: הדומיין שממנו נשלחה הבקשה
//   ADMIN_PASSWORD      (חובה) סיסמת המנהל; בלעדיה השרת מסרב לשלוח, כדי שאי אפשר יהיה להפעיל שליחה המונית ללא הרשאה

const BREVO = 'https://api.brevo.com/v3';
const TZ = 'Asia/Jerusalem';
const AGES = ['משפחות', 'נוער', 'מבוגרים'];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

function todayKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: TZ }); // YYYY-MM-DD
}
function addDays(key, n) {
  const d = new Date(key + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function dayLabel(key) {
  return new Date(key + 'T12:00:00Z').toLocaleDateString('he-IL', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC'
  });
}

function buildHtml(events) {
  const AGE = { 'משפחות': '👨‍👩‍👧‍👦', 'נוער': '🧑‍🎤', 'מבוגרים': '☕' };
  const byDay = {};
  events.forEach((e) => { (byDay[e.date] ||= []).push(e); });

  const days = Object.keys(byDay).sort().map((k) => {
    const items = byDay[k].map((e) => {
      // חילוץ הקישור מתוך השדות האפשריים ב-JSON שלכם
      const targetUrl = e.link || e.url || e.registrationUrl || e.registration_link;
      
      // יצירת כפתור לחיץ מעוצב אם נמצא קישור תקין באירוע
      const linkButton = targetUrl ? `
        <div style="margin-top:10px;">
          <a href="${esc(targetUrl)}" target="_blank" 
             style="display:inline-block;background-color:#4f46e5;color:#ffffff;padding:8px 16px;text-decoration:none;border-radius:8px;font-size:13px;font-weight:bold;">
             לחצו כאן לפרטים והרשמה ➔
          </a>
        </div>` : '';

      return `
      <div style="margin:0 0 14px;padding:12px 14px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px">
        <div style="font-size:16px;font-weight:700;color:#1e293b">${AGE[e.target_age] || '🎉'} ${esc(e.title)}</div>
        <div style="font-size:14px;color:#475569;margin-top:4px">
          🕒 ${esc(e.start_time)}${e.end_time ? '–' + esc(e.end_time) : ''}${e.location ? ' &nbsp;|&nbsp; 📍 ' + esc(e.location) : ''}
        </div>
        ${e.description ? `<div style="font-size:14px;color:#334155;margin-top:6px">${esc(e.description)}</div>` : ''}
        ${e.community ? `<div style="font-size:12px;color:#4f46e5;margin-top:6px">🏛️ ${esc(e.community)}</div>` : ''}
        ${linkButton}
      </div>`;
    }).join('');
    return `<h3 style="margin:22px 0 8px;font-size:17px;color:#4338ca">🗓️ ${esc(dayLabel(k))}</h3>${items}`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="he" dir="rtl"><head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;direction:rtl;text-align:right">
  <div style="max-width:600px;margin:0 auto;padding:20px">
    <h1 style="font-size:22px;color:#1e293b;margin:0 0 4px">📅 האירועים של השבוע הקרוב</h1>
    <div style="font-size:14px;color:#64748b">ALL EVENTS מזכרת בתיה</div>
    ${days}
    <p style="margin-top:24px;font-size:14px;color:#334155">נשמח לראותכם! 🎉</p>
  </div>
</body></html>`;
}

async function brevo(path, body, method) {
  const r = await fetch(BREVO + path, {
    method: method || 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': process.env.BREVO_API_KEY
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { raw: text }; }
  return { ok: r.ok, status: r.status, data };
}

function fail(r, what) {
  const err = new Error(what + ': ' + (r.data.message || r.status));
  err.status = r.status;
  return err;
}

// הסיכום האחרון שנשלח (כללי או לנרשמים חדשים): שם ומועד
async function lastSummary() {
  const r = await brevo('/emailCampaigns?type=classic&limit=50&sort=desc', undefined, 'GET');
  if (!r.ok) throw fail(r, 'קריאת הקמפיינים מ-Brevo נכשלה');
  const SENT = ['sent', 'queued', 'in_process', 'inprocess', 'processing'];
  let best = null;
  (r.data.campaigns || []).forEach((c) => {
    if (!/^סיכום (שבועי|לנרשמים חדשים)/.test(c.name || '')) return;
    if (SENT.indexOf(String(c.status || '').toLowerCase()) < 0) return; // טיוטות וקמפיינים שלא נשלחו לא נחשבים
    const t = c.sentDate || c.scheduledAt || c.createdAt;
    const d = t ? new Date(t) : null;
    if (!d || isNaN(d)) return;
    if (!best || d > best.date) best = { name: c.name, date: d };
  });
  return best;
}

// אנשי הקשר ברשימה (כולם, או רק מי שנוצר אחרי מועד מסוים), בלי כתובות חסומות.
// הסינון לפי תאריך נעשה גם כאן ולא רק ב-Brevo, כדי לא להסתמך על סינון שלא נאכף.
async function listContacts(listId, since) {
  const out = [];
  for (let offset = 0; offset < 5000; offset += 500) {
    const q = `limit=500&offset=${offset}&sort=desc` + (since ? `&createdSince=${encodeURIComponent(since.toISOString())}` : '');
    const r = await brevo(`/contacts/lists/${listId}/contacts?${q}`, undefined, 'GET');
    if (!r.ok) throw fail(r, 'קריאת אנשי הקשר מ-Brevo נכשלה');
    const batch = r.data.contacts || [];
    out.push(...batch);
    if (batch.length < 500) break;
  }
  let unknownDate = 0;
  const contacts = out.filter((c) => {
    if (!c.email || c.emailBlacklisted) return false;
    if (!since) return true;
    const created = c.createdAt ? new Date(c.createdAt) : null;
    if (!created || isNaN(created)) { unknownDate += 1; return false; } // בלי תאריך אי אפשר לדעת אם חדש – לא שולחים
    return created >= since;
  });
  return { contacts: contacts, unknownDate: unknownDate };
}

// קהלי היעד שהנרשם בחר. ערך חסר או לא מוכר = אין העדפה (מקבל הכול)
function preferencesOf(contact) {
  const attr = process.env.BREVO_AGE_ATTRIBUTE || 'TARGET_AGE';
  const raw = (contact.attributes || {})[attr];
  const values = [].concat(raw == null ? [] : raw)
    .map((v) => String(v).split(/[,;|]/))
    .reduce((a, b) => a.concat(b), [])
    .map((v) => v.trim());
  return AGES.filter((a) => values.indexOf(a) >= 0);
}

const joinHe = (arr) => arr.length < 2 ? arr.join('') : arr.slice(0, -1).join(', ') + ' ו' + arr[arr.length - 1];

// מקבצים את הנמענים לפי קבוצת ההעדפות, ולכל קבוצה קובעים איזה מייל תקבל
function planGroups(contacts, events) {
  const byKey = {};
  contacts.forEach((c) => {
    const prefs = preferencesOf(c);
    const key = prefs.length ? prefs.join('|') : 'all';
    (byKey[key] ||= { prefs: prefs, emails: [] }).emails.push(c.email);
  });
  return Object.keys(byKey).sort().map((key) => {
    const g = byKey[key];
    // אירוע שהקהל שלו לא מוכר מוצג לכולם
    const matching = !g.prefs.length ? events : events.filter((e) => AGES.indexOf(e.target_age) < 0 || g.prefs.indexOf(e.target_age) >= 0);
    return {
      key: key,
      label: g.prefs.length ? joinHe(g.prefs) : 'כל הקהלים',
      prefs: g.prefs,
      emails: g.emails,
      events: matching,
      noEvents: matching.length === 0
    };
  });
}

function buildNoEventsHtml(label, siteUrl) {
  const btn = siteUrl ? `
    <div style="margin-top:16px">
      <a href="${esc(siteUrl)}" target="_blank" style="display:inline-block;background-color:#4f46e5;color:#ffffff;padding:10px 18px;text-decoration:none;border-radius:8px;font-size:14px;font-weight:bold">לכל האירועים באתר ➔</a>
    </div>` : '';
  return `<!DOCTYPE html>
<html lang="he" dir="rtl"><head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;direction:rtl;text-align:right">
  <div style="max-width:600px;margin:0 auto;padding:20px">
    <h1 style="font-size:22px;color:#1e293b;margin:0 0 4px">📅 האירועים של השבוע הקרוב</h1>
    <div style="font-size:14px;color:#64748b">ALL EVENTS מזכרת בתיה</div>
    <div style="margin-top:18px;padding:16px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px">
      <p style="font-size:16px;color:#334155;line-height:1.6;margin:0">
        השבוע אין אירועים שמתאימים להעדפות שבחרתם (${esc(label)}).
        עדיין יש ביישוב אירועים אחרים, ואפשר לראות את כולם באתר.
      </p>${btn}
    </div>
    <p style="margin-top:24px;font-size:14px;color:#334155">נשמח לראותכם בשבוע הבא! 🎉</p>
  </div>
</body></html>`;
}

// רשימה זמנית שמכילה רק את נמעני הקבוצה (קמפיין נשלח לרשימות, לא לכתובות בודדות)
async function createTempList(name, emails) {
  const folders = await brevo('/contacts/folders?limit=50&offset=0', undefined, 'GET');
  if (!folders.ok || !(folders.data.folders || []).length) throw fail(folders, 'קריאת תיקיות אנשי הקשר נכשלה');
  const list = await brevo('/contacts/lists', { name: name, folderId: folders.data.folders[0].id });
  if (!list.ok) throw fail(list, 'יצירת הרשימה הזמנית נכשלה');
  for (let i = 0; i < emails.length; i += 150) {
    const add = await brevo(`/contacts/lists/${list.data.id}/contacts/add`, { emails: emails.slice(i, i + 150) });
    if (!add.ok) throw fail(add, 'הוספת אנשי קשר לרשימה הזמנית נכשלה');
  }
  return list.data.id;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ message: 'Method not allowed' });
  }

  try {
    // 1. אימות מנהל
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminPassword) {
      return res.status(500).json({ message: 'חסר ADMIN_PASSWORD ב-Environment Variables של Vercel (נדרש כדי שלא יהיה אפשר להפעיל שליחה המונית ללא הרשאה).' });
    }
    if (req.headers['x-admin-password'] !== adminPassword) {
      return res.status(401).json({ message: 'אין הרשאה: סיסמת מנהל שגויה.' });
    }

    // 2. בדיקת הגדרות
    const { BREVO_API_KEY, BREVO_SENDER_EMAIL } = process.env;
    if (!BREVO_API_KEY) {
      return res.status(500).json({ message: 'חסר BREVO_API_KEY ב-Environment Variables של Vercel.' });
    }
    if (!BREVO_SENDER_EMAIL) {
      return res.status(500).json({ message: 'חסר BREVO_SENDER_EMAIL (כתובת שולח מאומתת ב-Brevo) ב-Environment Variables.' });
    }
    const senderName = process.env.BREVO_SENDER_NAME || 'ALL EVENTS מזכרת בתיה';
    const listId = parseInt(process.env.BREVO_LIST_ID || '5', 10);
    const siteUrl = process.env.SITE_URL || (req.headers.host ? 'https://' + req.headers.host : '');

    // 3. האירועים מגיעים מהדפדפן של המנהל
    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (e) { body = {}; }
    }
    const raw = body && body.events;
    const all = Array.isArray(raw) ? raw : [];
    if (!all.length) {
      return res.status(400).json({ message: 'לא התקבלו אירועים מהדפדפן (events.json ריק או לא נטען).' });
    }

    // 4. אירועי 7 הימים הקרובים
    const start = todayKey();
    const end = addDays(start, 7);
    const events = all
      .filter((e) => e && e.date && e.title && e.date >= start && e.date < end)
      .sort((a, b) => (a.date + (a.start_time || '')).localeCompare(b.date + (b.start_time || '')));

    if (!events.length) {
      return res.status(400).json({ message: 'אין אירועים בשבוע הקרוב, לא נשלח מייל.' });
    }

    // 5. הנמענים: כל הרשימה, או רק מי שהצטרף מאז הסיכום האחרון
    const onlyNew = !!(body && body.mode === 'new');
    const dryRun = !!(body && body.dryRun); // בדיקה מקדימה בלבד: בלי שליחה ובלי יצירה ב-Brevo
    let contacts;
    let reference = null;
    let unknownDate = 0;
    if (onlyNew) {
      reference = await lastSummary();
      if (!reference) {
        return res.status(400).json({ message: 'לא נמצא סיכום קודם ב-Brevo, ולכן אי אפשר לדעת מי חדש. יש להשתמש בשליחה הרגילה.' });
      }
      const found = await listContacts(listId, reference.date);
      contacts = found.contacts;
      unknownDate = found.unknownDate;
      if (!contacts.length && unknownDate > 0) {
        return res.status(400).json({ message: 'Brevo לא החזיר תאריך יצירה עבור ' + unknownDate + ' אנשי קשר, ולכן אי אפשר לזהות נרשמים חדשים בבטחה. לא נשלח כלום.' });
      }
      if (!contacts.length) {
        return res.status(200).json({ message: 'אין נרשמים חדשים מאז השליחה האחרונה (' + reference.name + ') – לא נשלח מייל.', recipients: 0 });
      }
    } else {
      contacts = (await listContacts(listId)).contacts;
      if (!contacts.length) {
        return res.status(200).json({ message: 'אין נמענים ברשימה – לא נשלח מייל.', recipients: 0 });
      }
    }

    // 6. חלוקה לקבוצות לפי קהלי היעד שנבחרו
    const groups = planGroups(contacts, events);
    const withEvents = groups.filter((g) => !g.noEvents).reduce((n, g) => n + g.emails.length, 0);
    const withoutEvents = contacts.length - withEvents;

    if (dryRun) {
      const created = contacts.map((c) => new Date(c.createdAt)).filter((d) => !isNaN(d));
      return res.status(200).json({
        dryRun: true, recipients: contacts.length, withEvents: withEvents, withoutEvents: withoutEvents, events: events.length,
        unknownDate: unknownDate,
        since: reference ? reference.date.toISOString() : null,
        referenceCampaign: reference ? reference.name : null,
        oldestCreatedAt: created.length ? new Date(Math.min.apply(null, created)).toISOString() : null
      });
    }

    // 7. קמפיין לכל קבוצה (רשימה זמנית + יצירה + שליחה מיידית)
    const stamp = new Date().toLocaleTimeString('he-IL', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
    const baseName = onlyNew ? `סיכום לנרשמים חדשים ${start} ${stamp}` : `סיכום שבועי ${start}`;
    let sentCount = 0;
    let campaigns = 0;
    const problems = [];

    for (const g of groups) {
      const name = `${baseName} – ${g.label}`;
      try {
        const tempListId = await createTempList(name, g.emails);
        const created = await brevo('/emailCampaigns', {
          name: name,
          subject: g.noEvents ? '📅 השבוע אין אירועים שמתאימים להעדפות שלך' : '📅 האירועים של השבוע הקרוב במזכרת בתיה',
          sender: { name: senderName, email: BREVO_SENDER_EMAIL },
          type: 'classic',
          htmlContent: g.noEvents ? buildNoEventsHtml(g.label, siteUrl) : buildHtml(g.events),
          recipients: { listIds: [tempListId] }
        });
        if (!created.ok) throw fail(created, 'יצירת הקמפיין נכשלה');
        const sent = await brevo(`/emailCampaigns/${created.data.id}/sendNow`);
        if (!sent.ok) throw fail(sent, `הקמפיין נוצר (מספר ${created.data.id}) אך השליחה נכשלה`);
        sentCount += g.emails.length;
        campaigns += 1;
      } catch (err) {
        console.error('Brevo group failed:', g.label, err.message);
        problems.push(`${g.label}: ${err.message}`);
      }
    }

    if (problems.length) {
      return res.status(502).json({
        message: `נשלח ל-${sentCount} מתוך ${contacts.length} נמענים. נכשלו: ` + problems.join(' | ')
      });
    }
    return res.status(200).json({
      message: 'Success', recipients: sentCount, withEvents: withEvents, withoutEvents: withoutEvents,
      campaigns: campaigns, events: events.length
    });
  } catch (error) {
    console.error('send-email error:', error);
    return res.status(error.status || 500).json({ message: error.message });
  }
};
