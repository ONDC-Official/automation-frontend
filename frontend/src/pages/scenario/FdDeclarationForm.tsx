/* eslint-disable @typescript-eslint/no-explicit-any -- the declaration is free-form JSON, read and
   written by dotted path (getP/setP); its shape is checked by the config service, not here. */
// FLOWGEN (new file): the declaration as a form, one input per capability that changes which flows
//   are generated. Its output is the same JSON the generator validates in fd-contract
//   src/flowgen/declaration.ts, so a field added there needs an input here.
import { ReactNode, createContext, useContext } from "react";

/*
 * The FD 0.1.4 capability declaration as a form: one input per field that changes which flows
 * are generated, in the spec's field names. Everything else (names, licence, rates, signature)
 * is not asked: the workbench reads it at run time.
 */

type Decl = Record<string, any>;
export type Opt = [string, string];

export const GRP: Opt[] = [
    ["DISCOVERY", "Discovery"],
    ["BOOKING", "Booking"],
    ["SERVICING", "Servicing"],
    ["DOCUMENTS", "Documents"],
    ["GRIEVANCE", "Grievance"],
];
const PC: Opt[] = [
    ["REGULAR", "Regular"],
    ["TAX_SAVER", "Tax saver"],
    ["NON_CALLABLE", "Non-callable"],
    ["BULK", "Bulk"],
    ["RECURRING", "Recurring"],
    ["FLEXI", "Flexi"],
];
export const KY: Opt[] = [
    ["ISSUER_HOSTED", "Issuer hosted"],
    ["CKYC_LOOKUP", "CKYC lookup"],
    ["EXISTING_RELATIONSHIP", "Existing relationship"],
    ["NETWORK_KYC_PROVIDER", "Network KYC provider"],
    ["AA_MEDIATED", "AA mediated"],
];
export const PY: Opt[] = [
    ["UPI", "UPI"],
    ["IMPS", "IMPS"],
    ["NET_BANKING", "Net banking"],
];
export const VK: Opt[] = [
    ["BEFORE_FUNDING", "Before funding"],
    ["AFTER_FUNDING", "After funding"],
    ["EITHER", "Either"],
    ["NOT_REQUIRED", "Not required"],
];
export const MO: Opt[] = [
    ["AUTO_RENEW_PRINCIPAL", "Renew principal"],
    ["AUTO_RENEW_PRINCIPAL_AND_INTEREST", "Renew principal + interest"],
    ["CREDIT_TO_LINKED_ACCOUNT", "Credit to account"],
];
const PF: Opt[] = [
    ["CUMULATIVE", "Cumulative"],
    ["MONTHLY", "Monthly"],
    ["QUARTERLY", "Quarterly"],
    ["HALF_YEARLY", "Half-yearly"],
    ["ANNUAL", "Annual"],
];
export const SV: Opt[] = [
    ["MATURITY_INSTRUCTION_UPDATE", "Maturity instruction update"],
    ["NOMINEE_UPDATE", "Nominee update"],
    ["PAYOUT_ACCOUNT_CHANGE", "Payout account change"],
    ["PREMATURE_FULL_WITHDRAWAL", "Premature withdrawal"],
    ["DOCUMENT_REQUEST", "Document request"],
    ["TAX_DECLARATION_SUBMIT", "Tax declaration"],
    ["PARTIAL_WITHDRAWAL", "Partial withdrawal"],
    ["CLAIM_INITIATE", "Claim"],
    ["LIEN_MARK", "Lien mark"],
    ["LIEN_RELEASE", "Lien release"],
    ["LOAN_AGAINST_DEPOSIT", "Loan against deposit"],
    ["RE_KYC", "Re-KYC"],
];
const EC: Opt[] = [
    ["INDIVIDUAL_RESIDENT", "Resident individual"],
    ["INDIVIDUAL_NRI", "NRI"],
    ["INDIVIDUAL_MINOR", "Minor"],
    ["HUF", "HUF"],
    ["CORPORATE", "Corporate"],
    ["TRUST", "Trust"],
    ["SOCIETY", "Society"],
    ["PARTNERSHIP_FIRM", "Partnership firm"],
    ["LLP", "LLP"],
    ["SOLE_PROPRIETORSHIP", "Sole proprietorship"],
];
const NM: Opt[] = [
    ["SIMULTANEOUS", "Simultaneous"],
    ["SUCCESSIVE", "Successive"],
];
const NA: Opt[] = [
    ["ELECTRONIC_SIGNATURE", "Electronic signature"],
    ["AADHAAR_E_AUTHENTICATION", "Aadhaar e-auth"],
    ["INTERNET_BANKING_2FA", "Internet banking 2FA"],
    ["MOBILE_BANKING_2FA", "Mobile banking 2FA"],
    ["WET_SIGNATURE", "Wet signature"],
];

