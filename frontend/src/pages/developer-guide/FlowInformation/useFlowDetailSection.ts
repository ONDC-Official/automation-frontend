import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { FlowInformationSection } from "./types";
import { useDeferredReveal } from "./useDeferredReveal";
import { resolveDefaultSection } from "./utils";

interface UseFlowDetailSectionParams {
    selectedFlowAction: string;
    availableSections: FlowInformationSection[];
    /** Called when the section resets to a default (e.g. on action change) so the caller can reset its own example index. */
    onSectionReset: () => void;
}

/**
 * Owns the "Details" tab state (sequence/preview/request/response/x-validations)
 * and keeps it in sync with the `tab` URL param. Mounting of the heavy
 * FlowActionDetails/JsonViewer tree is deferred via useDeferredReveal so the
 * loader paints first.
 */
export function useFlowDetailSection({
    selectedFlowAction,
    availableSections,
    onSectionReset,
}: UseFlowDetailSectionParams) {
    const [searchParams, setSearchParams] = useSearchParams();
    const [activeSection, setActiveSection] = useState<FlowInformationSection>("preview");
    const isFirstActionEffect = useRef(true);
    const {
        visible: showPreviewDetails,
        schedule: scheduleShowDetails,
        hide: hidePreviewDetails,
    } = useDeferredReveal();

    const urlTab = searchParams.get("tab") as FlowInformationSection | null;

    const isSectionAvailable = useCallback(
        (section: FlowInformationSection | null): section is FlowInformationSection =>
            !!section && availableSections.includes(section),
        [availableSections]
    );

    useEffect(() => {
        // `selectedFlowAction` (and therefore `availableSections`) is still resolving on the
        // very first render after a route/deep-link navigation — the flow/action selection sync
        // hook sets it a tick after mount. Bailing out here (without consuming
        // `isFirstActionEffect` or touching the URL) avoids judging a deep-linked `?tab=` against
        // an availableSections that doesn't reflect the real step yet, which would otherwise
        // silently overwrite the deep link with the default tab before the real data arrives.
        if (!selectedFlowAction) return;

        if (isFirstActionEffect.current) {
            isFirstActionEffect.current = false;
            if (isSectionAvailable(urlTab)) {
                setActiveSection(urlTab);
                return;
            }
        }

        if (isSectionAvailable(urlTab)) {
            if (activeSection !== urlTab) {
                setActiveSection(urlTab);
                if (urlTab === "preview") {
                    scheduleShowDetails();
                } else {
                    hidePreviewDetails();
                }
            }
            return;
        }

        const defaultSection = resolveDefaultSection();

        setActiveSection(defaultSection);
        onSectionReset();
        setSearchParams(
            (prev) => {
                const next = new URLSearchParams(prev);
                next.set("tab", defaultSection);
                next.delete("attr");
                next.delete("panel");
                return next;
            },
            { replace: true }
        );
        if (defaultSection === "preview") {
            scheduleShowDetails();
        } else {
            hidePreviewDetails();
        }
    }, [
        selectedFlowAction,
        isSectionAvailable,
        scheduleShowDetails,
        hidePreviewDetails,
        urlTab,
        setSearchParams,
        onSectionReset,
    ]);

    const handleSectionChange = useCallback(
        (section: FlowInformationSection) => {
            setActiveSection(section);
            setSearchParams(
                (prev) => {
                    const next = new URLSearchParams(prev);
                    next.set("tab", section);
                    next.delete("attr");
                    next.delete("panel");
                    return next;
                },
                { replace: true }
            );
            if (section === "preview") {
                scheduleShowDetails();
            } else {
                hidePreviewDetails();
            }
        },
        [setSearchParams, scheduleShowDetails, hidePreviewDetails]
    );

    return {
        activeSection,
        showPreviewDetails,
        handleSectionChange,
    };
}
