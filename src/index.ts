export interface Env {
  AI: Ai;
  TELEGRAM_BOT_TOKEN: string;
  BOT_SECRET: string;
}

interface WikiEntry {
  description: string;
  words: string[];
}

const TELEGRAM_API = (token: string, method: string) =>
  `https://api.telegram.org/bot${token}/${method}`;


function escapeMd(text: string): string {
  return text.replace(/[_*[\]()~`>#+\-=|{}.!]/g, "\\$&");
}


async function getWikiEntry(word: string, env: Env): Promise<WikiEntry> {
  const response = await env.AI.run("@cf/google/gemma-4-26b-a4b-it", {
    messages: [
      {
        role: "system",
        content:
          "You are a concise encyclopedia. For any word, output a JSON object with two fields: \"description\" (1-2 sentence factual summary) and \"related\" (array of exactly 5 closely related single words). Output ONLY the JSON object.",
      },
      {
        role: "user",
        content: word,
      },
    ],
    max_completion_tokens: 512,
    temperature: 0.3,
  });

  try {
    let text: string;
    const r = response as Record<string, unknown>;
    console.log("[AI raw response]", JSON.stringify(r).slice(0, 500));

    if (typeof r.response === "string") {
      text = r.response;
    } else if (r.choices && Array.isArray(r.choices) && r.choices[0]) {
      const choice = r.choices[0] as Record<string, unknown>;
      const msg = (choice as { message?: Record<string, unknown> }).message ?? {};
      text = String(msg.content ?? msg.reasoning ?? choice.text ?? "");
    } else {
      throw new Error("Unknown response shape");
    }

    text = text.trim();


    const match = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (match) {
      const parsed = JSON.parse(match[0]);
      if (Array.isArray(parsed)) {
        return {
          description: `A concept related to *${word}*.`,
          words: parsed.slice(0, 5).map(String),
        };
      }
      return {
        description: String(parsed.description ?? `A concept related to *${word}*.`),
        words: Array.isArray(parsed.related)
          ? parsed.related.slice(0, 5).map(String)
          : [],
      };
    }
  } catch {
    /* fallback below */
  }

  return {
    description: `A concept related to *${word}*.`,
    words: ["knowledge", "concept", "idea", "theory", "discovery"],
  };
}


async function sendWikiMessage(
  chatId: number,
  entry: WikiEntry,
  env: Env,
) {
  const keyboard = {
    inline_keyboard: [
      entry.words.slice(0, 3).map((w) => ({ text: w, callback_data: w })),
      entry.words.slice(3).map((w) => ({ text: w, callback_data: w })),
    ],
  };

  const text = `📖 *${escapeMd(entry.words[0] ?? "wiki")}*\n\n${escapeMd(entry.description)}\n\n_→ Explore related concepts:_`;

  await fetch(TELEGRAM_API(env.TELEGRAM_BOT_TOKEN, "sendMessage"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "MarkdownV2",
      reply_markup: keyboard,
    }),
  });
}


async function editWikiMessage(
  chatId: number,
  messageId: number,
  entry: WikiEntry,
  env: Env,
) {
  const keyboard = {
    inline_keyboard: [
      entry.words.slice(0, 3).map((w) => ({ text: w, callback_data: w })),
      entry.words.slice(3).map((w) => ({ text: w, callback_data: w })),
    ],
  };

  const text = `📖 *${escapeMd(entry.words[0] ?? "wiki")}*\n\n${escapeMd(entry.description)}\n\n_→ Explore related concepts:_`;

  await fetch(TELEGRAM_API(env.TELEGRAM_BOT_TOKEN, "editMessageText"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "MarkdownV2",
      reply_markup: keyboard,
    }),
  });
}


async function answerCallbackQuery(queryId: string, env: Env) {
  await fetch(TELEGRAM_API(env.TELEGRAM_BOT_TOKEN, "answerCallbackQuery"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: queryId }),
  });
}


async function registerWebhook(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const override = url.searchParams.get("url");
  let webhookUrl: string;
  if (override) {
    webhookUrl = override;
  } else {
    const proto = request.headers.get("X-Forwarded-Proto");
    const host = proto ? request.headers.get("Host") : null;
    const origin = host && proto ? `${proto}://${host}` : url.origin;
    webhookUrl = `${origin}/webhook`;
  }

  const res = await fetch(
    TELEGRAM_API(env.TELEGRAM_BOT_TOKEN, "setWebhook"),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: env.BOT_SECRET,
        allowed_updates: ["message", "callback_query"],
      }),
    },
  );

  const data = (await res.json()) as Record<string, unknown>;
  return new Response(JSON.stringify(data), { status: 200 });
}


export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);


    if (url.pathname === "/debug/ai") {
      const word = url.searchParams.get("word") || "universe";
      const entry = await getWikiEntry(word, env);
      return Response.json({ word, entry });
    }


    if (url.pathname === "/registerWebhook") {
      return registerWebhook(request, env);
    }


    if (url.pathname === "/webhook" && request.method === "POST") {
      const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
      if (secret !== env.BOT_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }

      const update = (await request.json()) as {
        message?: { text?: string; chat: { id: number } };
        callback_query?: {
          id: string;
          data: string;
          message: { chat: { id: number }; message_id: number };
        };
      };

      if (update.message?.text) {
        const chatId = update.message.chat.id;
        const text =
          update.message.text.replace("/start", "").trim() || "universe";
        const word = text.split(" ")[0];

        const entry = await getWikiEntry(word, env);
        await sendWikiMessage(chatId, entry, env);
      }

      if (update.callback_query) {
        const query = update.callback_query;
        const chatId = query.message.chat.id;
        const messageId = query.message.message_id;
        const word = query.data;

        const entry = await getWikiEntry(word, env);
        await editWikiMessage(chatId, messageId, entry, env);
        await answerCallbackQuery(query.id, env);
      }

      return new Response("OK", { status: 200 });
    }

    return new Response("Infinite Wiki Bot", { status: 200 });
  },
};
