import { api } from './api.js';

export const SESSION_EXPIRED = 'kiosk:admin-session-expired';

// Keep every admin request, including receipt review, behind the same cookie guard.
export async function adminApi(path, options) {
  try {
    return await api(path, options);
  } catch (error) {
    if (error.status === 401 && path !== '/api/admin/login' && !options?.signal?.aborted) {
      window.dispatchEvent(new Event(SESSION_EXPIRED));
    }
    throw error;
  }
}
