import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { BulkGenerator } from "@/components/BulkGenerator";

export const runtime = "nodejs";

export default async function BulkPage() {
    const session = await auth();

    if (!session?.user) {
        redirect("/auth/signin?callbackUrl=/dashboard/bulk");
    }

    // Hurt to killer-feature RESELER — non-RESELER kierujemy na cennik.
    if (session.user.plan !== "RESELER") {
        redirect("/dashboard/pricing");
    }

    return (
        <BulkGenerator
            plan={session.user.plan}
            creditsAvailable={session.user.creditsAvailable ?? 0}
            boostCredits={session.user.boostCredits ?? 0}
        />
    );
}
