import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { mcpApi } from "./mcp";
import { webHandler } from "./web";

export { UserHub } from "./hub";

const provider = (origin: string) =>
  new OAuthProvider<Env>({
    apiRoute: "/mcp",
    apiHandler: mcpApi as unknown as ExportedHandler<Env> & Pick<Required<ExportedHandler<Env>>, "fetch">,
    defaultHandler: webHandler as unknown as ExportedHandler<Env>,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/token",
    clientRegistrationEndpoint: "/register",
    scopesSupported: ["chatlens:read"],
    requiredScopes: ["chatlens:read"],
    accessTokenTTL: 3600, // short-lived; clients refresh
    refreshTokenTTL: 30 * 24 * 3600,
    resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin], resource_name: "ChatLens (read-only WhatsApp chats)" },
  });

const cache = new Map<string, OAuthProvider<Env>>();

export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const origin = new URL(req.url).origin;
    const p = cache.get(origin) ?? provider(origin);
    cache.set(origin, p);
    return p.fetch(req, env, ctx);
  },
} satisfies ExportedHandler<Env>;