/** x-fd-reserved-values in FD 0.1.4: named in the spec, not usable in this release. */
const RES = new Set([
    "TAX_SAVER",
    "NON_CALLABLE",
    "BULK",
    "RECURRING",
    "FLEXI",
    "HUF",
    "CORPORATE",
    "TRUST",
    "SOCIETY",
    "PARTNERSHIP_FIRM",
    "LLP",
    "SOLE_PROPRIETORSHIP",
    "NETWORK_KYC_PROVIDER",
    "AA_MEDIATED",
    "CLAIM_INITIATE",
    "LIEN_MARK",
    "LIEN_RELEASE",
    "LOAN_AGAINST_DEPOSIT",
    "RE_KYC",
]);
export const ACTIVE = (l: Opt[]) => l.filter(([v]) => !RES.has(v));

const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const getP = (o: Decl, p: string): any =>
    p.split(".").reduce((x: any, k) => (x == null ? x : x[k]), o);
function setP(o: Decl, p: string, v: unknown): void {
    const ks = p.split(".");
    let x: any = o;
    for (const k of ks.slice(0, -1)) {
        if (x[k] == null || typeof x[k] !== "object") x[k] = /^\d+$/.test(k) ? [] : {};
        x = x[k];
    }
    if (v === undefined) delete x[ks[ks.length - 1]];
    else x[ks[ks.length - 1]] = v;
}
const money = (n: string) =>
    n.trim() === "" ? undefined : { amount: Number(n).toFixed(2), currency: "INR", minorUnits: 2 };
const days = (n: string) => (n.trim() === "" ? undefined : { duration: Number(n), unit: "DAY" });
const nowTs = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 19) + "+05:30";

/** "12 MONTH, 400 DAY, 2 YEAR" ↔ [{duration, unit}] */
const tenuresText = (v: unknown) =>
    arr(v)
        .map((t) => `${t?.duration ?? ""} ${t?.unit ?? ""}`.trim())
        .join(", ");
const parseTenures = (s: string) =>
    s
        .split(/[,\n]/)
        .map((x) => x.trim())
        .filter(Boolean)
        .map((x) => {
            const m = /^(\d+)\s*([A-Za-z]+)?$/.exec(x);
            const u = (m?.[2] ?? "MONTH").toUpperCase().replace(/S$/, "");
            const unit = u.startsWith("D") ? "DAY" : u.startsWith("Y") ? "YEAR" : "MONTH";
            return m ? { duration: Number(m[1]), unit } : null;
        })
        .filter(Boolean);

const slaText = (v: unknown) =>
    arr(v)
        .map((x) => `${x?.obligation ?? ""} | ${x?.window ?? ""}`)
        .join("\n");
const parseSla = (s: string) =>
    s
        .split("\n")
        .map((l) => l.split("|").map((x) => x.trim()))
        .filter(([o, w]) => o || w)
        .map(([obligation, window]) => ({ obligation, window }));
const fcText = (v: unknown) =>
    arr(v)
        .flatMap((x) =>
            ["maxLength", "minLength", "pattern", "enumSubset"]
                .filter((k) => x?.[k] != null)
                .map(
                    (k) =>
                        `${x.field ?? ""} | ${k} | ${k === "enumSubset" ? arr(x[k]).join(", ") : x[k]}`
                )
        )
        .join("\n");
const parseFc = (s: string) =>
    s
        .split("\n")
        .map((l) => l.split("|").map((x) => x.trim()))
        .filter(([f, k]) => f && k)
        .map(([field, k, v = ""]) => ({
            field,
            [k]:
                k === "enumSubset"
                    ? v
                          .split(",")
                          .map((x) => x.trim())
                          .filter(Boolean)
                    : k === "pattern"
                      ? v
                      : Number(v),
        }));

