import CopyIconButton from "@components/CopyIconButton";
import type { IGcrIdentity } from "@store/api";

const IdentityRow = ({ label, value }: { label: string; value: string }) => (
    <div className="flex min-w-0 flex-col gap-1">
        <dt className="text-caption-1 font-semibold text-text-secondary">{label}</dt>
        <dd className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 break-all text-body-2 font-semibold text-text-primary">
                {value}
            </span>
            <CopyIconButton value={value} title={`Copy ${label}`} />
        </dd>
    </div>
);

/** The mock GCR's details the NP must configure on its side before running cases. */
export const IdentityPanel = ({ identity }: { identity: IGcrIdentity }) => (
    <section
        aria-label="Mock GCR details"
        className="rounded-xl border border-n-30 bg-surface-elevated p-4 shadow-xs dark:border-border-default"
    >
        <h2 className="text-body-1 font-bold text-text-primary">Configure on your side</h2>
        <p className="text-body-2 text-text-secondary">
            Set the workbench&apos;s mock GCR as your GCR for this test.
        </p>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2">
            <IdentityRow label="Mock GCR subscriber ID" value={identity.gcrSubscriberId} />
            <IdentityRow label="GCR URL to call" value={identity.gcrUrl} />
            <IdentityRow label="Test buyer ID" value={identity.testBuyerId} />
            {identity.pullUrl ? (
                <IdentityRow label="On-demand pull URL" value={identity.pullUrl} />
            ) : null}
        </dl>
    </section>
);
