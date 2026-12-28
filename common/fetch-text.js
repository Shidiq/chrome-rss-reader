// Fetch halaman/feed remote sebagai teks: tanpa cookie, berbatas waktu, dan
// di-decode sesuai charset-nya (Response.text() selalu menganggap UTF-8).

// Di bawah batas 30 detik Chrome mematikan service worker yang menunggu fetch.
const TIMEOUT_MS = 20_000;

/**
 * @returns {Promise<{text: string, url: string, type: string}>} url = alamat akhir setelah redirect
 */
export async function fetchText(url, init) {
  const res = await fetch(url, {
    credentials: 'omit',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...init,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get('content-type') || '';
  return { text: decode(await res.arrayBuffer(), type), url: res.url, type };
}

export function decode(buffer, contentType) {
  const head = new TextDecoder('latin1').decode(buffer.slice(0, 1024));
  const label =
    /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<(?:meta|\?xml)[^>]*?(?:charset|encoding)\s*=\s*["']?([\w-]+)/i.exec(head)?.[1];
  try {
    return new TextDecoder(label).decode(buffer);
  } catch {
    return new TextDecoder().decode(buffer); // label charset tidak dikenal
  }
}
