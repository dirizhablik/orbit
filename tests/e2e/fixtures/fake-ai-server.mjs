// E2E only: an OpenAI-compatible chat completions API with canned replies, so the E2E never calls
// a real provider. It reads the last user message ({ question, snapshot }) and the history before
// it. It never logs request bodies.
import { createServer } from "node:http";

const PORT = 4011;
/** Minutes of a local wall time "YYYY-MM-DD HH:MM", read as UTC: only differences matter. */
const minutes = (wall) => Date.parse(`${wall.replace(" ", "T")}:00Z`) / 60_000;
const wallAt = (m) => new Date(m * 60_000).toISOString().slice(0, 16).replace("T", " ");

/** The reply for the conversation: { message, asks, proposals }. */
function replyTo(messages) {
  const users = messages.filter((m) => m.role === "user");
  const { question, snapshot } = JSON.parse(users.at(-1).content);
  const asked = question.toLowerCase();
  if (asked.includes("what did i ask")) {
    const first = users.length > 1 ? users[0].content : null;
    const message = first ? `You first asked: "${first}"` : "This is your first question.";
    return { message, asks: false, proposals: [] };
  }
  if (asked.includes("plan my saturday")) {
    // Gym moves to its day's first free hour; Study takes its old time, so Study needs the move.
    const gym = snapshot.events.find((e) => e.title === "Gym");
    const slot =
      gym &&
      snapshot.free.find(
        (f) =>
          f.start.startsWith(gym.start.slice(0, 10)) && minutes(f.end) - minutes(f.start) >= 60,
      );
    if (!slot) return { message: "Saturday looks open.", asks: false, proposals: [] };
    return {
      message: "Move Gym to the morning and study in its place.",
      asks: false,
      proposals: [
        {
          kind: "move_event",
          event: gym.id,
          start: slot.start,
          end: wallAt(minutes(slot.start) + 60),
        },
        { kind: "add_event", title: "Study", start: gym.start, end: gym.end, area: null },
      ],
    };
  }
  return { message: "I'm the fake AI for tests.", asks: false, proposals: [] };
}

createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200).end("ok");
    return;
  }
  if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
    res.writeHead(404).end();
    return;
  }
  if (req.headers.authorization !== "Bearer e2e") {
    res.writeHead(401).end();
    return;
  }
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    let content;
    try {
      content = JSON.stringify(replyTo(JSON.parse(body).messages));
    } catch {
      res.writeHead(400).end();
      return;
    }
    res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }));
  });
}).listen(PORT, "127.0.0.1");
