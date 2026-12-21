import { useForm } from "react-hook-form";
import { Button } from "@components/Shadcn/Button";
import { ComboBox } from "@components/Shadcn/ComboBox";
import { TextField } from "@components/Shadcn/TextField";
import { FieldGroup } from "@components/Shadcn/TextField/field";
import { CurrentOrganisation } from "@pages/scenario/OrganisationField";
import { getScenarioDomainLabel } from "@pages/scenario/constants";
import {
    ROLE_OPTIONS,
    SUBSCRIBER_URL_HINT,
    UNAVAILABLE_DOMAINS_HINT,
} from "@pages/gcr-compliance/constants";
import {
    availableVersions,
    domainOptions,
    isTestingSubscriberUrl,
    versionOptions,
} from "@pages/gcr-compliance/helpers";
import type { IGcrSetupFormProps, IGcrSetupFormValues } from "@pages/gcr-compliance/types";

const DEFAULT_VALUES: IGcrSetupFormValues = {
    role: "",
    domain: "",
    version: "",
    subscriberUrl: "",
    subscriberId: "",
    orgId: "",
};

export const SetupForm = ({
    domains,
    unavailable = [],
    isLoggedIn,
    isSubmitting,
    onSubmit,
}: IGcrSetupFormProps) => {
    const { control, handleSubmit, watch, setValue } = useForm<IGcrSetupFormValues>({
        defaultValues: DEFAULT_VALUES,
    });
    const watchedDomain = watch("domain");
    // A testing run has no app of its own, so no subscriber ID to ask for.
    const needsSubscriberId =
        watch("role") === "seller" && !isTestingSubscriberUrl(watch("subscriberUrl"));
    const versions = versionOptions(domains, unavailable, watchedDomain);

    // A domain's only available version is picked straight away.
    const onDomainChange = (domain: string) => {
        const available = availableVersions(domains, domain);
        setValue("version", available.length === 1 ? available[0] : "");
    };

    return (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {isLoggedIn ? <CurrentOrganisation control={control} name="orgId" /> : null}

            <FieldGroup className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
                <ComboBox
                    control={control}
                    name="role"
                    label="Your role"
                    floatingLabel
                    options={ROLE_OPTIONS}
                    placeholder="Select your role"
                    required
                />
                <TextField
                    control={control}
                    name="subscriberUrl"
                    label="Subscriber URL"
                    required
                    placeholder="https://example.com"
                    floatingLabel
                    description={SUBSCRIBER_URL_HINT}
                    rules={{
                        pattern: {
                            value: /^https?:\/\/.*/i,
                            message: "URL must start with http:// or https://",
                        },
                    }}
                />
                {needsSubscriberId ? (
                    // the on-demand pull URL is shared: the signer's ID picks the session
                    <TextField
                        control={control}
                        name="subscriberId"
                        label="Subscriber ID"
                        required
                        placeholder="seller.example.com"
                        floatingLabel
                        description="The ID your app signs with. It matches your on-demand pull request (S3) to this session."
                        rules={{
                            pattern: {
                                value: /^\s*[A-Za-z0-9._:-]+\s*$/,
                                message: "Enter the subscriber ID, not a URL",
                            },
                        }}
                    />
                ) : null}
                <ComboBox
                    control={control}
                    name="domain"
                    label="Domain"
                    floatingLabel
                    options={domainOptions(domains, unavailable, getScenarioDomainLabel)}
                    placeholder="Select domain"
                    required
                    onValueChange={onDomainChange}
                    tooltip={unavailable.length > 0 ? UNAVAILABLE_DOMAINS_HINT : undefined}
                />
                <ComboBox
                    control={control}
                    name="version"
                    label="Version"
                    floatingLabel
                    options={versions}
                    placeholder="Select version"
                    required
                    disabled={!watchedDomain || versions.length === 1}
                />
            </FieldGroup>

            <div className="flex justify-end pt-2">
                <Button type="submit" size="lg" disabled={isSubmitting}>
                    {isSubmitting ? "Creating..." : "Start compliance run"}
                </Button>
            </div>
        </form>
    );
};
