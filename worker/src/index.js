import { route } from './api/router.js';
import { json } from './shared/http.js';

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof Response) return error;
      if (error instanceof SyntaxError || error instanceof TypeError)
        return json({ error: 'Invalid data' }, 400);
      return json({ error: 'Storage operation failed' }, 503);
    }
  },
};
