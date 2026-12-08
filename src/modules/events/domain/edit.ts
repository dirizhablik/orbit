import { z } from "zod";

/** http(s) only: a link is rendered as an href, so a script scheme must never get in. */
export const MeetingLinkSchema = z
  .string()
  .trim()
  .max(2048)
  .regex(/^https?:\/\/\S+$/i);
