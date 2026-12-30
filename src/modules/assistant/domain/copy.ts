// Import-free, so the sheet's client bundle takes these two strings without the server's ask code.

/** The chip that opens the free-time picker; the sheet sends it as a picker ask, never to the AI. */
export const FREE_TIME_CHIP = "What should I do with my free time?";
/** Shown on rules answers once the AI cap is reached; the sheet shows it once per conversation. */
export const CAP_NOTE = "You've used today's AI questions.";
