// Validate the VAPID pair in the environment, without starting the app or touching a DB.
//   npm run check:vapid                                   (bare metal/dev: env + server/.env)
//   podman run --rm --env-file /etc/b2b/server.env localhost/b2b-api:latest \
//     node dist/scripts/checkVapid.js                     (an env file, before a restart)
// Exit: 0 ok · 2 not configured (push off, allowed) · 1 invalid. Never prints a key.
// Same .env loading as server.ts, so bare metal checks exactly what the app will read.
// No .env in the image, so there it reads only the --env-file values.
import 'dotenv/config';
import { checkVapidKeys } from '../lib/vapidKeys';

const result = checkVapidKeys(process.env['VAPID_PUBLIC_KEY'], process.env['VAPID_PRIVATE_KEY']);
if (result.status === 'ok') {
  console.log('✅ VAPID keys valid: a matching P-256 pair');
} else if (result.status === 'not_configured') {
  console.log('⚠️  VAPID keys not set: Web Push is disabled');
  process.exitCode = 2;
} else {
  console.error(`❌ VAPID keys invalid: ${result.problem}`);
  process.exitCode = 1;
}
