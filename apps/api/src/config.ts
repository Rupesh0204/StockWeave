import { z } from "zod";

// Local development uses a single-label hostname, which z.httpUrl rejects.
export const frontendOrigin = z
  .url({ protocol: /^https?$/ })
  .transform((value) => new URL(value).origin);
