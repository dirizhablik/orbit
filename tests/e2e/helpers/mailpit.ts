const MAILPIT = "http://127.0.0.1:54324/api/v1";

type Summary = { ID: string; To: { Address: string }[] };

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${MAILPIT}${path}`);
  if (!res.ok) throw new Error(`Mailpit ${path} returned ${res.status}`);
  return (await res.json()) as T;
}

/** Polls Mailpit (up to 10 s) for the newest message to `email` and returns its sign-in link. */
export async function latestMagicLink(email: string): Promise<string> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const { messages } = await getJson<{ messages: Summary[] }>("/messages");
    // Newest first; match the exact recipient so parallel tests never read each other's mail.
    const match = messages.find((m) => m.To.some((t) => t.Address.toLowerCase() === email));
    if (match) {
      const { HTML, Text } = await getJson<{ HTML: string; Text: string }>(`/message/${match.ID}`);
      const link = /https?:\/\/[^\s"'<>]*\/auth\/v1\/verify\?[^\s"'<>]+/.exec(HTML || Text);
      if (link) return link[0].replaceAll("&amp;", "&");
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("No sign-in email arrived within 10 s");
}