/** A scheme as a new issuer scheme starts: booking-ready, one of each. */
export const newScheme = (n: number) => ({
    schemeId: `SCH-${n}`,
    productClass: "REGULAR",
    effectiveFrom: nowTs(),
    tenureOptions: [{ duration: 12, unit: "MONTH" }],
    amountBounds: { min: money("10000"), max: money("1000000"), multiples: money("1000") },
    payoutFrequencies: ["CUMULATIVE"],
    maturityOptionsSupported: ["CREDIT_TO_LINKED_ACCOUNT"],
    prematureWithdrawal: { allowed: true },
    capabilities: {
        entityClassesAccepted: ["INDIVIDUAL_RESIDENT"],
        kycMethodsAccepted: ["ISSUER_HOSTED"],
        paymentModesAccepted: ["UPI"],
        servicingActionsSupported: [],
        vkycSequencing: "NOT_REQUIRED",
        etbCheckSupported: false,
        nomination: {
            maxNominees: 1,
            modesSupported: ["SIMULTANEOUS"],
            authenticationMethodsAccepted: ["AADHAAR_E_AUTHENTICATION"],
        },
        autoRenewalSupported: false,
        loanAgainstDepositSupported: false,
        sameDayCancellationAfterBooking: { allowed: false },
    },
});

/** An empty declaration for a role, ready to fill. */
export const blankDeclaration = (
    role: "INVESTOR_APP" | "DEPOSIT_ISSUER",
    subscriberId?: string
): Decl =>
    role === "DEPOSIT_ISSUER"
        ? {
              participant: {
                  role,
                  ...(subscriberId ? { subscriberId } : {}),
                  actionGroups: ["BOOKING"],
                  capabilities: { etbCheckSupported: false },
              },
              schemes: [newScheme(1)],
          }
        : {
              participant: {
                  role,
                  ...(subscriberId ? { subscriberId } : {}),
                  actionGroups: ["BOOKING"],
                  capabilities: {
                      etbCheckSupported: false,
                      kycMethodsAccepted: ["ISSUER_HOSTED"],
                      paymentModesAccepted: ["UPI"],
                      servicingActionsSupported: [],
                  },
              },
              schemes: [],
          };

/* ---------- small pieces ---------- */

export const Fieldset = ({
    title,
    field,
    why,
    children,
}: {
    title: string;
    field?: string;
    why?: string;
    children: ReactNode;
}) => (
    <fieldset className="mb-3">
        <legend className="mb-1 text-sm font-semibold text-gray-800">
            {title}{" "}
            {field && <code className="text-[11px] font-normal text-gray-500">{field}</code>}
        </legend>
        {why && <p className="-mt-0.5 mb-1.5 text-xs text-gray-500">{why}</p>}
        {children}
    </fieldset>
);

export const chipCls = (on: boolean, res: boolean) =>
    `inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] ${
        on ? "border-sky-600 bg-sky-50" : "border-gray-300 bg-white"
    } ${res ? "border-dashed text-gray-500" : ""}`;

const inputCls = "h-9 rounded-md border border-gray-300 bg-white px-2 text-sm";

const Labeled = ({ label, children }: { label: string; children: ReactNode }) => (
    <label className="grid gap-1 text-xs font-semibold text-gray-700">
        {label}
        {children}
    </label>
);

/*
 * The inputs live outside the form component: defined inside it they would be new components on
 * every render, so React would recreate each input and lose the focus and any text being typed.
 */
const DeclCtx = createContext<{ D: Decl; update: (p: string, v: unknown) => void }>({
    D: {},
    update: () => undefined,
});

const Chips = ({ p, items, radio }: { p: string; items: Opt[]; radio?: boolean }) => {
    const { D, update } = useContext(DeclCtx);
    const cur = getP(D, p);
    return (
        <div className="flex flex-wrap gap-1.5">
            {items.map(([v, t]) => {
                const on = radio ? cur === v : arr(cur).includes(v);
                return (
                    <label key={v} className={chipCls(on, RES.has(v))}>
                        <input
                            type={radio ? "radio" : "checkbox"}
                            className="accent-sky-600"
                            checked={on}
                            onChange={(e) =>
                                update(
                                    p,
                                    radio
                                        ? v
                                        : e.target.checked
                                          ? [...arr(cur).filter((x) => x !== v), v]
                                          : arr(cur).filter((x) => x !== v)
                                )
                            }
                        />
                        {t}
                        {RES.has(v) && (
                            <i className="text-[10px] not-italic text-amber-700">reserved</i>
                        )}
                    </label>
                );
            })}
        </div>
    );
};

