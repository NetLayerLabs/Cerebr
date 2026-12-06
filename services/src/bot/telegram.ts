// Minimal Telegram Bot API client over fetch. Messages are sent as plain text (no parse_mode), so
// nothing a user types can inject markup into a reply.

export interface TgUser {
  id: number;
  is_bot?: boolean;
  username?: string;
}

export interface TgMessage {
  message_id: number;
  chat: { id: number; type: 'private' | 'group' | 'supergroup' | 'channel' };
  from?: TgUser;
  text?: string;
  new_chat_members?: TgUser[];
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
}

export class Telegram {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  constructor(token: string, fetchImpl: typeof fetch = fetch) {
    this.fetchImpl = fetchImpl;
    if (!/^[0-9]+:[A-Za-z0-9_-]{20,}$/.test(token)) throw new Error('TELEGRAM_BOT_TOKEN does not look like a bot token');
    this.base = `https://api.telegram.org/bot${token}`;
  }

  async call<T>(method: string, params: Record<string, unknown>, timeoutMs = 15_000): Promise<T> {
    const res = await this.fetchImpl(`${this.base}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json = (await res.json()) as { ok: boolean; result?: T; description?: string };
    if (!json.ok) throw new Error(`telegram ${method}: ${json.description ?? res.status}`); // never includes the token
    return json.result as T;
  }

  getMe(): Promise<TgUser> {
    return this.call('getMe', {});
  }

  getUpdates(offset: number, timeoutSec = 30): Promise<TgUpdate[]> {
    return this.call('getUpdates', { offset, timeout: timeoutSec, allowed_updates: ['message'] }, (timeoutSec + 10) * 1000);
  }

  sendMessage(chatId: number, text: string, replyTo?: number): Promise<unknown> {
    return this.call('sendMessage', {
      chat_id: chatId,
      text: text.slice(0, 4000),
      link_preview_options: { is_disabled: true },
      ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
    });
  }

  deleteMessage(chatId: number, messageId: number): Promise<unknown> {
    return this.call('deleteMessage', { chat_id: chatId, message_id: messageId });
  }
}
