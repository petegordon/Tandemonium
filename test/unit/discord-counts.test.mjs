import test from 'node:test';
import assert from 'node:assert/strict';
import { discordCounts } from '../../worker/discord-counts.js';

const env = { DISCORD_BOT_TOKEN: 't', DISCORD_GUILD_ID: '5' };
test('the Discord count is asked as the bot, and is null when it cannot be had', async () => {
  let asked;
  const ok = async (url, init) => { asked = [url, init.headers.Authorization]; return Response.json({ approximate_member_count: 7, approximate_presence_count: 2, name: 'x' }); };
  assert.deepEqual(await discordCounts(env, ok), { members: 7, online: 2 });
  assert.deepEqual(asked, ['https://discord.com/api/v10/guilds/5?with_counts=true', 'Bot t']);
  assert.equal(await discordCounts({}, ok), null);
  assert.equal(await discordCounts(env, async () => new Response('', { status: 429 })), null);
  assert.equal(await discordCounts(env, async () => { throw new Error('down'); }), null);
});