const Flag = ({ p, label }: { p: string; label: string }) => {
    const { D, update } = useContext(DeclCtx);
    return (
        <label className={chipCls(!!getP(D, p), false)}>
            <input
                type="checkbox"
                className="accent-sky-600"
                checked={!!getP(D, p)}
                onChange={(e) => update(p, e.target.checked)}
            />
            {label}
        </label>
    );
};

const Text = ({
    label,
    p,
    placeholder,
    conv,
    shown,
    number,
}: {
    label: string;
    p: string;
    placeholder?: string;
    conv?: (s: string) => unknown;
    shown?: string;
    number?: boolean;
}) => {
    const { D, update } = useContext(DeclCtx);
    return (
        <Labeled label={label}>
            <input
                key={`${p}=${shown ?? getP(D, p) ?? ""}`}
                type={number ? "number" : "text"}
                className={`${inputCls} ${number ? "w-32" : "w-60"}`}
                defaultValue={shown ?? getP(D, p) ?? ""}
                placeholder={placeholder}
                onBlur={(e) => {
                    const s = e.target.value;
                    update(p, conv ? conv(s) : s.trim() === "" ? undefined : s.trim());
                }}
            />
        </Labeled>
    );
};

const Area = ({
    p,
    shown,
    conv,
    placeholder,
}: {
    p: string;
    shown: string;
    conv: (s: string) => unknown;
    placeholder: string;
}) => {
    const { update } = useContext(DeclCtx);
    return (
        <textarea
            key={`${p}=${shown}`}
            rows={3}
            spellCheck={false}
            className="w-full rounded-md border border-gray-300 bg-white p-2 font-mono text-xs"
            defaultValue={shown}
            placeholder={placeholder}
            onBlur={(e) => {
                const v = conv(e.target.value) as unknown[];
                update(p, v.length ? v : undefined);
            }}
        />
    );
};

/* ---------- the form ---------- */

