/**
 * Optional in-app mail sender. With MAIL_SEND_EVERY_SECONDS set (for example 60), queued emails go out on
 * that interval instead of waiting for the nightly job, so invites and set-password links arrive in minutes.
 * Unset: nothing runs here and the nightly job sends them as before.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const seconds = Number(process.env.MAIL_SEND_EVERY_SECONDS || 0);
  if (!Number.isFinite(seconds) || seconds < 10) return;
  const { adapterFromEnv, deliverQueued } = await import("./lib/mail");
  let adapter: ReturnType<typeof adapterFromEnv>;
  try {
    adapter = adapterFromEnv();
  } catch (e) {
    console.error("[mail] not started:", (e as Error).message);
    return;
  }
  if (!adapter) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const out = await deliverQueued(adapter);
      if (out.sent || out.failed) console.info(`[mail] sent=${out.sent} failed=${out.failed} waiting=${out.waiting}`);
    } catch (e) {
      console.error("[mail] delivery failed:", (e as Error).message);
    } finally {
      running = false;
    }
  };
  setInterval(tick, seconds * 1000).unref();
  console.info(`[mail] sending queued emails every ${seconds}s via ${adapter.name}`);
}
