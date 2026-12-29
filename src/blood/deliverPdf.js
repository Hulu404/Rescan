// Getting the finished stickers PDF off the phone. Telegram's WebView ignores blob links, so inside
// Telegram the PDF goes to our server for a one-time link (native downloader) or to the bot's chat.
// In a plain browser it never leaves the device.

const tg = () => window.Telegram?.WebApp;

/** @returns {{inTelegram:boolean, nativeDownload:boolean}} */
export function pdfDelivery() {
  const app = tg();
  const inTelegram = Boolean(app?.initData);
  return { inTelegram, nativeDownload: inTelegram && typeof app.downloadFile === 'function' && Boolean(app.isVersionAtLeast?.('8.0')) };
}

async function upload(path, file, headers = {}) {
  const response = await fetch(`/api/blood/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-Telegram-Init-Data': tg()?.initData || '', ...headers }, body: file });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Нет связи с сервером. Повторите попытку');
  return data;
}

/**
 * Telegram ≥ 8.0: one-time link, then the native "download file" popup.
 * @returns {Promise<boolean>} whether the employee accepted the download
 */
export async function downloadInTelegram(file) {
  const { path, fileName } = await upload('pdf-link', file);
  return new Promise(resolve => tg().downloadFile({ url: location.origin + path, file_name: fileName }, accepted => resolve(Boolean(accepted))));
}

/** The bot sends the PDF into the employee's chat with it. */
export async function sendToChat(file) {
  await upload('pdf-to-chat', file, { 'X-File-Name': encodeURIComponent(file.name) });
}

/** Plain browser: a blob link, nothing leaves the device. */
export function downloadInBrowser(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url; link.download = file.name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