export const FdDeclarationForm = ({
    value,
    onChange,
}: {
    value: Decl;
    onChange: (next: Decl) => void;
}) => {
    const D = value;
    const iss = D?.participant?.role === "DEPOSIT_ISSUER";
    const P = "participant";
    const C = `${P}.capabilities`;

    const update = (p: string, v: unknown) => {
        const next = clone(D);
        setP(next, p, v);
        onChange(next);
    };

    const schemes = arr(D?.schemes);

    return (
        <DeclCtx.Provider value={{ D, update }}>
            <div className="space-y-2">
                <Fieldset
                    title="Action groups"
                    field="Participant.actionGroups"
                    why="each group adds its flows; an issuer also gets one refusal per group left out"
                >
                    <Chips p={`${P}.actionGroups`} items={GRP} />
                </Fieldset>

                <div className="rounded-lg border border-gray-200 bg-white p-3">
                    <div className="mb-2 text-sm font-semibold">
                        Participant capabilities{" "}
                        <span className="text-xs font-normal text-gray-500">
                            ParticipantCapabilities
                        </span>
                    </div>
                    <Fieldset
                        title="Existing-customer check"
                        field="etbCheckSupported"
                        why="adds the existing-customer booking"
                    >
                        <Flag p={`${C}.etbCheckSupported`} label="Supported" />
                    </Fieldset>
                    {iss ? (
                        <>
                            <Fieldset
                                title="SLA commitments, one per line: obligation | window"
                                field="slaCommitments"
                                why="one timed check per commitment"
                            >
                                <Area
                                    p={`${C}.slaCommitments`}
                                    shown={slaText(getP(D, `${C}.slaCommitments`))}
                                    conv={parseSla}
                                    placeholder="Grievance resolution | P30D"
                                />
                            </Fieldset>
                            <Fieldset
                                title="Field constraints, one per line: Schema.field | maxLength, minLength, pattern or enumSubset | value"
                                field="fieldConstraints"
                                why="one refusal flow per constraint"
                            >
                                <Area
                                    p={`${C}.fieldConstraints`}
                                    shown={fcText(getP(D, `${C}.fieldConstraints`))}
                                    conv={parseFc}
                                    placeholder="Address.line1 | maxLength | 40"
                                />
                            </Fieldset>
                        </>
                    ) : (
                        <>
                            <Fieldset
                                title="KYC methods"
                                field="kycMethodsAccepted"
                                why="the mock schemes offer exactly these; one booking variant each"
                            >
                                <Chips p={`${C}.kycMethodsAccepted`} items={ACTIVE(KY)} />
                            </Fieldset>
                            <Fieldset
                                title="Payment modes"
                                field="paymentModesAccepted"
                                why="same, for payment"
                            >
                                <Chips p={`${C}.paymentModesAccepted`} items={PY} />
                            </Fieldset>
                            <Fieldset
                                title="Servicing actions"
                                field="servicingActionsSupported"
                                why="one servicing flow each, if Servicing is declared"
                            >
                                <Chips p={`${C}.servicingActionsSupported`} items={ACTIVE(SV)} />
                            </Fieldset>
                        </>
                    )}
                </div>

                {iss ? (
                    <>
                        {schemes.map((s, i) => {
                            const b = `schemes.${i}`;
                            const c = `${b}.capabilities`;
                            const w = `${c}.kycWaiverRule`;
                            const vk = getP(D, `${c}.vkycSequencing`);
                            return (
                                <details
                                    key={i}
                                    open={i === 0}
                                    className="rounded-lg border border-sky-300 bg-white p-3"
                                >
                                    <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-semibold">
                                        Scheme {s?.schemeId ?? ""}
                                        <span className="text-xs font-normal text-gray-500">
                                            SchemeCapabilities and the terms that change flows
                                        </span>
                                        <button
                                            type="button"
                                            className="ml-auto rounded-md border border-red-300 px-2 py-0.5 text-xs text-red-700 hover:bg-red-50"
                                            onClick={(e) => {
                                                e.preventDefault();
                                                const next = clone(D);
                                                next.schemes.splice(i, 1);
                                                onChange(next);
                                            }}
                                        >
                                            Remove
                                        </button>
                                    </summary>
                                    <div className="mt-3 space-y-2">
                                        <div className="flex flex-wrap gap-3">
                                            <Text label="Scheme id" p={`${b}.schemeId`} />
                                        </div>
                                        <Fieldset title="Product class" field="productClass">
                                            <Chips p={`${b}.productClass`} items={PC} radio />
                                        </Fieldset>
                                        <Fieldset
                                            title="Amount bounds, INR"
                                            field="amountBounds"
                                            why="adds the at-minimum and at-maximum bookings, and the below, above and not-a-multiple refusals"
                                        >
                                            <div className="flex flex-wrap gap-3">
                                                <Text
                                                    label="Minimum"
                                                    p={`${b}.amountBounds.min`}
                                                    number
                                                    shown={
                                                        getP(D, `${b}.amountBounds.min.amount`) ??
                                                        ""
                                                    }
                                                    conv={money}
                                                />
                                                <Text
                                                    label="Maximum"
                                                    p={`${b}.amountBounds.max`}
                                                    number
                                                    shown={
                                                        getP(D, `${b}.amountBounds.max.amount`) ??
                                                        ""
                                                    }
                                                    conv={money}
                                                />
                                                <Text
                                                    label="Multiples of"
                                                    p={`${b}.amountBounds.multiples`}
                                                    number
                                                    shown={
                                                        getP(
                                                            D,
                                                            `${b}.amountBounds.multiples.amount`
                                                        ) ?? ""
                                                    }
                                                    conv={money}
                                                />
                                            </div>
                                        </Fieldset>
                                        <Fieldset
                                            title="Tenure options"
                                            field="tenureOptions"
                                            why="comma separated, e.g. 12 MONTH, 400 DAY; adds the tenure-not-offered refusal"
                                        >
                                            <Text
                                                label="Tenures"
                                                p={`${b}.tenureOptions`}
                                                shown={tenuresText(getP(D, `${b}.tenureOptions`))}
                                                conv={(x) =>
                                                    parseTenures(x).length
                                                        ? parseTenures(x)
                                                        : undefined
                                                }
                                                placeholder="12 MONTH, 24 MONTH"
                                            />
                                        </Fieldset>
                                        <Fieldset
                                            title="KYC methods accepted"
                                            field="kycMethodsAccepted"
                                            why="a booking variant per method; a refusal for a method another scheme accepts"
                                        >
                                            <Chips
                                                p={`${c}.kycMethodsAccepted`}
                                                items={ACTIVE(KY)}
                                            />
                                        </Fieldset>
                                        <Fieldset
                                            title="Payment modes accepted"
                                            field="paymentModesAccepted"
                                            why="a variant per mode; a refusal for a mode another scheme accepts"
                                        >
                                            <Chips p={`${c}.paymentModesAccepted`} items={PY} />
                                        </Fieldset>
                                        <Fieldset
                                            title="Entity classes accepted"
                                            field="entityClassesAccepted"
                                            why="a reserved class sent on purpose gets refused"
                                        >
                                            <Chips p={`${c}.entityClassesAccepted`} items={EC} />
                                        </Fieldset>
                                        <Fieldset
                                            title="Video KYC timing"
                                            field="vkycSequencing, vkycWindow"
                                            why="where the video KYC block goes; AFTER_FUNDING adds the window-lapse refund (window at most 2 business days)"
                                        >
                                            <Chips p={`${c}.vkycSequencing`} items={VK} radio />
                                            {vk && vk !== "NOT_REQUIRED" && (
                                                <div className="mt-2">
                                                    <Text
                                                        label="Video KYC window"
                                                        p={`${c}.vkycWindow`}
                                                        placeholder="P2BD"
                                                    />
                                                </div>
                                            )}
                                        </Fieldset>
                                        <Fieldset
                                            title="Video KYC waiver"
                                            field="kycWaiverRule"
                                            why='adds the waived booking, plus one "video KYC still required" booking per condition'
                                        >
                                            <div className="flex flex-wrap gap-1.5">
                                                <Flag
                                                    p={`${w}.waiverAvailable`}
                                                    label="Waiver available"
                                                />
                                                <Flag
                                                    p={`${w}.firstDepositExcluded`}
                                                    label="Not on a first deposit"
                                                />
                                                <Flag
                                                    p={`${w}.existingRelationshipRequired`}
                                                    label="Existing customers only"
                                                />
                                            </div>
                                            <div className="mt-2 flex flex-wrap gap-3">
                                                <Text
                                                    label="Waived up to amount, INR"
                                                    p={`${w}.maxAmount`}
                                                    number
                                                    shown={getP(D, `${w}.maxAmount.amount`) ?? ""}
                                                    conv={money}
                                                />
                                                <Text
                                                    label="Waived up to tenure, days"
                                                    p={`${w}.maxTenure`}
                                                    number
                                                    shown={String(
                                                        getP(D, `${w}.maxTenure.duration`) ?? ""
                                                    )}
                                                    conv={days}
                                                />
                                            </div>
                                        </Fieldset>
                                        <Fieldset
                                            title="Maturity options"
                                            field="maturityOptionsSupported"
                                            why="a variant per option; an auto-renew option adds the renewal flow"
                                        >
                                            <Chips p={`${b}.maturityOptionsSupported`} items={MO} />
                                        </Fieldset>
                                        <Fieldset
                                            title="Payout frequencies"
                                            field="payoutFrequencies"
                                            why="one quote-arithmetic check each"
                                        >
                                            <Chips p={`${b}.payoutFrequencies`} items={PF} />
                                        </Fieldset>
                                        <Fieldset
                                            title="Nomination"
                                            field="nomination"
                                            why="over the limit, a mode not offered, and an auth method not accepted each get a refusal"
                                        >
                                            <div className="flex flex-wrap gap-3">
                                                <Text
                                                    label="Max nominees"
                                                    p={`${c}.nomination.maxNominees`}
                                                    number
                                                    shown={String(
                                                        getP(D, `${c}.nomination.maxNominees`) ?? ""
                                                    )}
                                                    conv={(x) =>
                                                        x.trim() === "" ? undefined : Number(x)
                                                    }
                                                />
                                            </div>
                                            <div className="mt-2">
                                                <Chips
                                                    p={`${c}.nomination.modesSupported`}
                                                    items={NM}
                                                />
                                            </div>
                                            <div className="mt-2">
                                                <Chips
                                                    p={`${c}.nomination.authenticationMethodsAccepted`}
                                                    items={NA}
                                                />
                                            </div>
                                        </Fieldset>
                                        <Fieldset
                                            title="Flags"
                                            why="same-day cancellation picks cancel or refused cancel"
                                        >
                                            <div className="flex flex-wrap gap-1.5">
                                                <Flag
                                                    p={`${c}.etbCheckSupported`}
                                                    label="Existing-customer check"
                                                />
                                                <Flag
                                                    p={`${c}.autoRenewalSupported`}
                                                    label="Auto-renewal"
                                                />
                                                <Flag
                                                    p={`${c}.sameDayCancellationAfterBooking.allowed`}
                                                    label="Same-day cancellation"
                                                />
                                                <Flag
                                                    p={`${c}.loanAgainstDepositSupported`}
                                                    label="Loan against deposit (reserved)"
                                                />
                                            </div>
                                        </Fieldset>
                                        <Fieldset
                                            title="Servicing actions supported"
                                            field="servicingActionsSupported"
                                            why="one flow each; one refusal for an active type left out"
                                        >
                                            <Chips
                                                p={`${c}.servicingActionsSupported`}
                                                items={ACTIVE(SV)}
                                            />
                                        </Fieldset>
                                        <Fieldset
                                            title="Premature withdrawal"
                                            field="prematureWithdrawal"
                                            why="a minimum holding period adds the inside-holding-period refusal"
                                        >
                                            <div className="flex flex-wrap items-end gap-3">
                                                <Flag
                                                    p={`${b}.prematureWithdrawal.allowed`}
                                                    label="Allowed"
                                                />
                                                <Text
                                                    label="Minimum holding, days"
                                                    p={`${b}.prematureWithdrawal.minimumHoldingPeriod`}
                                                    number
                                                    shown={String(
                                                        getP(
                                                            D,
                                                            `${b}.prematureWithdrawal.minimumHoldingPeriod.duration`
                                                        ) ?? ""
                                                    )}
                                                    conv={days}
                                                />
                                            </div>
                                        </Fieldset>
                                        <Fieldset
                                            title="Validity"
                                            field="effectiveFrom, effectiveTo, specialOffer"
                                            why="a future effectiveFrom adds the not-yet-effective check; effectiveTo the expiry check; a special offer the offer-window check"
                                        >
                                            <div className="flex flex-wrap gap-3">
                                                <Text
                                                    label="Effective from"
                                                    p={`${b}.effectiveFrom`}
                                                    placeholder={nowTs()}
                                                />
                                                <Text
                                                    label="Effective to (optional)"
                                                    p={`${b}.effectiveTo`}
                                                    placeholder="2027-12-31T23:59:59+05:30"
                                                />
                                                <Text
                                                    label="Special offer from"
                                                    p={`${b}.specialOffer.validFrom`}
                                                    placeholder="2026-12-01T00:00:00+05:30"
                                                />
                                                <Text
                                                    label="Special offer to"
                                                    p={`${b}.specialOffer.validTo`}
                                                    placeholder="2027-01-15T23:59:59+05:30"
                                                />
                                            </div>
                                        </Fieldset>
                                    </div>
                                </details>
                            );
                        })}
                        <button
                            type="button"
                            className="w-full rounded-md border border-sky-600 py-2 text-sm font-semibold text-sky-700 hover:bg-sky-50"
                            onClick={() => {
                                const next = clone(D);
                                next.schemes = [
                                    ...arr(next.schemes),
                                    newScheme(arr(next.schemes).length + 1),
                                ];
                                onChange(next);
                            }}
                        >
                            + Add a scheme
                        </button>
                    </>
                ) : (
                    <p className="text-xs text-gray-500">
                        An investor app has no schemes. The mock issuer publishes generated schemes
                        that cover every video KYC timing, nomination on and off, and auto-renewal
                        on and off.
                    </p>
                )}
                <p className="text-xs text-gray-500">
                    Fields that don't change the set of flows (names, licence, rates, compounding,
                    penalty terms, insurance) aren't asked here.
                </p>
            </div>
        </DeclCtx.Provider>
    );
};
