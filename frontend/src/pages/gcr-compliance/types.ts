import type { GcrRole, IGcrDomain, IGcrUnavailableDomain } from "@store/api";

export interface IGcrSetupFormValues {
    role: GcrRole | "";
    domain: string;
    version: string;
    subscriberUrl: string;
    subscriberId: string;
    orgId: string;
}

export interface IGcrSetupFormProps {
    domains: IGcrDomain[];
    /** Deployed domain/versions GCR cannot run yet, shown greyed out. */
    unavailable?: IGcrUnavailableDomain[];
    isLoggedIn: boolean;
    isSubmitting: boolean;
    onSubmit: (values: IGcrSetupFormValues) => void | Promise<void>;
}
