import { chmod, mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  buildGostConfig,
  loadMullvadServerManifest,
} from "../dist/helpers/integration/mullvad-servers.js";

const manifest = loadMullvadServerManifest();
const enabledRelays = manifest.relays.filter(relay => relay.enabled);
if (enabledRelays.length === 0) {
  throw new Error("No enabled Mullvad SOCKS5 relays are configured in MULLVAD_SERVERS_FILE.");
}

const outputPath = resolve(process.env.PROVIDER_EGRESS_GOST_CONFIG_PATH || "/config/provider-egress-gost.json");
const outputDirectory = dirname(outputPath);
const temporaryPath = outputPath + ".tmp";
const document = JSON.stringify(buildGostConfig(manifest), null, 2) + "\n";

await mkdir(outputDirectory, { recursive: true, mode: 0o755 });
await writeFile(temporaryPath, document, { encoding: "utf8", mode: 0o444 });
await chmod(temporaryPath, 0o444);
await rename(temporaryPath, outputPath);

process.stdout.write("Generated GOST configuration for " + enabledRelays.length + " Mullvad exits.\n");
