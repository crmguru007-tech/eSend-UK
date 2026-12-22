import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { WebsiteEnquiries } from "@/components/admin/WebsiteEnquiries";

/** eSEND 360 website: enquiries sent from the public contact form. Platform administrators only. */
export default async function EnquiriesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "SYSTEM_ADMIN") redirect("/app");
  return (
    <div className="rise-in mx-auto max-w-5xl space-y-4">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight">Website enquiries</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">
          Messages sent through the contact form on the eSEND 360 website. They hold the sender&apos;s contact details only, never pupil data.
        </p>
      </div>
      <WebsiteEnquiries />
    </div>
  );
}
