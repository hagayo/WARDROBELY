import { publishLooks } from '../features/looks/publish.js';
import { botReady } from '../integrations/telegram.js';
import { deliver } from './delivery.js';

const channel = { ready: botReady, send: deliver };

export function publish(form, env, batch, inspirationId) {
  return publishLooks(form, env, batch, inspirationId, channel);
}
