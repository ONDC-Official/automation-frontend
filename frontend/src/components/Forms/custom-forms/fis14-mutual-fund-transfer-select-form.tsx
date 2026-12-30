import { useState } from "react";
import { useForm, useFieldArray, Controller } from "react-hook-form";
import { PlusIcon, TrashIcon } from "@heroicons/react/24/outline";
import { toast } from "sonner";

import { ComboBoxControl } from "@components/Shadcn/ComboBox";
import { Button } from "@components/Shadcn/Button";
import TextField from "@components/Shadcn/TextField";
import { Field, FieldLabel } from "@components/Shadcn/TextField/field";
import { Input } from "@components/Shadcn/Input";
import PayloadEditor from "@components/PayloadEditor/PastePayloadModal";
import FormDialogShell from "@components/Forms/form-dialog-shell";
import { PastePayloadButton } from "@components/Forms/paste-payload-button";
import { cn } from "@/lib/utils";
import type {
    IRawTag,
    IOnSearchPayload,
    IThresholdInfo,
    IParsedProvider,
    ICatalogData,
    IFormValues,
    IFIS14MutualFundTransferSelectFormProps,
} from "../types/fis14-mutual-fund-transfer-select-form-types";
import {
    OUT_FULFILLMENT_TYPES,
    IN_FULFILLMENT_TYPES,
    modeOfFulfillmentType,
} from "../types/fis14-mutual-fund-transfer-select-form-types";

// ─── Utilities ────────────────────────────────────────────────────────────────

function parseThresholds(tags?: IRawTag[]): IThresholdInfo {
    const tag = tags?.find((t) => t.descriptor?.code === "THRESHOLDS");
    if (!tag) return {};
    const get = (code: string) => tag.list?.find((e) => e.descriptor?.code === code)?.value;
    return {
        frequency: get("FREQUENCY"),
        frequencyDates: get("FREQUENCY_DATES"),
        frequencyDayType: get("FREQUENCY_DAY_TYPE"),
        amountMin: get("AMOUNT_MIN"),
        amountMax: get("AMOUNT_MAX"),
        amountMultiples: get("AMOUNT_MULTIPLES"),
        unitsMin: get("UNITS_MIN"),
        unitsMax: get("UNITS_MAX"),
        unitsMultiples: get("UNITS_MULTIPLES"),
    };
}

