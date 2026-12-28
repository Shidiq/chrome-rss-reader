// Helper chrome.storage.local.
// Skema:
//   feeds            : [{id, url, title, siteUrl, addedAt, lastFetched, lastError, unread}]
//   items:<feedId>   : [{id, title, link, author, published, summary, read}]
//                      terbaru dulu, maksimal MAX_ITEMS_PER_FEED

const MAX_ITEMS_PER_FEED = 100;

// Tiap tulisan adalah baca-ubah-simpan, dan service worker serta side panel bisa
// menulis bersamaan. Web Locks berlaku lintas konteks, jadi tidak ada yang tertimpa.
const locked = (fn) => navigator.locks.request('storage', fn);

export async function getFeeds() {
  const { feeds = [] } = await chrome.storage.local.get('feeds');
  return feeds;
}

export function addFeed({ url, title, siteUrl }) {
  return locked(async () => {
    const feeds = await getFeeds();
    if (feeds.some((f) => f.url === url)) {
      throw new Error('Feed sudah ada');
    }
    const feed = {
      id: crypto.randomUUID(),
      url,
      title: title || url,
      siteUrl: siteUrl || '',
      addedAt: Date.now(),
      lastFetched: null,
      lastError: null,
      unread: 0,
    };
    await chrome.storage.local.set({ feeds: [...feeds, feed] });
    return feed;
  });
}

export function removeFeed(feedId) {
  return locked(async () => {
    const feeds = await getFeeds();
    await chrome.storage.local.set({ feeds: feeds.filter((f) => f.id !== feedId) });
    await chrome.storage.local.remove(itemsKey(feedId));
  });
}

export function updateFeed(feedId, patch) {
  return locked(async () => {
    const feeds = await getFeeds();
    const next = feeds.map((f) => (f.id === feedId ? { ...f, ...patch } : f));
    await chrome.storage.local.set({ feeds: next });
  });
}

export async function getItems(feedId) {
  const key = itemsKey(feedId);
  const { [key]: items = [] } = await chrome.storage.local.get(key);
  return items;
}

// Panggil hanya di dalam locked(). Jumlah unread ikut disimpan di objek feed
// supaya badge dan daftar feed tidak perlu memuat isi semua artikel.
async function saveItems(feedId, items) {
  const feeds = await getFeeds();
  if (!feeds.some((f) => f.id === feedId)) return; // feed dihapus saat masih di-fetch
  const unread = countUnread(items);
  await chrome.storage.local.set({
    feeds: feeds.map((f) => (f.id === feedId ? { ...f, unread } : f)),
    [itemsKey(feedId)]: items,
  });
}

// Merge item hasil fetch ke storage: item baru masuk sebagai unread,
// item lama pertahankan status read. Return jumlah item baru.
export function mergeItems(feedId, parsedItems) {
  return locked(async () => {
    const existing = await getItems(feedId);
    const readById = new Map(existing.map((i) => [i.id, i.read]));

    const incoming = parsedItems.map((i) => ({ ...i, read: readById.get(i.id) ?? false }));
    const incomingIds = new Set(incoming.map((i) => i.id));
    // Pertahankan item lama yang sudah hilang dari feed (feed hanya berisi N terbaru).
    const kept = existing.filter((i) => !incomingIds.has(i.id));

    const merged = [...incoming, ...kept]
      .sort((a, b) => (b.published ?? 0) - (a.published ?? 0))
      .slice(0, MAX_ITEMS_PER_FEED);

    await saveItems(feedId, merged);
    return incoming.filter((i) => !readById.has(i.id)).length;
  });
}

export function markRead(feedId, itemId, read = true) {
  return locked(async () => {
    const items = await getItems(feedId);
    await saveItems(feedId, items.map((i) => (i.id === itemId ? { ...i, read } : i)));
  });
}

export function markAllRead(feedId) {
  return locked(async () => {
    const items = await getItems(feedId);
    await saveItems(feedId, items.map((i) => ({ ...i, read: true })));
  });
}

export async function getUnreadCounts() {
  const feeds = await getFeeds();
  const counts = {};
  let total = 0;
  for (const feed of feeds) {
    // Feed dari versi < 0.0.4 belum punya hitungan sampai polling berikutnya.
    const n = feed.unread ?? countUnread(await getItems(feed.id));
    counts[feed.id] = n;
    total += n;
  }
  return { counts, total };
}

function countUnread(items) {
  return items.filter((i) => !i.read).length;
}

function itemsKey(feedId) {
  return `items:${feedId}`;
}
