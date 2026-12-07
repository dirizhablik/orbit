import { z } from "zod";
import { UserIdSchema } from "@/modules/shared/domain";

/** Shared by the start and callback routes; the path scopes the cookie to just those two. */
export const OAUTH_COOKIE = "orbit_google_oauth";
export const OAUTH_COOKIE_PATH = "/api/connections/google";

export const OAuthCookieSchema = z.object({
  state: z.string().min(1),
  verifier: z.string().min(1),
  /** Who started the flow: the callback refuses to connect anyone else. */
  userId: UserIdSchema,
});

/** Google requires the exact same redirect URI on the consent request and the code exchange. */
export const googleRedirectUri = (origin: string) => `${origin}${OAUTH_COOKIE_PATH}/callback`;
