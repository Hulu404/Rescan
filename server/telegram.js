// The bot sends a file into the employee's chat with it (Bot API sendDocument).

export const CHAT_HINT = 'Не удалось отправить файл в чат. Откройте чат с ботом, нажмите «Старт» и повторите';

/**
 * @param {{chatId:string, blob:Blob, fileName:string, caption:string, token?:string}} message
 * @returns {Promise<boolean>} false when Telegram refused or could not be reached; the reason is logged without the file
 */
export async function sendDocument({ chatId, blob, fileName, caption, token = process.env.TELEGRAM_BOT_TOKEN }) {
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('caption', caption);
  form.append('document', blob, fileName);
  const sent = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: form })
    .then(response => response.json())
    .catch(() => ({ ok: false, description: 'network' }));
  if (!sent.ok) console.error('sendDocument failed', sent.error_code, sent.description);
  return Boolean(sent.ok);
}
