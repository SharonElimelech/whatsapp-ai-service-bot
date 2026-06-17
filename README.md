# WhatsApp AI Customer-Service Bot

A Node.js / Express backend that runs a customer-service agent over WhatsApp.
It receives messages through the **WhatsApp Cloud API**, answers with **Claude**
using a *strict, predefined knowledge base*, and escalates to a **human callback**
through a tool call that POSTs to a business webhook (Make.com / Zapier / n8n).

> This is a **public, sanitized showcase** of a bot I built and ran in production
> for a real business. Secrets, customer data and the client's private knowledge
> base have been removed; `solutions.js` ships with generic example content.

## Highlights

- **Agentic tool loop** — the model answers normally, or calls a `schedule_callback`
  tool when it can't resolve an issue; the server runs the tool and lets the model
  produce its confirmation reply.
- **Strict knowledge base** — a system-prompt policy forbids the model from inventing
  fixes, prices or policies; anything not covered is escalated to a human.
- **Prompt caching** — the large static prompt is sent with `cache_control`, cutting
  input cost ~90% on every call after the first.
- **Secure webhooks** — verifies Meta's `X-Hub-Signature-256` HMAC signature on every
  request and acks within ~5s, then processes asynchronously so Meta won't retry.
- **Robust delivery** — message-id de-duplication (Meta re-delivers) and a per-sender
  rate limit to guard against spam and runaway LLM cost.

## Flow

```
Customer (WhatsApp)
   │  message
   ▼
Meta Cloud API ──POST──► /webhook (Express)
                          │  verify signature, ack 200, process async
                          ▼
                       Claude (LLM)
                          ├─ asks troubleshooting questions
                          ├─ offers ONLY approved solutions
                          └─ tool: schedule_callback ──► POST business webhook
                                                          │
                                                          ▼
                          reply sent back to the customer
```

## Project layout

| File             | Purpose                                                              |
| ---------------- | ------------------------------------------------------------------- |
| `server.js`      | Express server, webhook routes, request glue                        |
| `whatsapp.js`    | Verify webhook + signature, parse incoming messages, send messages  |
| `llm.js`         | System prompt, `schedule_callback` tool, the agent loop             |
| `notify.js`      | POST callback details to the business webhook                       |
| `store.js`       | In-memory conversation history, de-dup and rate limiting (async)    |
| `solutions.js`   | **Edit this** — your situations + approved solutions (example data) |

## Setup

```bash
npm install
cp .env.example .env   # then fill in your own values
npm run dev            # or: npm start
```

### Connect the WhatsApp webhook

1. Expose the server publicly (dev): `ngrok http 3000` and copy the HTTPS URL.
2. Meta App Dashboard → WhatsApp → Configuration → Webhook → Edit.
   - **Callback URL:** `https://YOUR_PUBLIC_URL/webhook`
   - **Verify token:** the same value as `WHATSAPP_VERIFY_TOKEN`
   - Subscribe to the **messages** field.
3. Send a WhatsApp message to your test number — it hits `POST /webhook`.

## Environment variables (`.env`)

| Var                        | What it is                                                       |
| -------------------------- | --------------------------------------------------------------- |
| `PORT`                     | Server port (default 3000)                                      |
| `WHATSAPP_TOKEN`           | Access token from Meta App → WhatsApp → API Setup               |
| `WHATSAPP_PHONE_NUMBER_ID` | Phone number ID from the same page                              |
| `WHATSAPP_API_VERSION`     | Graph API version, e.g. `v21.0`                                 |
| `WHATSAPP_VERIFY_TOKEN`    | A secret string you invent; paste it into Meta's webhook config |
| `WHATSAPP_APP_SECRET`      | App Secret — verifies webhook signatures                        |
| `ANTHROPIC_API_KEY`        | Your Anthropic API key                                          |
| `ANTHROPIC_MODEL`          | Model id, default `claude-sonnet-4-6`                           |
| `BUSINESS_WEBHOOK_URL`     | Make.com / Zapier / n8n webhook that receives callback requests |

## Customize the bot

Edit `solutions.js`. Each entry is one situation with its questions and the only
solutions the bot may offer. The system prompt forbids inventing fixes outside this
file — anything uncovered is routed to a human callback.

## Business notification payload

When `schedule_callback` fires, `notify.js` POSTs this JSON to `BUSINESS_WEBHOOK_URL`:

```json
{
  "customer_phone": "15551234567",
  "customer_name": "Jane",
  "preferred_day": "Monday",
  "preferred_time": "3pm",
  "issue_summary": "Order hasn't arrived, tracking link shows no movement.",
  "requested_at": "2026-06-08T12:00:00.000Z"
}
```

`customer_phone` comes from the WhatsApp payload, not from the model — the bot never
asks the customer for it.

## Production notes

- Swap `store.js` for Redis/a DB (keep the same async interface) — the in-memory store
  resets on restart and won't share state across instances.
- The webhook ACKs `200` immediately, then processes asynchronously, so Meta won't retry.
- Signature verification is skipped if `WHATSAPP_APP_SECRET` is unset (dev convenience) —
  always set it in production.

## License

MIT
