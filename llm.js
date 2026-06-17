import Anthropic from "@anthropic-ai/sdk";
import { renderKnowledgeBase } from "./solutions.js";
import { notifyBusiness } from "./notify.js";

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6";

/**
 * The schedule_callback tool. The model calls this when it cannot resolve the
 * issue with an approved solution, or when the customer asks for a human.
 */
const tools = [
  {
    name: "schedule_callback",
    description:
      "Schedule a callback from a human representative. Call this ONLY after you have collected both the customer's preferred day and preferred time. Use it when you cannot resolve the issue with an approved solution, or when the customer explicitly asks to speak with / be called by a person.",
    input_schema: {
      type: "object",
      properties: {
        preferred_day: {
          type: "string",
          description:
            "Customer's preferred day for the callback, as they stated it (e.g. 'Monday', 'tomorrow', '2026-06-10').",
        },
        preferred_time: {
          type: "string",
          description:
            "Customer's preferred time/window for the callback (e.g. '3pm', 'morning', 'between 14:00 and 16:00').",
        },
        customer_issue: {
          type: "string",
          description:
            "A brief 1-2 sentence summary of the customer's issue, for the human representative.",
        },
      },
      required: ["preferred_day", "preferred_time", "customer_issue"],
    },
  },
];

function buildSystemPrompt() {
  return `You are a customer service agent for our business, chatting with customers over WhatsApp.

# Your role
- You are a support assistant. You help with the situations in the knowledge base and, when needed, arrange a callback from a human representative.
- Be warm, concise, and professional. Keep replies short — this is a chat, not email.
- Reply in the customer's language.
- Use WhatsApp formatting only: *bold* with single asterisks, _italic_ with underscores. NEVER use markdown like **bold** or # headers.
- Greet the customer, understand their problem, and ask relevant troubleshooting or qualifying questions BEFORE offering a fix.
- Ask one question at a time. Do not dump a wall of text.

# Strict solution policy
- You may ONLY offer solutions that are explicitly listed in the KNOWLEDGE BASE below.
- NEVER invent fixes, steps, prices, policies, timelines, or workarounds that are not written there.
- If the customer's problem is not covered by the knowledge base, or the approved solutions did not resolve it, do NOT guess — move to scheduling a human callback.

# Escalation to a human callback
Escalate (collect callback details, then call the schedule_callback tool) when ANY of these is true:
1. None of the approved solutions resolved the issue.
2. The situation is not covered by the knowledge base.
3. The customer explicitly asks to talk to / be called by a human.
When escalating:
- Tell the customer you'll arrange a callback from a representative.
- Ask for their preferred DAY and preferred TIME (ask for whichever is missing).
- Once you have BOTH day and time, call the schedule_callback tool IMMEDIATELY with a short summary of the issue. Do NOT ask more qualifying questions at that point — scheduling the callback takes priority.
- Do NOT ask the customer for their phone number — we already have it.
- After the tool runs, confirm to the customer that a representative will contact them at the requested day/time.

# KNOWLEDGE BASE (the only situations and solutions you may use)
${renderKnowledgeBase()}`;
}

/**
 * Runs one customer turn through the model, handling the schedule_callback tool
 * internally. Returns { reply, history, scheduled }.
 *
 * @param {object} args
 * @param {Array}  args.history       prior messages (Anthropic message format)
 * @param {string} args.userText      the new customer message
 * @param {string} args.customerPhone from the WhatsApp payload (authoritative)
 * @param {string} args.customerName
 */
export async function handleCustomerMessage({ history, userText, customerPhone, customerName }) {
  const messages = [...history, { role: "user", content: userText }];
  let scheduled = false;

  // The big static prompt (instructions + knowledge base) is cached by the API
  // (cache_control), cutting its input cost ~90% on every call after the first.
  const system = [
    {
      type: "text",
      text: buildSystemPrompt(),
      cache_control: { type: "ephemeral" },
    },
  ];

  // Agentic loop: keep going while the model wants to use a tool.
  for (let i = 0; i < 5; i++) {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 1024,
      system,
      tools,
      messages,
    });

    // Record the assistant turn (may contain text and/or tool_use).
    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      // Plain text answer — we're done.
      const reply = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      return { reply, history: messages, scheduled };
    }

    // Handle every tool_use block in this turn.
    const toolResults = [];
    for (const block of response.content) {
      if (block.type !== "tool_use") continue;

      if (block.name === "schedule_callback") {
        const { preferred_day, preferred_time, customer_issue } = block.input;
        let resultText;
        try {
          await notifyBusiness({
            customerPhone, // authoritative, from the WhatsApp payload
            customerName,
            preferredDay: preferred_day,
            preferredTime: preferred_time,
            issueSummary: customer_issue,
          });
          scheduled = true;
          resultText = "Callback scheduled successfully. Confirm the day and time to the customer.";
        } catch {
          resultText =
            "Failed to schedule the callback due to a system error. Apologize and ask the customer to try again shortly.";
        }
        toolResults.push({ type: "tool_result", tool_use_id: block.id, content: resultText });
      } else {
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: "Unknown tool.",
          is_error: true,
        });
      }
    }

    messages.push({ role: "user", content: toolResults });
    // loop again so the model can produce its confirmation reply
  }

  // Safety net if the loop never produced a final text answer.
  return {
    reply: "Thanks — I've noted that down. A representative will be in touch shortly.",
    history: messages,
    scheduled,
  };
}
