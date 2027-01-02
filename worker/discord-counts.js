// How many members the House Tandem Discord has, for our dashboard (the discordCounts RPC in index.js).
// Asked as the bot: without it Discord limits by address, and a Worker shares its address with strangers.

/** → { members, online } | null when it can't be asked */
export async function discordCounts(env, fetchImpl = fetch) {
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_GUILD_ID) return null;
  try {
    const res = await fetchImpl(`https://discord.com/api/v10/guilds/${env.DISCORD_GUILD_ID}?with_counts=true`, {
      headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) { console.warn('discord counts', res.status); return null; }
    const g = await res.json();
    return Number.isInteger(g.approximate_member_count) ? { members: g.approximate_member_count, online: g.approximate_presence_count || 0 } : null;
  } catch { return null; }
}
