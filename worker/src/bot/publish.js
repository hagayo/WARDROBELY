import { publishLooks } from '../features/looks/publish.js';
import { botReady } from '../integrations/telegram.js';
import { deliver } from './delivery.js';

const channel = { ready: botReady, send: deliver };

export function publish(form, env, batch, inspirationId) {
  return publishLooks(form, env, batch, inspirationId, channel);
}

// Only internal publications retry archive conflicts. Never rerun generation.
export async function publishOutfits(env, batch, outfits, inspirationId) {
  const form = new FormData();
  for (const { image, label } of outfits) {
    form.append('image', image);
    form.append('label', label);
  }
  const expected = outfits.length + '/' + outfits.length;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await publish(form, env, batch, inspirationId);
      return response.status !== 201 || response.headers.get('X-Telegram-Delivery') === expected;
    } catch (error) {
      if (error.status !== 409 || attempt === 3) throw error;
    }
  }
}
