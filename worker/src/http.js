// Small helpers shared by the Worker's files.

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

// An error whose message is safe to show to the person.
// retry: true tells the app that trying again later may work.
export function httpError(status, message, { retry = false } = {}) {
  return Object.assign(new Error(message), { status, retry });
}
