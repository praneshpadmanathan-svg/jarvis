// Desk · School Mail
//
// The school's Google Workspace blocks third-party apps and turns off
// forwarding, but Gmail's own unread feed (/mail/u/N/feed/atom) still answers
// for whoever is signed in to Chrome. This worker reads that feed with your
// existing Chrome sign-in and hands it to the desk server on localhost.
// No password, no OAuth, and nothing leaves this computer.
//
// Which signed-in account is the school one? The desk server knows the school's
// email domain (desk.config.json → schoolDomain); we scan /u/0../u/5 for the
// feed whose title names an address at that domain, and remember the index.

const DESK = 'http://localhost:4173';
const EVERY_MIN = 3;
const MAX_ACCOUNTS = 6;

const CLASS_EVERY_MIN = 30;

chrome.runtime.onInstalled.addListener(() => { schedule(); check(); });
chrome.runtime.onStartup.addListener(() => { schedule(); check(); });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'school-mail') check();
  if (a.name === 'classroom') syncClassroom();
});
chrome.action.onClicked.addListener(() => { check(true); syncClassroom(true); });

function schedule() {
  chrome.alarms.create('school-mail', { periodInMinutes: EVERY_MIN, delayInMinutes: 0.1 });
  chrome.alarms.create('classroom', { periodInMinutes: CLASS_EVERY_MIN, delayInMinutes: 0.5 });
}

// ---- Classroom ---------------------------------------------------------
// The school turns off calendar feeds, so the Classroom To-do page is the
// only way in. classroom.js reads it wherever it is open; every half hour we
// also load it ourselves in a hidden offscreen page so the desk stays fresh.
// Classroom refuses to be framed, so for frames loaded by this extension
// (never by a tab) we drop the two headers that forbid it.

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'desk-classroom') return;
  if (!sender.url || !sender.url.startsWith('https://classroom.google.com/')) return;
  fetch(`${DESK}/api/desk/classroom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: msg.kind, account: msg.account, items: msg.items }),
  }).catch(() => {});
  const w = waiting.get(msg.kind);
  if (w) { waiting.delete(msg.kind); w(true); }
  // A fallback tab we opened is done with this page.
  if (sender.tab && fallbackTab === sender.tab.id && msg.kind === 'missing') {
    chrome.tabs.remove(sender.tab.id).catch(() => {});
    fallbackTab = null;
  }
});

const waiting = new Map();
let fallbackTab = null;

function waitFor(kind, ms) {
  return new Promise((resolve) => {
    waiting.set(kind, resolve);
    setTimeout(() => { if (waiting.get(kind) === resolve) { waiting.delete(kind); resolve(false); } }, ms);
  });
}

async function allowFraming() {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [1],
    addRules: [{
      id: 1,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        responseHeaders: [
          { header: 'x-frame-options', operation: 'remove' },
          { header: 'content-security-policy', operation: 'remove' },
        ],
      },
      condition: {
        requestDomains: ['classroom.google.com'],
        resourceTypes: ['sub_frame'],
        tabIds: [chrome.tabs.TAB_ID_NONE], // extension pages only, never a tab
      },
    }],
  });
}

async function schoolIndex() {
  const { schoolIndex: i } = await chrome.storage.session.get('schoolIndex').catch(() => ({}));
  if (Number.isInteger(i)) return i;
  const domain = await schoolDomain().catch(() => '');
  const found = domain ? await findSchoolAccount(domain) : null;
  return found ? found.index : null;
}

let syncing = false;
async function syncClassroom(force) {
  if (syncing) return;
  syncing = true;
  try {
    const i = await schoolIndex();
    if (i === null) return;
    const urls = {
      assigned: `https://classroom.google.com/u/${i}/a/not-turned-in/all`,
      missing: `https://classroom.google.com/u/${i}/a/missing/all`,
    };
    let ok = false;
    try {
      await allowFraming();
      if (!(await chrome.offscreen.hasDocument())) {
        await chrome.offscreen.createDocument({
          url: 'offscreen.html',
          reasons: ['DOM_SCRAPING'],
          justification: 'Read the Classroom to-do list for the desk dashboard.',
        });
      }
      for (const kind of ['assigned', 'missing']) {
        const done = waitFor(kind, 45000);
        await chrome.runtime.sendMessage({ type: 'desk-offscreen-load', url: urls[kind] });
        ok = (await done) || ok;
      }
    } catch { /* fall through to the tab */ }
    await chrome.offscreen.closeDocument().catch(() => {});
    if (ok) { await chrome.storage.local.set({ classroomMode: 'frame' }); return; }

    // The hidden frame didn't work (sign-in or framing blocked). Fall back to
    // a background tab, at most every three hours unless clicked, closed as
    // soon as both lists are read.
    const { lastTab = 0 } = await chrome.storage.local.get('lastTab');
    if (!force && Date.now() - lastTab < 3 * 60 * 60 * 1000) return;
    await chrome.storage.local.set({ lastTab: Date.now(), classroomMode: 'tab' });
    const tab = await chrome.tabs.create({ url: `${urls.assigned}#desk-sync`, active: false });
    fallbackTab = tab.id;
    if (await waitFor('assigned', 45000)) {
      await chrome.tabs.update(tab.id, { url: `${urls.missing}#desk-sync` });
      await waitFor('missing', 45000);
    }
    if (fallbackTab === tab.id) { chrome.tabs.remove(tab.id).catch(() => {}); fallbackTab = null; }
  } finally {
    syncing = false;
  }
}

