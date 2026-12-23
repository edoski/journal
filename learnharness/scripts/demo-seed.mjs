// The demo world's seed: private data of this machine, never in this public
// repository. LH_DEMO_SEED names another one.
import os from "node:os";
import path from "node:path";

export const SEED = process.env.LH_DEMO_SEED ?? path.join(os.homedir(), ".local", "share", "chiron", "demo-seed");
