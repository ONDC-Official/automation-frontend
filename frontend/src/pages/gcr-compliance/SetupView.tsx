import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import Spinner from "@components/Shadcn/Spinner";
import { ROUTES } from "@constants/routes";
import { useAuth } from "@hooks/useAuth";
import { useCreateGcrSessionMutation, useGetGcrDomainsQuery } from "@store/api";
import { GuestBanner } from "@pages/gcr-compliance/GuestBanner";
import { SetupForm } from "@pages/gcr-compliance/SetupForm";
import {
    apiErrorMessage,
    isTestingSubscriberUrl,
    testingPartnerPath,
} from "@pages/gcr-compliance/helpers";
import type { IGcrSetupFormValues } from "@pages/gcr-compliance/types";

/** Step 1: who is being tested. Creates the GCR session and opens the run view. */
export const SetupView = () => {
    const navigate = useNavigate();
    const { user } = useAuth();
    const { data, isLoading, isError } = useGetGcrDomainsQuery();
    const [createGcrSession, { isLoading: isSubmitting }] = useCreateGcrSessionMutation();

    const onSubmit = async (values: IGcrSetupFormValues) => {
        if (!values.role) return;
        const subscriberUrl = values.subscriberUrl.trim().replace(/\/+$/, "");
        const sendsSubscriberId =
            values.role === "seller" && !isTestingSubscriberUrl(subscriberUrl);
        try {
            const { sessionId, testingPartner } = await createGcrSession({
                role: values.role,
                domain: values.domain,
                version: values.version,
                subscriberUrl,
                ...(sendsSubscriberId ? { subscriberId: values.subscriberId.trim() } : {}),
                orgId: values.orgId || undefined,
                userId: user?.username,
            }).unwrap();
            // as in scenario testing: the mock app's session opens in its own tab
            if (testingPartner && !window.open(testingPartnerPath(testingPartner), "_blank")) {
                toast.error(
                    "Your browser blocked the popup. Open the mock app from the link on this page."
                );
            }
            navigate(`${ROUTES.GCR_COMPLIANCE}?sessionId=${encodeURIComponent(sessionId)}`);
        } catch (e) {
            toast.error(apiErrorMessage(e, "Error while creating session"));
            console.error("error while creating GCR session", e);
        }
    };

    return (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-5 py-8 sm:px-8">
            <div>
                <h1 className="text-h6 font-bold text-text-primary">GCR Compliance</h1>
                <p className="text-body-2 text-text-secondary">
                    The workbench acts as the Global Cache Repository (GCR) and runs the GCR test
                    cases against your app.
                </p>
            </div>

            {user ? null : <GuestBanner />}

            <section className="rounded-2xl border border-n-30 bg-n-0 p-5 dark:border-border-default dark:bg-surface-elevated">
                {isLoading ? (
                    <Spinner className="mx-auto size-8 text-brand-normal" />
                ) : isError ? (
                    <p className="text-body-2 text-error-500">
                        Couldn&apos;t load the GCR domains. Please try again.
                    </p>
                ) : (
                    <SetupForm
                        domains={data?.domains ?? []}
                        unavailable={data?.unavailable ?? []}
                        isLoggedIn={Boolean(user)}
                        isSubmitting={isSubmitting}
                        onSubmit={onSubmit}
                    />
                )}
            </section>
        </div>
    );
};
