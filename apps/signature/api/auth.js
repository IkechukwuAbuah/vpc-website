// Single function for every /auth/* route (vercel.json rewrites /auth/* here).
import { handle } from '../lib/auth.js';

export default {
  fetch(request) {
    return handle(request);
  },
};