function buildFrequency(
    freq: string,
    startDate: string,
    installments: string,
    sipDay: string
): string {
    let date = startDate;
    if (freq === "P1M" && sipDay) {
        const parts = startDate.split("-");
        if (parts.length === 3) {
            date = `${parts[0]}-${parts[1]}-${sipDay.padStart(2, "0")}`;
        }
    }
    return `R${installments}/${date}/${freq}`;
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function FIS14MutualFundTransferSelectForm({
    submitEvent,
    formConfig = [],
}: IFIS14MutualFundTransferSelectFormProps) {
    const extraFields = formConfig.filter((f) => f.type !== "fis14_mf_transfer_select");
    const [isPayloadEditorActive, setIsPayloadEditorActive] = useState(false);
    const [catalog, setCatalog] = useState<ICatalogData | null>(null);
    const [extraData, setExtraData] = useState<Record<string, string>>(
        Object.fromEntries(extraFields.map((f) => [f.name, String(f.default ?? "")]))
    );
    const [extraErrors, setExtraErrors] = useState<Record<string, string>>({});

    const {
        control,
        handleSubmit,
        watch,
        setValue,
        formState: { errors },
    } = useForm<IFormValues>({
        defaultValues: {
            providerId: "",
            sourceItemId: "",
            sourceFulfillmentId: "",
            amount: "",
            destinationItemId: "",
            destinationFulfillmentId: "",
            installments: "",
            startDate: "",
            sipDay: "",
            customerPersonId: "",
            folioId: "",
            agentPersonId: "",
            agentCreds: [{ id: "", type: "" }],
            staticTermsUrl: "https://buyerapp.com/legal/ondc:fis14/static_terms?v=0.1",
        },
    });

    const { fields, append, remove } = useFieldArray({ control, name: "agentCreds" });

    // ── Watched values ──
    const watchedProviderId = watch("providerId");
    const watchedSourceItemId = watch("sourceItemId");
    const watchedSourceFulfillmentId = watch("sourceFulfillmentId");
    const watchedDestinationItemId = watch("destinationItemId");
    const watchedDestinationFulfillmentId = watch("destinationFulfillmentId");
    const watchedInstallments = watch("installments");
    const watchedStartDate = watch("startDate");
    const watchedSipDay = watch("sipDay");
    const watchedAmount = watch("amount");

    const selectedProvider = catalog?.providers.find((p) => p.id === watchedProviderId);
    const allItems = selectedProvider?.items ?? [];
    const allFulfillments = selectedProvider?.fulfillments ?? [];

    const outFulfillments = allFulfillments.filter((f) =>
        (OUT_FULFILLMENT_TYPES as readonly string[]).includes(f.type)
    );
    const inFulfillments = allFulfillments.filter((f) =>
        (IN_FULFILLMENT_TYPES as readonly string[]).includes(f.type)
    );

    // Source side: any item carrying at least one OUT-type fulfillment.
    const sourceItems = allItems.filter((i) =>
        i.fulfillmentIds.some((fid) => outFulfillments.some((f) => f.id === fid))
    );
    const selectedSourceItem = allItems.find((i) => i.id === watchedSourceItemId);
    const sourceFulfillmentOptions = outFulfillments.filter((f) =>
        selectedSourceItem ? selectedSourceItem.fulfillmentIds.includes(f.id) : true
    );
    const selectedSourceFulfillment = sourceFulfillmentOptions.find(
        (f) => f.id === watchedSourceFulfillmentId
    );
    const mode = modeOfFulfillmentType(selectedSourceFulfillment?.type);
    const isStp = mode === "STP";
    const thresholds = selectedSourceFulfillment?.thresholds ?? {};

    // Destination side: any OTHER item carrying an IN-type fulfillment of the same mode.
    const destinationItems = allItems.filter(
        (i) =>
            i.id !== watchedSourceItemId &&
            i.fulfillmentIds.some((fid) =>
                inFulfillments.some(
                    (f) => f.id === fid && (!mode || modeOfFulfillmentType(f.type) === mode)
                )
            )
    );
    const selectedDestinationItem = allItems.find((i) => i.id === watchedDestinationItemId);
    const destinationFulfillmentOptions = inFulfillments.filter(
        (f) =>
            (!mode || modeOfFulfillmentType(f.type) === mode) &&
            (selectedDestinationItem ? selectedDestinationItem.fulfillmentIds.includes(f.id) : true)
    );
    const selectedDestinationFulfillment = destinationFulfillmentOptions.find(
        (f) => f.id === watchedDestinationFulfillmentId
    );

    const frequencyLabel =
        thresholds.frequency === "P1M"
            ? "Monthly"
            : thresholds.frequency === "P1D"
              ? `Daily (${thresholds.frequencyDayType ?? ""})`
              : (thresholds.frequency ?? "");

    const frequencyPreview =
        isStp && watchedInstallments && watchedStartDate
            ? buildFrequency(
                  thresholds.frequency ?? "P1M",
                  watchedStartDate,
                  watchedInstallments,
                  watchedSipDay
              )
            : null;

    // ── Paste handler ──
    const handlePaste = (payload: unknown) => {
        try {
            const raw = payload as IOnSearchPayload;
            const rawProviders = raw?.message?.catalog?.providers;
            if (!rawProviders?.length) throw new Error("No providers");

            const providers: IParsedProvider[] = rawProviders.map((p) => ({
                id: p.id,
                name: p.descriptor?.name ?? p.id,
                items: (p.items ?? [])
                    .filter((i) => !!i.parent_item_id)
                    .map((i) => ({
                        id: i.id,
                        name: i.descriptor?.name ?? i.id,
                        fulfillmentIds: i.fulfillment_ids ?? [],
                    })),
                fulfillments: (p.fulfillments ?? [])
                    .filter(
                        (f) =>
                            (OUT_FULFILLMENT_TYPES as readonly string[]).includes(f.type) ||
                            (IN_FULFILLMENT_TYPES as readonly string[]).includes(f.type)
                    )
                    .map((f) => ({ id: f.id, type: f.type, thresholds: parseThresholds(f.tags) })),
            }));

            setCatalog({ providers });
            setValue("providerId", providers[0]?.id ?? "");
            setValue("sourceItemId", "");
            setValue("sourceFulfillmentId", "");
            setValue("destinationItemId", "");
            setValue("destinationFulfillmentId", "");
            toast.success(`Loaded ${providers.length} provider(s) — Switch/STP fulfillments only`);
            setIsPayloadEditorActive(false);
        } catch (err) {
            toast.error("Invalid on_search payload");
            console.error(err);
        }
    };

    // ── Submit ──
    const onSubmit = async (data: IFormValues) => {
        if (!catalog) {
            toast.error("Paste an on_search payload first");
            return;
        }

        const newExtraErrors: Record<string, string> = {};
        extraFields.forEach((f) => {
            if (f.required !== false && !extraData[f.name]?.trim())
                newExtraErrors[f.name] = "Required";
        });
        if (Object.keys(newExtraErrors).length) {
            setExtraErrors(newExtraErrors);
            return;
        }

        const agentCreds = data.agentCreds.filter((c) => c.id || c.type);

        const customer = {
            person: {
                id: data.customerPersonId,
                ...(data.folioId ? { creds: [{ id: data.folioId, type: "FOLIO" }] } : {}),
            },
        };
        const agent =
            data.agentPersonId || agentCreds.length
                ? {
                      ...(data.agentPersonId ? { person: { id: data.agentPersonId } } : {}),
                      ...(agentCreds.length ? { organization: { creds: agentCreds } } : {}),
                  }
                : undefined;

        const sourceFulfillmentObj: Record<string, unknown> = {
            id: data.sourceFulfillmentId,
            type: selectedSourceFulfillment?.type ?? (isStp ? "STP_OUT" : "SWITCH_OUT"),
            customer,
            ...(agent ? { agent } : {}),
        };
        if (isStp) {
            const frequency = buildFrequency(
                thresholds.frequency ?? "P1M",
                data.startDate,
                data.installments,
                data.sipDay
            );
            sourceFulfillmentObj.stops = [{ time: { schedule: { frequency } } }];
        }

        const destinationFulfillmentObj: Record<string, unknown> = {
            id: data.destinationFulfillmentId,
            type: selectedDestinationFulfillment?.type ?? (isStp ? "STP_IN" : "SWITCH_IN"),
            customer,
            ...(agent ? { agent } : {}),
        };

        const selectPayload = {
            message: {
                order: {
                    provider: { id: data.providerId },
                    items: [
                        {
                            id: data.sourceItemId,
                            quantity: {
                                selected: { measure: { value: data.amount, unit: "INR" } },
                            },
                            fulfillment_ids: [data.sourceFulfillmentId],
                        },
                        {
                            id: data.destinationItemId,
                            fulfillment_ids: [data.destinationFulfillmentId],
                        },
                    ],
                    fulfillments: [sourceFulfillmentObj, destinationFulfillmentObj],
                    tags: [
                        {
                            display: false,
                            descriptor: { name: "BAP Terms of Engagement", code: "BAP_TERMS" },
                            list: [
                                {
                                    descriptor: {
                                        name: "Static Terms (Transaction Level)",
                                        code: "STATIC_TERMS",
                                    },
                                    value: data.staticTermsUrl,
                                },
                                {
                                    descriptor: {
                                        name: "Offline Contract",
                                        code: "OFFLINE_CONTRACT",
                                    },
                                    value: "true",
                                },
                            ],
                        },
                    ],
                },
            },
        };

        const extraFieldsData: Record<string, string> = {};
        extraFields.forEach((f) => {
            extraFieldsData[f.name] = extraData[f.name] ?? "";
        });
        await submitEvent({
            jsonPath: {},
            formData: { data: JSON.stringify(selectPayload), ...extraFieldsData },
        });
    };

    // ── UI helpers ──
    const sectionClassName =
        "space-y-3 rounded-lg border border-border-default bg-surface-muted/20 p-4";
    const badge = "inline-block rounded-full px-2 py-0.5 text-xs font-semibold";

    const providerOptions =
        catalog?.providers.map((provider) => ({
            value: provider.id,
            label: `${provider.name} (${provider.id})`,
        })) ?? [];

    const sourceItemOptions = sourceItems.map((item) => ({
        value: item.id,
        label: `${item.name} (${item.id})`,
    }));

    const sourceFulfillmentOptions_ = sourceFulfillmentOptions.map((fulfillment) => ({
        value: fulfillment.id,
        label: `${fulfillment.id} — ${fulfillment.type}`,
    }));

    const destinationItemOptions = destinationItems.map((item) => ({
        value: item.id,
        label: `${item.name} (${item.id})`,
    }));

    const destinationFulfillmentOptionsUi = destinationFulfillmentOptions.map((fulfillment) => ({
        value: fulfillment.id,
        label: `${fulfillment.id} — ${fulfillment.type}`,
    }));

    const sipDayOptions = (
        thresholds.frequencyDates ??
        "1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28"
    )
        .split(",")
        .map((day) => ({ value: day.trim(), label: day.trim() }));

    return (
        <>
            {isPayloadEditorActive && (
                <PayloadEditor
                    onAdd={handlePaste}
                    onClose={() => setIsPayloadEditorActive(false)}
                />
            )}

            <FormDialogShell
                onSubmit={handleSubmit(onSubmit)}
                footer={catalog ? <Button type="submit">Submit Transfer Select</Button> : null}
            >
                <div className="space-y-1">
                    <p className="text-sm font-semibold text-text-primary">
                        Mutual Fund Switch / STP Select (FIS14)
                    </p>
                    <p
                        className={cn(
                            "text-xs",
                            catalog ? "text-text-secondary" : "text-brand-normal"
                        )}
                    >
                        {catalog
                            ? `${catalog.providers.length} provider(s) loaded`
                            : "Paste on_search payload to begin"}
                    </p>
                </div>

                <PastePayloadButton
                    onClick={() => setIsPayloadEditorActive(true)}
                    label={catalog ? "Edit Payload" : "Paste Payload"}
                />

                {catalog && (
                    <div className="space-y-4">
                        <div className={sectionClassName}>
                            <FieldLabel className="font-semibold uppercase tracking-wide">
                                Provider
                            </FieldLabel>
                            <Controller
                                name="providerId"
                                control={control}
                                rules={{ required: "Required" }}
                                render={({ field }) => (
                                    <ComboBoxControl
                                        label="Provider ID"
                                        required
                                        value={field.value}
                                        onValueChange={(value) => {
                                            field.onChange(value);
                                            setValue("sourceItemId", "");
                                            setValue("sourceFulfillmentId", "");
                                            setValue("destinationItemId", "");
                                            setValue("destinationFulfillmentId", "");
                                        }}
                                        options={providerOptions}
                                        placeholder="Select provider"
                                        error={errors.providerId?.message}
                                    />
                                )}
                            />
                        </div>

                        <div className={sectionClassName}>
                            <FieldLabel className="font-semibold uppercase tracking-wide">
                                Transfer From (Source Fund)
                            </FieldLabel>
                            <Controller
                                name="sourceItemId"
                                control={control}
                                rules={{ required: "Required" }}
                                render={({ field }) => (
                                    <ComboBoxControl
                                        label="Source Scheme Plan"
                                        required
                                        value={field.value}
                                        onValueChange={(value) => {
                                            field.onChange(value);
                                            setValue("sourceFulfillmentId", "");
                                            setValue("destinationItemId", "");
                                            setValue("destinationFulfillmentId", "");
                                        }}
                                        options={sourceItemOptions}
                                        placeholder={
                                            selectedProvider
                                                ? "Select source scheme plan"
                                                : "Select a provider first"
                                        }
                                        disabled={!selectedProvider}
                                        error={errors.sourceItemId?.message}
                                    />
                                )}
                            />
                            <Controller
                                name="sourceFulfillmentId"
                                control={control}
                                rules={{ required: "Required" }}
                                render={({ field }) => (
                                    <ComboBoxControl
                                        label="Source Fulfillment (OUT)"
                                        required
                                        value={field.value}
                                        onValueChange={(value) => {
                                            field.onChange(value);
                                            setValue("destinationItemId", "");
                                            setValue("destinationFulfillmentId", "");
                                            setValue("installments", "");
                                            setValue("sipDay", "");
                                        }}
                                        options={sourceFulfillmentOptions_}
                                        placeholder={
                                            selectedSourceItem
                                                ? "Select source fulfillment"
                                                : "Select source scheme plan first"
                                        }
                                        disabled={!selectedSourceItem}
                                        error={errors.sourceFulfillmentId?.message}
                                    />
                                )}
                            />
                            {mode && (
                                <p className="text-xs text-text-secondary">
                                    Transfer mode:{" "}
                                    <span
                                        className={cn(badge, "bg-surface-muted text-text-primary")}
                                    >
                                        {mode}
                                    </span>
                                </p>
                            )}
                            {selectedSourceFulfillment && (
                                <div className="space-y-1 rounded-md border border-border-default bg-surface-muted/40 p-3 text-xs text-text-secondary">
                                    <p className="mb-1 font-semibold text-text-primary">
                                        Source Thresholds
                                    </p>
                                    <div className="grid grid-cols-2 gap-x-4 gap-y-0.5">
                                        {isStp && frequencyLabel && (
                                            <p>
                                                Frequency:{" "}
                                                <span
                                                    className={cn(
                                                        badge,
                                                        "bg-surface-muted text-text-primary"
                                                    )}
                                                >
                                                    {frequencyLabel}
                                                </span>
                                            </p>
                                        )}
                                        {thresholds.amountMin && (
                                            <p>Amount Min: ₹{thresholds.amountMin}</p>
                                        )}
                                        {thresholds.amountMax && (
                                            <p>Amount Max: ₹{thresholds.amountMax}</p>
                                        )}
                                        {thresholds.amountMultiples && (
                                            <p>Multiples of: ₹{thresholds.amountMultiples}</p>
                                        )}
                                        {thresholds.unitsMin && (
                                            <p>Units Min: {thresholds.unitsMin}</p>
                                        )}
                                        {thresholds.unitsMax && (
                                            <p>Units Max: {thresholds.unitsMax}</p>
                                        )}
                                        {isStp && thresholds.frequencyDates && (
                                            <p className="col-span-2">
                                                Valid STP Dates: {thresholds.frequencyDates}
                                            </p>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>

                        {selectedSourceFulfillment && (
                            <div className={sectionClassName}>
                                <FieldLabel className="font-semibold uppercase tracking-wide">
                                    Transfer Amount
                                </FieldLabel>
                                <TextField
                                    control={control}
                                    name="amount"
                                    label="Amount (INR)"
                                    type="number"
                                    required
                                    placeholder={`e.g. ${thresholds.amountMin ?? "1000"}`}
                                    rules={{
                                        required: "Required",
                                        min: thresholds.amountMin
                                            ? {
                                                  value: Number(thresholds.amountMin),
                                                  message: `Min ₹${thresholds.amountMin}`,
                                              }
                                            : undefined,
                                        max: thresholds.amountMax
                                            ? {
                                                  value: Number(thresholds.amountMax),
                                                  message: `Max ₹${thresholds.amountMax}`,
                                              }
                                            : undefined,
                                    }}
                                />
                                {watchedAmount && (
                                    <p className="text-xs text-text-secondary">
                                        Sent as source item quantity.selected.measure (unit: INR)
                                    </p>
                                )}

                                {isStp && (
                                    <div className="space-y-3 border-t border-border-default pt-3">
                                        <FieldLabel className="font-semibold uppercase tracking-wide">
                                            STP Schedule
                                        </FieldLabel>
                                        <TextField
                                            control={control}
                                            name="installments"
                                            label="Number of Instalments"
                                            type="number"
                                            required
                                            rules={{ required: "Required" }}
                                        />
                                        <TextField
                                            control={control}
                                            name="startDate"
                                            label="STP Start Date"
                                            type="date"
                                            required
                                            rules={{ required: "Required" }}
                                        />
                                        {thresholds.frequency === "P1M" && (
                                            <Controller
                                                name="sipDay"
                                                control={control}
                                                rules={{ required: "Required" }}
                                                render={({ field }) => (
                                                    <ComboBoxControl
                                                        label="STP Day of Month"
                                                        required
                                                        value={field.value}
                                                        onValueChange={field.onChange}
                                                        options={sipDayOptions}
                                                        placeholder="Select day"
                                                        error={errors.sipDay?.message}
                                                    />
                                                )}
                                            />
                                        )}
                                        {frequencyPreview && (
                                            <div className="rounded-md border border-border-default bg-surface-muted/40 p-2">
                                                <p className="mb-0.5 text-xs font-semibold text-text-primary">
                                                    Schedule Preview
                                                </p>
                                                <code className="font-mono text-xs text-text-secondary">
                                                    {frequencyPreview}
                                                </code>
                                                <p className="mt-1 text-xs text-text-secondary">
                                                    Sent on the source (OUT) fulfillment only —
                                                    format: R{"{installments}"}/{"{start_date}"}/
                                                    {"{frequency}"}
                                                </p>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}

                        {selectedSourceFulfillment && (
                            <div className={sectionClassName}>
                                <FieldLabel className="font-semibold uppercase tracking-wide">
                                    Transfer To (Destination Fund)
                                </FieldLabel>
                                <Controller
                                    name="destinationItemId"
                                    control={control}
                                    rules={{ required: "Required" }}
                                    render={({ field }) => (
                                        <ComboBoxControl
                                            label="Destination Scheme Plan"
                                            required
                                            value={field.value}
                                            onValueChange={(value) => {
                                                field.onChange(value);
                                                setValue("destinationFulfillmentId", "");
                                            }}
                                            options={destinationItemOptions}
                                            placeholder="Select destination scheme plan"
                                            error={errors.destinationItemId?.message}
                                        />
                                    )}
                                />
                                <Controller
                                    name="destinationFulfillmentId"
                                    control={control}
                                    rules={{ required: "Required" }}
                                    render={({ field }) => (
                                        <ComboBoxControl
                                            label="Destination Fulfillment (IN)"
                                            required
                                            value={field.value}
                                            onValueChange={field.onChange}
                                            options={destinationFulfillmentOptionsUi}
                                            placeholder={
                                                selectedDestinationItem
                                                    ? "Select destination fulfillment"
                                                    : "Select destination scheme plan first"
                                            }
                                            disabled={!selectedDestinationItem}
                                            error={errors.destinationFulfillmentId?.message}
                                        />
                                    )}
                                />
                                <p className="text-xs text-text-secondary">
                                    Destination item is sent without a quantity — it only receives
                                    the allocated units once the transfer completes
                                </p>
                            </div>
                        )}

                        <div className={sectionClassName}>
                            <FieldLabel className="font-semibold uppercase tracking-wide">
                                Customer
                            </FieldLabel>
                            <TextField
                                control={control}
                                name="customerPersonId"
                                label="Customer PAN ID"
                                required
                                placeholder="e.g. ARRPP7771N"
                                rules={{
                                    required: "Required",
                                    pattern: {
                                        value: /^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/,
                                        message:
                                            "Must be a valid 10-character PAN (e.g. ABCDE1234F)",
                                    },
                                }}
                            />
                            <TextField
                                control={control}
                                name="folioId"
                                label="Folio Number (optional)"
                                placeholder="e.g. 78953432/32"
                            />
                            <p className="text-xs text-text-secondary">
                                Same customer is used on both the source and destination
                                fulfillments — sent as customer.person.creds type FOLIO
                            </p>
                        </div>

                        <div className={sectionClassName}>
                            <div className="flex items-center justify-between">
                                <FieldLabel className="font-semibold uppercase tracking-wide">
                                    Agent
                                </FieldLabel>
                            </div>
                            <TextField
                                control={control}
                                name="agentPersonId"
                                label="Agent EUIN"
                                required
                                placeholder="e.g. E52432"
                                rules={{
                                    required: "Required",
                                }}
                            />
                            <div className="flex items-center justify-between pt-1">
                                <p className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
                                    Agent Organisation Creds
                                </p>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="gap-1"
                                    onClick={() => append({ id: "", type: "" })}
                                >
                                    <PlusIcon className="size-3" />
                                    Add Cred
                                </Button>
                            </div>
                            {fields.map((field, index) => (
                                <div key={field.id} className="flex items-end gap-2">
                                    <div className="flex-1">
                                        <TextField
                                            control={control}
                                            name={`agentCreds.${index}.id`}
                                            label="ID"
                                            required
                                            placeholder="e.g. ARN-124567"
                                            rules={{ required: "Required" }}
                                        />
                                    </div>
                                    <div className="flex-1">
                                        <TextField
                                            control={control}
                                            name={`agentCreds.${index}.type`}
                                            label="Type"
                                            required
                                            placeholder="ARN or SUB_BROKER_ARN"
                                            rules={{ required: "Required" }}
                                        />
                                    </div>
                                    {fields.length > 1 && (
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            className="mb-1 text-destructive hover:text-destructive"
                                            onClick={() => remove(index)}
                                        >
                                            <TrashIcon className="size-4" />
                                        </Button>
                                    )}
                                </div>
                            ))}
                        </div>

                        <div className={sectionClassName}>
                            <FieldLabel className="font-semibold uppercase tracking-wide">
                                BAP Terms
                            </FieldLabel>
                            <TextField
                                control={control}
                                name="staticTermsUrl"
                                label="Static Terms URL"
                            />
                            <p className="text-xs text-text-secondary">
                                Included in order.tags as BAP_TERMS — OFFLINE_CONTRACT is always
                                "true"
                            </p>
                        </div>

                        {extraFields.length > 0 && (
                            <div className={sectionClassName}>
                                <FieldLabel className="font-semibold uppercase tracking-wide">
                                    Additional Fields
                                </FieldLabel>
                                {extraFields.map((field) => (
                                    <Field key={field.name}>
                                        <FieldLabel>
                                            {field.label}
                                            {field.required !== false ? " *" : ""}
                                        </FieldLabel>
                                        <Input
                                            type="text"
                                            value={extraData[field.name] ?? ""}
                                            onChange={(e) => {
                                                setExtraData((prev) => ({
                                                    ...prev,
                                                    [field.name]: e.target.value,
                                                }));
                                                if (extraErrors[field.name])
                                                    setExtraErrors((prev) => {
                                                        const next = { ...prev };
                                                        delete next[field.name];
                                                        return next;
                                                    });
                                            }}
                                            aria-invalid={!!extraErrors[field.name]}
                                        />
                                        {extraErrors[field.name] && (
                                            <p className="text-xs text-destructive">
                                                {extraErrors[field.name]}
                                            </p>
                                        )}
                                    </Field>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </FormDialogShell>
        </>
    );
}
