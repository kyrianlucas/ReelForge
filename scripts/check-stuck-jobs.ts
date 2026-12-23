/** Runs the stuck-job check once, like the database's timer does. */
const response = await fetch(`${process.env.SITE_URL}/api/jobs/stuck`, {
  method: "POST",
  headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
});
console.log(response.status, await response.text());

export {};
