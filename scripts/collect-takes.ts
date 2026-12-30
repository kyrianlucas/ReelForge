/**
 * Fetches finished takes from the real fal.ai every few seconds.
 * Only for your own computer: fal can't send its messages to localhost, so we ask instead.
 */
const address = `${process.env.SITE_URL}/api/jobs/run?collect`;
const headers = { Authorization: `Bearer ${process.env.CRON_SECRET}` };
console.log("Collecting finished takes. Keep this open while you create, and press Ctrl + C to stop.");

let last = "";
const say = (text: string) => {
  if (text !== last) console.log(new Date().toLocaleTimeString(), text);
  last = text;
};

for (;;) {
  try {
    const response = await fetch(address, { method: "POST", headers });
    if (response.ok) {
      const { collected } = (await response.json()) as { collected: Record<string, string> };
      const takes = Object.entries(collected).map(([id, state]) => `${id.slice(0, 8)}: ${state}`);
      say(takes.join(", ") || "Nothing is waiting.");
    } else {
      say(`The site answered ${response.status}. Look at the terminal where it runs.`);
    }
  } catch {
    say("The site isn't running. Start it with: npm run dev");
  }
  await new Promise((resolve) => setTimeout(resolve, 5000));
}

export {};