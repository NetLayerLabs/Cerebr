// Entry point: node src/bot/main.ts. Telegram long polling, plain fetch, read-only RPC.
// Env: TELEGRAM_BOT_TOKEN (required), RPC_URL, CIRCUITS_ADDRESS, MODERATION=1 (warn on spam in groups),
// MODERATION_DELETE=1 (also delete the message; the bot needs admin rights).

import { CEREBR_AGENT, CIRCUITS, XLAYER_RPC, makeClient, optAddress } from '../shared/chain.ts';
import { viemReader } from '../shared/reader.ts';
import { parseCommand } from './commands.ts';
import { JoinTracker, TrainLimiter, handle, handleSpam } from './handlers.ts';
import { Telegram, type TgMessage } from './telegram.ts';
import { spamFeatures, spamVerdict } from '../../../sdk/src/neuro/moderation.ts';

const env = process.env;
const token = env.TELEGRAM_BOT_TOKEN ?? '';
delete env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.error('TELEGRAM_BOT_TOKEN is required (from @BotFather).');
  process.exit(1);
}
const log = (msg: string, data: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...data }));

const rpcUrl = env.RPC_URL || XLAYER_RPC;
const client = makeClient(rpcUrl);
const reader = viemReader(client, { circuits: optAddress(env, 'CIRCUITS_ADDRESS', CIRCUITS)!, agent: CEREBR_AGENT });
const moderation = env.MODERATION === '1' || env.MODERATION_DELETE === '1';
const moderationDelete = env.MODERATION_DELETE === '1';
const tg = new Telegram(token);
const joins = new JoinTracker();
const trainLimiter = new TrainLimiter();

async function onMessage(m: TgMessage, botUsername: string): Promise<void> {
  if (m.new_chat_members) for (const u of m.new_chat_members) joins.joined(m.chat.id, u.id);
  const text = m.text;
  if (!text || m.from?.is_bot) return;
  const cmd = parseCommand(text, botUsername);
  if (cmd.kind !== 'none') {
    const reply = await handle({ reader, client, trainLimiter }, cmd, { userId: m.from?.id });
    if (reply) await tg.sendMessage(m.chat.id, reply, m.message_id);
    return;
  }
  const isGroup = m.chat.type === 'group' || m.chat.type === 'supergroup';
  if (!moderation || !isGroup || !m.from) return;
  const f = spamFeatures(text, { newMember: joins.isNew(m.chat.id, m.from.id) });
  if (spamVerdict(f.bits) !== 'spam') return;
  log('moderation.spam', { chat: m.chat.id, bits: f.bits });
  if (moderationDelete) {
    try {
      await tg.deleteMessage(m.chat.id, m.message_id);
      await tg.sendMessage(m.chat.id, 'A message was removed by the Cerebr spam neuron.');
      return;
    } catch (e) {
      log('moderation.delete_failed', { error: (e as Error).message });
    }
  }
  await tg.sendMessage(m.chat.id, `Warning: this looks like spam. ${handleSpam(text, joins.isNew(m.chat.id, m.from.id))}`, m.message_id);
}

async function main(): Promise<void> {
  const me = await tg.getMe();
  log('bot.started', { username: me.username, rpcUrl, moderation, moderationDelete });
  let offset = 0;
  let stopping = false;
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { stopping = true; process.exit(0); });
  while (!stopping) {
    try {
      const updates = await tg.getUpdates(offset, 30);
      for (const u of updates) {
        offset = u.update_id + 1;
        if (u.message) await onMessage(u.message, me.username ?? '').catch((e) => log('bot.handler_error', { error: (e as Error).message }));
      }
    } catch (e) {
      log('bot.poll_error', { error: (e as Error).message });
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

main().catch((e) => {
  log('bot.fatal', { error: (e as Error).message });
  process.exit(1);
});
