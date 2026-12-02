// Feed proxy. The browser cannot fetch YouTube or ESPN directly — neither sends
// Access-Control-Allow-Origin, so the request dies at the CORS check. Fetching
// server-side sidesteps that entirely: CORS is a browser rule, not a network one.
//
//   GET /api/feed?src=biology  ->  { ok: true, items: [...] }
//
// Runs as a Vercel serverless function in production and, via the same exported
// handler, inside server.js locally. CommonJS on purpose: there is no
// package.json, so a .js file here is CommonJS and `export default` would throw.

// Sources are a keyed allowlist, never a caller-supplied URL. An endpoint that
// fetches whatever it is handed is an open proxy — anyone could point it at an
// internal address and read the response back out (SSRF).
const CHANNELS = {
  wacky_science: 'UC8VhAX-voAUegprM4SpHQJQ',
  amoeba_sisters: 'UCb2GCoLSBXjmI_Qj1vk-44g',
  ninja_nerd: 'UC6QYFutt9cluQ3uSM963_KQ',
  professor_dave: 'UC0cd_-e49hZpWLH3UIwoWRA',
  crash_course: 'UCX6b17PVsYBQ0ip5gyeme-Q',
  osmosis: 'UCNI0qOojpkhsUtaQ4_2NUhQ',
  kurzgesagt: 'UCsXVk37bltHxD1rDPwtNM8Q',
  orgo_tutor: 'UCEWpbFLzoYGPfuWUMFPSaoA',
  med_school_insiders: 'UC3VWbWk8qDBiF0741izgpQg',
  tennis_brothers: 'UC4bcrYrEInyNcnyTvZLx0bA',
  tennis_tv: 'UCbcxFkd6B9xUU54InHv4Tig',
  atp_tour: 'UCY_5h5zaSwN7Or4kIJDYNXA',
  // @TeamAvatar exists but publishes nothing; this is the active one.
  avatar: 'UC5UxQbRoUOSlDfE6PXpIz0g',
  lego: 'UCP-Ng5SXUEt0VE-TXqRdL6g',
};

// A group is several channels merged and re-sorted by date, so one request
// fills a whole panel instead of six.
const GROUPS = {
  biology: ['wacky_science', 'amoeba_sisters', 'ninja_nerd', 'professor_dave', 'osmosis', 'crash_course'],
  science: ['kurzgesagt', 'orgo_tutor', 'crash_course', 'professor_dave'],
  premed: ['med_school_insiders', 'ninja_nerd', 'osmosis'],
  tennis: ['tennis_brothers', 'tennis_tv', 'atp_tour'],
  fun: ['avatar', 'lego'],
};

const NEWS = {
  tennis_news: 'https://www.espn.com/espn/rss/tennis/news',
};

// Some of these channels are single-subject and some are not. Crash Course and
// Professor Dave cover history and engineering too, so pulling their feeds
// wholesale put "Medieval Poland" in a biology panel. Anything listed here is
// trusted on topic; everything else has to earn its slot against TOPIC_RE.
const ON_TOPIC = {
  biology: ['wacky_science', 'amoeba_sisters', 'ninja_nerd', 'osmosis'],
  science: ['kurzgesagt', 'orgo_tutor'],
  premed: ['med_school_insiders', 'ninja_nerd', 'osmosis'],
  tennis: ['tennis_brothers', 'tennis_tv', 'atp_tour'],
  // LEGO's main feed is mostly not Ninjago, so it has to pass the filter.
  fun: ['avatar'],
};

const TOPIC_RE = {
  biology: /\b(bio|biolog|cell|dna|rna|gene|genetic|genom|protein|enzyme|evolution|organism|anatomy|physiolog|neuro|neuron|brain|heart|blood|immun|virus|viral|bacteri|microb|photosynthesis|mitosis|meiosis|chromosom|metabol|hormone|muscle|kidney|liver|lung|respirat|digest|ecolog|species|molecul|tissue|organ|membrane|mutation|antibod|pathogen|disease|cancer|thyroid|lactation|medic|disorder|syndrome|infection|nerve|skeleton|plant|animal|human body)\b/i,
  science: /\b(science|chem|physic|biolog|space|universe|atom|molecul|energy|quantum|planet|star|evolution|climate|reaction|equation|math)\b/i,
  premed: /\b(med school|mcat|premed|pre-med|residency|doctor|physician|clinical|shadow|intern|internship|research|application|interview|volunteer|gpa|admission|scribe)\b/i,
  tennis: /.*/,
  fun: /\b(ninjago|avatar|airbender|korra|aang|lloyd|spinjitzu)\b/i,
};

const ytFeed = (id) => `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ',
};

function decode(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, e) => ENTITIES[e] || '')
    .trim();
}

function tag(block, name) {
  const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(block);
  return m ? decode(m[1]) : '';
}

// Handles both YouTube's Atom (<entry>) and ESPN's RSS (<item>).
function parseFeed(xml, sourceKey) {
  const blocks = xml.match(/<(entry|item)\b[\s\S]*?<\/\1>/g) || [];
  const items = [];

  for (const b of blocks) {
    const videoId = (/<yt:videoId>([^<]+)<\/yt:videoId>/.exec(b) || [])[1];

    let link = '';
    if (videoId) {
      link = `https://www.youtube.com/watch?v=${videoId}`;
    } else {
      const alt = /<link[^>]*href="([^"]+)"/.exec(b);
      link = alt ? decode(alt[1]) : tag(b, 'link');
    }

    const title = tag(b, 'title');
    if (!title || !link) continue;

    items.push({
      title,
      link,
      author: tag(b, 'name') || '',
      thumb: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '',
      date: tag(b, 'published') || tag(b, 'pubDate') || '',
      source: sourceKey,
    });
  }
  return items;
}

async function fetchOne(key) {
  const url = CHANNELS[key] ? ytFeed(CHANNELS[key]) : NEWS[key];
  if (!url) return [];
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; personal-wall/1.0)' },
    });
    if (!res.ok) return [];
    return parseFeed(await res.text(), key);
  } catch {
    // One dead feed must not take the panel down with it.
    return [];
  }
}

async function collect(src) {
  const keys = GROUPS[src] || (CHANNELS[src] || NEWS[src] ? [src] : null);
  if (!keys) return null;

  const batches = await Promise.all(keys.map(fetchOne));
  const trusted = new Set(ON_TOPIC[src] || keys);
  const re = TOPIC_RE[src];
  const seen = new Set();
  const items = [];

  for (const batch of batches) {
    const relevant = batch.filter(
      (it) => trusted.has(it.source) || !re || re.test(it.title)
    );
    // Cap per channel so one prolific uploader cannot crowd out the rest.
    for (const it of relevant.slice(0, 6)) {
      if (seen.has(it.link)) continue;
      seen.add(it.link);
      items.push(it);
    }
  }

  items.sort((a, b) => new Date(b.date) - new Date(a.date));
  return items.slice(0, 24);
}

module.exports = async function handler(req, res) {
  const src = String((req.query && req.query.src) || '').trim();

  const items = await collect(src);
  if (items === null) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: false, error: `unknown source: ${src}` }));
    return;
  }

  // The edge caches this, so hammering refresh is instant and never touches
  // YouTube; stale-while-revalidate refreshes it in the background.
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');
  res.setHeader('Content-Type', 'application/json');
  res.statusCode = 200;
  res.end(JSON.stringify({ ok: true, src, count: items.length, items }));
};

module.exports.collect = collect;
module.exports.SOURCES = { CHANNELS, GROUPS, NEWS };
