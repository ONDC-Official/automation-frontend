import { caseTitle, resultsByFlowId } from "@pages/gcr-compliance/helpers";
import type { IGcrCase, IGcrEvaluation } from "@store/api";

/** The failed checks of each failed case, from the last evaluation. */
export const FailedChecks = ({
    cases,
    evaluation,
}: {
    cases: IGcrCase[];
    evaluation: IGcrEvaluation | null;
}) => {
    const results = resultsByFlowId(evaluation);
    const failedCases = cases.filter((gcrCase) => results[gcrCase.flowId]?.failed.length);

    if (failedCases.length === 0) {
        return null;
    }
    return (
        <section
            aria-label="Failed checks"
            className="rounded-xl border border-error-200 bg-error-50 p-4 text-error-800"
        >
            <h2 className="text-body-2 font-bold">Failed checks</h2>
            <ul className="mt-2 space-y-2">
                {failedCases.map((gcrCase) => (
                    <li key={gcrCase.flowId} className="text-body-2">
                        <span className="font-semibold">{caseTitle(gcrCase)}</span>
                        <ul className="ml-5 list-disc">
                            {results[gcrCase.flowId].failed.map((check) => (
                                <li key={check}>{check}</li>
                            ))}
                        </ul>
                    </li>
                ))}
            </ul>
        </section>
    );
};
