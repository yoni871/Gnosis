// Shared location of the bundle-stats file written by check-build.js and
// read by check-bundle-budgets.js. It lives under node_modules/.cache, so
// it is never committed and never deployed with dist/.
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
export const DEFAULT_STATS_FILE = path.join(root, "node_modules", ".cache", "gnosis-bundle-stats.json");
