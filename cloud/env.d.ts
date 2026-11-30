import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { UserHub } from "./src/hub";

declare global {
  interface Env extends Cloudflare.Env {}
  namespace Cloudflare {
    interface Env {
      OAUTH_KV: KVNamespace;
      DATA: KVNamespace;
      USER_HUB: DurableObjectNamespace<UserHub>;
      OAUTH_PROVIDER: OAuthHelpers;
      ENV: string;
      RELAY_TIMEOUT_MS: string;
      RATE_LIMIT_PER_MIN: string;
      SESSION_SECRET: string;
      GOOGLE_CLIENT_ID?: string;
      GOOGLE_CLIENT_SECRET?: string;
    }
  }
}