async function badge(text, color) {
  try {
    await chrome.action.setBadgeText({ text });
    if (color) await chrome.action.setBadgeBackgroundColor({ color });
  } catch { /* badge is cosmetic */ }
}

async function getText(url) {
  const r = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.text();
}

async function schoolDomain() {
  const r = await fetch(`${DESK}/api/desk/config`, { cache: 'no-store' });
  const c = await r.json();
  return String(c.schoolDomain || '').toLowerCase().trim();
}

// ---- tiny Atom reader (service workers have no DOMParser) ----
const decode = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/&amp;/g, '&')
  .trim();
const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decode(m[1]) : '';
};
const attr = (xml, name, a) => {
  const m = xml.match(new RegExp(`<${name}[^>]*\\b${a}="([^"]*)"`, 'i'));
  return m ? decode(m[1]) : '';
};

function parseFeed(xml) {
  const title = tag(xml, 'title');
  const fullcount = parseInt(tag(xml, 'fullcount'), 10) || 0;
  const entries = (xml.match(/<entry>[\s\S]*?<\/entry>/gi) || []).map((e) => {
    const author = (e.match(/<author>[\s\S]*?<\/author>/i) || [''])[0];
    const link = attr(e, 'link', 'href');
    return {
      id: tag(e, 'id'),
      from: tag(author, 'name') || tag(author, 'email'),
      fromEmail: tag(author, 'email'),
      subject: tag(e, 'title'),
      snippet: tag(e, 'summary'),
      time: tag(e, 'issued') || tag(e, 'modified'),
      link: link.startsWith('https://mail.google.com/') ? link : '',
    };
  });
  return { title, fullcount, entries };
}

async function findSchoolAccount(domain) {
  const { schoolIndex } = await chrome.storage.session.get('schoolIndex').catch(() => ({}));
  const order = [...new Set([schoolIndex, ...Array.from({ length: MAX_ACCOUNTS }, (_, i) => i)])]
    .filter((i) => Number.isInteger(i));
  for (const i of order) {
    try {
      const feed = parseFeed(await getText(`https://mail.google.com/mail/u/${i}/feed/atom`));
      if (feed.title.toLowerCase().includes(`@${domain}`)) {
        await chrome.storage.session.set({ schoolIndex: i }).catch(() => {});
        return { index: i, feed };
      }
    } catch { /* not signed in at this index */ }
  }
  return null;
}

async function post(body) {
  await fetch(`${DESK}/api/desk/school`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function check() {
  let domain;
  try {
    domain = await schoolDomain();
  } catch {
    await badge('off', '#8e8e93'); // desk server not running
    return;
  }
  if (!domain) { await badge('?', '#ff9500'); return; }

  const found = await findSchoolAccount(domain);
  if (!found) {
    await post({ connected: false, reason: `No Chrome sign-in found for @${domain}.` }).catch(() => {});
    await badge('!', '#ff3b30');
    return;
  }
  const { feed } = found;
  await post({ connected: true, unread: feed.fullcount, items: feed.entries.slice(0, 20) }).catch(() => {});
  await badge(feed.fullcount ? String(Math.min(feed.fullcount, 99)) : '', '#34c759');
}
