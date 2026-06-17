import "dotenv/config";
import express from "express";

import {
  verifyWebhook,
  verifySignature,
  parseIncomingMessage,
  parseStatuses,
  sendTextMessage,
} from "./whatsapp.js";
import { handleCustomerMessage } from "./llm.js";
import { alertAdmin } from "./notify.js";
import { getHistory, setHistory, isFirstDelivery, allowMessage } from "./store.js";

const app = express();

// Capture the raw body so we can verify Meta's X-Hub-Signature-256 header.
app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

app.get("/health", (_req, res) => res.send("ok"));

// Webhook verification handshake (Meta calls this once on setup).
app.get("/webhook", verifyWebhook);

// Incoming messages.
app.post("/webhook", async (req, res) => {
  // Reject anything not signed by Meta.
  if (!verifySignature(req)) {
    console.warn("[webhook] invalid signature");
    return res.sendStatus(401);
  }

  // ACK immediately — Meta retries if we don't 200 within ~5s — then process async.
  res.sendStatus(200);

  // Delivery/read status callbacks carry no message body.
  if (parseStatuses(req.body).length) return;

  const msg = parseIncomingMessage(req.body);
  if (!msg) return;

  try {
    // Drop duplicate webhook deliveries (Meta retries / re-delivers).
    if (!(await isFirstDelivery(msg.messageId))) return;

    // Per-sender rate limit — guards against spam and runaway LLM cost.
    if (!(await allowMessage(msg.from))) {
      console.warn("[webhook] rate-limited", msg.from);
      return;
    }

    if (msg.unsupported) {
      await sendTextMessage(
        msg.from,
        "I can only read text messages right now. Please send your question as text and I'll be happy to help."
      );
      return;
    }

    const history = await getHistory(msg.from);
    const { reply, history: newHistory } = await handleCustomerMessage({
      history,
      userText: msg.text,
      customerPhone: msg.from,
      customerName: msg.name,
    });

    // Persist the updated conversation (already includes this turn).
    await setHistory(msg.from, newHistory);
    if (reply) await sendTextMessage(msg.from, reply);
  } catch (err) {
    console.error("[webhook] handler error", err);
    alertAdmin("Error handling a customer WhatsApp message", {
      from: msg.from,
      error: String(err?.message || err),
    });
    try {
      await sendTextMessage(msg.from, "Sorry, something went wrong on our end. Please try again in a moment.");
    } catch {}
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`[server] listening on :${PORT}`));
