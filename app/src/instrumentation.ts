export async function register() {
  // Node only: the mail sender uses Prisma and SMTP, which the edge runtime cannot load.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startMailSender } = await import("./instrumentation-node");
    await startMailSender();
  }
}
