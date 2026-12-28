import 'dotenv/config';
import './config/env'; // Validate env vars at startup — will exit(1) if invalid
import app from './app';
import { env } from './config/env';
import { prisma } from './config/database';
import { chatPrisma } from './config/chatDatabase';
import { ticketingPrisma } from './config/ticketingDatabase';
import { slackManager } from './modules/slack-bots/slackManager';
import { vapidStatus } from './lib/webpush';
import { startExpiryReminders } from './services/expiryReminders';
import { startSquidBotRetention } from './services/squidBotRetention';
import { startSquidOverloadGuard } from './modules/squid/squidAutomation';

const PORT = env.PORT;

async function main() {
  if (env.NODE_ENV === 'production' && (!env.REDIS_URL || !env.SQUID_SIGNING_PRIVATE_KEY)) {
    throw new Error('Production Squid control requires REDIS_URL and SQUID_SIGNING_PRIVATE_KEY');
  }
  // Verify all three database connections (main / chat / ticketing)
  await prisma.$connect();
  console.log('✅ Main database connected (b2b)');
  await chatPrisma.$connect();
  console.log('✅ Chat database connected (b2b_chat)');
  await ticketingPrisma.$connect();
  console.log('✅ Ticketing database connected (b2b_ticketing)');

  // Push degrades silently by design (an assignment must never fail because a
  // notification could not be sent), so an unconfigured deploy is otherwise
  // invisible — it looks exactly like "nobody has enabled notifications".
  const vapid = vapidStatus();
  if (vapid.status === 'not_configured') {
    console.warn('⚠️  Web Push disabled: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are not set');
  } else if (vapid.status === 'invalid') {
    console.error(`❌ Web Push disabled: ${vapid.problem}`);
  }

  app.listen(PORT, env.BIND_HOST, () => {
    console.log(`🚀 Server running on http://localhost:${PORT} [${env.NODE_ENV}]`);
  });

  // Connect enabled Slack bots + start the live-status poll loop (non-fatal).
  slackManager.init().catch((err) => console.error('⚠️  Slack manager init failed:', err));

  // Daily service-expiry reminder emails (non-fatal; SMTP unconfigured → mock print).
  startExpiryReminders();

  // D12: 90-day trim of terminal bot commands + unseen mirrored rules.
  startSquidBotRetention();
  if (env.NODE_ENV === 'production') startSquidOverloadGuard();
}

main().catch((err) => {
  console.error('❌ Failed to start server:', err);
  process.exit(1);
});
