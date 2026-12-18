import { z } from "zod";
import { c, env } from "./db.js";
import { visible } from "./catalog.js";

const faq = {
  buy: "Open a listing, choose Buy now, confirm your address and complete checkout. Each item has one buyer.",
  sell: "Apply from your dashboard with business details and a document. After approval, create a listing and wait for moderation.",
  payment:
    "Stripe handles checkout. Paid orders include a PDF receipt. Request a refund from your order.",
  review:
    "After shipping, confirm delivery in My orders. Each delivered order allows one review.",
  condition:
    "New means unused, like-new means minimal wear, used means visible wear and refurbished means restored.",
  search: "Here are the closest available matches.",
  price:
    "Compare asking prices for the same model, accessories and condition. Check wear and repair costs before choosing.",
};
const intent = z.object({
  topic: z.enum(Object.keys(faq)),
  keywords: z.array(z.string().max(60)).max(10).default([]),
  category: z.string().optional().nullable(),
  location: z.string().max(100).optional().nullable(),
  conditions: z
    .array(z.enum(["used", "new", "like-new", "refurbished"]))
    .default([]),
  min: z.number().nonnegative().nullable().optional(),
  max: z.number().nonnegative().nullable().optional(),
});
async function interpret(messages, categories) {
  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" +
      (env.GEMINI_MODEL || "gemini-flash-lite-latest") +
      ":generateContent",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": env.GEMINI_API_KEY,
      },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        systemInstruction: {
          parts: [
            {
              text:
                "Extract a shopping intent from the latest message, using prior questions for context. Return JSON only. topic is buy, sell, payment, review, condition, search or price. Use price for comparisons. keywords is an array of equivalent product names or synonyms, e.g. bike and bicycle, no generic attributes. For a specific model use its full name. Include category only from " +
                JSON.stringify(categories.map((x) => x.name)) +
                ". Include location, min and max (numbers in BDT) only when requested. conditions is an array of requested values from new, like-new, used, refurbished. Use empty arrays if absent. Never return prose or recommendations.",
            },
          ],
        },
        contents: [{ parts: [{ text: JSON.stringify(messages) }] }],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0,
        },
      }),
    },
  );
  if (!response.ok) throw Error("Provider unavailable");
  const parts = (await response.json()).candidates[0].content.parts;
  return intent.parse(
    JSON.parse(
      parts
        .filter((x) => !x.thought)
        .map((x) => x.text)
        .join(""),
    ),
  );
}
const money = (n) => "৳" + n.toLocaleString("en-US");
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function describe(items, topic, compare) {
  if (!items.length && (topic === "search" || compare))
    return (
      (compare ? faq.price + " " : "") +
      "No matching listings are available. Try a wider price range or another area."
    );
  if (!compare) return faq[topic];

  const first = items[0],
    last = items.at(-1);
  const range =
    items.length === 1
      ? "Only one match is available, " +
        first.title +
        " (" +
        first.condition +
        ") at " +
        money(first.price) +
        ". There is no second listing to compare."
      : "The lowest match is " +
        first.title +
        " (" +
        first.condition +
        ") at " +
        money(first.price) +
        ". The highest is " +
        last.title +
        " (" +
        last.condition +
        ") at " +
        money(last.price) +
        ". The difference is " +
        money(last.price - first.price) +
        ".";
  return range + " " + faq.price + " " + faq.condition;
}
export async function assistant({ body }, res) {
  const messages = z
    .array(z.string().trim().min(1).max(600))
    .min(1)
    .max(6)
    .parse(body.messages);
  const categories = await c("categories")
    .find({ isActive: true })
    .project({ name: 1 })
    .toArray();
  const q = messages.at(-1).toLowerCase().replaceAll(",", "");
  const filter = await visible();
  let parsed;
  if (env.GEMINI_API_KEY) {
    try {
      parsed = await interpret(messages, categories);
    } catch {
      console.warn("Assistant switched to catalogue search");
    }
  }
  const comparison =
    /compar|pric|cost|cheaper|versus|\bvs\b/.test(q) ||
    parsed?.topic === "price";
  let topic =
    parsed?.topic || Object.keys(faq).find((x) => q.includes(x)) || "search";
  const category = categories.find(
    (x) => x.name === parsed?.category || q.includes(x.name.toLowerCase()),
  );
  const terms = parsed?.keywords?.filter(Boolean) || [];
  if (!parsed) {
    const products = [
      "headphone",
      "bike",
      "bicycle",
      "chair",
      "phone",
      "sofa",
      "backpack",
      "watch",
      "camera",
      "shoe",
      "book",
      "laptop",
      "notebook",
      "coffee",
    ];
    for (const word of products)
      if (new RegExp("\\b" + word + "s?\\b").test(q)) terms.push(word);
    if (q.includes("iphone")) terms.push("iphone");
    if (terms.includes("laptop")) terms.push("notebook");
    if (!terms.length && !category && topic === "search") terms.push(q);
  }
  if (terms.some((term) => /^bikes?$/i.test(term))) terms.push("bicycle");
  if (terms.some((term) => /^headphones?$/i.test(term)))
    terms.push("headphone");
  const location =
    parsed?.location ||
    q.match(/\b(dhaka|sylhet|chattogram|banani|dhanmondi)\b/)?.[0];
  const max = Number(
    q.match(/(?:under|below|max)\s*৳?\s*(\d+)/)?.[1] ?? parsed?.max ?? 1e8,
  );
  filter.price = { $gte: parsed?.min ?? 0, $lte: max };
  if (location) filter.location = { $regex: escape(location), $options: "i" };
  const conditions =
    parsed?.conditions || q.match(/\b(like-new|new|used|refurbished)\b/g);
  if (conditions?.length) filter.condition = { $in: conditions };
  if (terms.length) {
    const pattern = { $regex: terms.map(escape).join("|"), $options: "i" };
    filter.$or = [{ title: pattern }, { description: pattern }];
  } else if (category) filter.categoryId = category._id;
  const products =
    terms.length || category || location || comparison || topic === "search";
  const items = products
    ? await c("listings")
        .find(filter)
        .project({
          title: 1,
          condition: 1,
          price: 1,
          categoryId: 1,
          location: 1,
        })
        .sort({ price: 1, _id: 1 })
        .toArray()
    : [];
  const result =
    items.length > 4 && comparison
      ? [...items.slice(0, 3), items.at(-1)]
      : items.slice(0, 4);
  res.json({
    reply:
      (parsed ? "" : "Catalogue search · ") +
      describe(items, topic, comparison),
    items: result,
    category:
      category || categories.find((x) => x._id.equals(items[0]?.categoryId)),
  });
}
