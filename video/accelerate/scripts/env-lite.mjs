// ROOT only, for scripts that need no ElevenLabs key.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
