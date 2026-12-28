// Parser feed RSS 2.0 / Atom / RDF (RSS 1.0).
// Hanya bisa jalan di konteks yang punya DOMParser (offscreen document, side panel).

/**
 * @typedef {Object} ParsedItem
 * @property {string} id
 * @property {string} title
 * @property {string} link
 * @property {string} author
 * @property {number|null} published  epoch ms
 * @property {string} summary         HTML dari feed (belum disanitasi)
 *
 * @typedef {Object} ParsedFeed
 * @property {string} title
 * @property {string} siteUrl
 * @property {ParsedItem[]} items
 */

/**
 * @param {string} xmlText
 * @param {string} [baseUrl]  alamat feed, untuk link artikel yang relatif
 * @returns {ParsedFeed}
 * @throws {Error} jika bukan XML feed yang dikenali
 */
export function parseFeed(xmlText, baseUrl) {
  // trim: spasi/baris kosong sebelum <?xml membuat parser menolak seluruh feed
  const doc = new DOMParser().parseFromString(xmlText.trim(), 'text/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Bukan XML valid');
  }
  const rootName = doc.documentElement.localName.toLowerCase();
  const parse = { rss: parseRss2, feed: parseAtom, rdf: parseRdf }[rootName];
  if (!parse) throw new Error(`Format feed tidak dikenali: <${rootName}>`);

  const feed = parse(doc);
  return {
    ...feed,
    title: decodeEntities(feed.title),
    // id sengaja tetap mentah supaya status baca item yang sudah tersimpan tidak hilang
    items: feed.items
      .map((i) => ({ ...i, title: decodeEntities(i.title), link: httpUrl(i.link, baseUrl) }))
      .filter((i) => i.link),
  };
}

function parseRss2(doc) {
  const channel = doc.querySelector('channel');
  if (!channel) throw new Error('RSS tanpa <channel>');
  const items = [...channel.getElementsByTagName('item')].map((item) => {
    const guid = childText(item, 'guid');
    // Menurut spec RSS, guid adalah permalink kecuali isPermaLink="false".
    const guidIsLink =
      /^https?:/i.test(guid) && childEl(item, 'guid').getAttribute('isPermaLink') !== 'false';
    const link = childText(item, 'link') || (guidIsLink ? guid : '');
    return {
      id: guid || link,
      title: childText(item, 'title'),
      link,
      author: qualifiedText(item, 'dc', 'creator') || childText(item, 'author'),
      published: parseDate(childText(item, 'pubDate') || qualifiedText(item, 'dc', 'date')),
      summary: qualifiedText(item, 'content', 'encoded') || childText(item, 'description'),
    };
  });
  return {
    title: childText(channel, 'title'),
    siteUrl: childText(channel, 'link'),
    items,
  };
}

function parseAtom(doc) {
  const feed = doc.documentElement;
  const entries = [...feed.getElementsByTagName('entry')].map((entry) => {
    const link = atomLink(entry);
    return {
      id: childText(entry, 'id') || link,
      title: childText(entry, 'title'),
      link,
      author: textOf(entry.querySelector('author > name')),
      published: parseDate(childText(entry, 'published') || childText(entry, 'updated')),
      summary: atomHtml(entry, 'content') || atomHtml(entry, 'summary'),
    };
  });
  return {
    title: childText(feed, 'title'),
    siteUrl: atomLink(feed),
    items: entries,
  };
}

function parseRdf(doc) {
  const channel = doc.getElementsByTagName('channel')[0];
  const items = [...doc.getElementsByTagName('item')].map((item) => {
    const link = childText(item, 'link');
    return {
      id: item.getAttribute('rdf:about') || link,
      title: childText(item, 'title'),
      link,
      author: qualifiedText(item, 'dc', 'creator'),
      published: parseDate(qualifiedText(item, 'dc', 'date')),
      summary: qualifiedText(item, 'content', 'encoded') || childText(item, 'description'),
    };
  });
  return {
    title: channel ? childText(channel, 'title') : '',
    siteUrl: channel ? childText(channel, 'link') : '',
    items,
  };
}

// <link> Atom adalah atribut href; prioritaskan rel="alternate", lalu tanpa rel.
function atomLink(el) {
  let fallback = '';
  for (const link of el.children) {
    if (link.localName !== 'link') continue;
    const rel = link.getAttribute('rel');
    const href = link.getAttribute('href') || '';
    if (rel === 'alternate') return href;
    if (!rel && !fallback) fallback = href;
  }
  return fallback;
}

// type="xhtml" menaruh markup sebagai elemen XML, bukan teks ter-escape.
function atomHtml(entry, localName) {
  const el = childEl(entry, localName);
  return el?.getAttribute('type') === 'xhtml' ? el.innerHTML.trim() : textOf(el);
}

// Anak langsung dengan nama lokal tertentu. Yang se-prefix dengan induknya menang,
// supaya <atom:link> atau <media:title> tidak menutupi <link>/<title> yang asli.
function childEl(parent, localName) {
  const matches = [...parent.children].filter((c) => c.localName === localName);
  return matches.find((c) => c.prefix === parent.prefix) ?? matches[0];
}

function childText(parent, localName) {
  return textOf(childEl(parent, localName));
}

// Elemen ber-namespace seperti <content:encoded> / <dc:creator>: qualified name
// tergantung parser, jadi cocokkan prefix+localName maupun localName via NS lookup.
function qualifiedText(parent, prefix, localName) {
  const byQualified = parent.getElementsByTagName(`${prefix}:${localName}`);
  for (const el of byQualified) {
    if (el.parentNode === parent) return textOf(el);
  }
  for (const child of parent.children) {
    if (child.localName === localName && child.prefix === prefix) return textOf(child);
  }
  return '';
}

function textOf(el) {
  return el ? el.textContent.trim() : '';
}

// Judul sering ter-escape ganda, mis. <![CDATA[Don&#8217;t]]>. <textarea> hanya
// men-decode entity; tag di dalam judul tetap jadi teks.
function decodeEntities(str) {
  if (!str.includes('&')) return str;
  const el = document.createElement('textarea');
  el.innerHTML = str;
  return el.value;
}

function httpUrl(link, baseUrl) {
  if (!link || !URL.canParse(link, baseUrl)) return '';
  const url = new URL(link, baseUrl);
  return /^https?:$/.test(url.protocol) ? url.href : '';
}

function parseDate(str) {
  if (!str) return null;
  const t = Date.parse(str);
  return Number.isNaN(t) ? null : t;
}
