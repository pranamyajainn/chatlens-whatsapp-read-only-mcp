import { createHash, createHmac } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

export const home = () => process.env.HOME || homedir();
export const chatlensDir = () => process.env.CHATLENS_HOME || join(home(), ".chatlens");
export const accountsDir = () => join(chatlensDir(), "accounts");
export const archivePath = (accountId: string) => join(accountsDir(), accountId, "archive.db");
export const groupContainersDir = () => join(home(), "Library", "Group Containers");

/** Core Data stores dates as seconds since 2001-01-01 UTC. */
export const CORE_DATA_EPOCH_S = 978307200;
export const coreDataToMs = (s: number) => Math.round((s + CORE_DATA_EPOCH_S) * 1000);
export const msToCoreData = (ms: number) => ms / 1000 - CORE_DATA_EPOCH_S;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const hmac = (key: string, s: string) => createHmac("sha256", key).update(s).digest("hex");

/** Tests and doctor --fixture pin "now" so relative times are deterministic. */
export const now = () => (process.env.CHATLENS_NOW ? Date.parse(process.env.CHATLENS_NOW) : Date.now());
