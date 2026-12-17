import { API_ROUTES } from "@services/apiRoutes";
import { mainApi } from "@store/api/main/mainApi";
import type {
    ICreateGcrSessionRequest,
    ICreateGcrSessionResponse,
    IGcrDomainsResponse,
    IGcrEvaluation,
    IGcrReport,
    IGcrReportRef,
    IGcrSession,
} from "./types";

// No error toasts here: callers show the backend's `message` (400/403/409) themselves.
export const gcrApi = mainApi.injectEndpoints({
    endpoints: (builder) => ({
        getGcrDomains: builder.query<IGcrDomainsResponse, void>({
            query: () => ({ url: API_ROUTES.GCR.DOMAINS, method: "GET" }),
        }),
        createGcrSession: builder.mutation<ICreateGcrSessionResponse, ICreateGcrSessionRequest>({
            query: (data) => ({ url: API_ROUTES.GCR.SESSIONS, method: "POST", data }),
        }),
        getGcrSession: builder.query<IGcrSession, { sessionId: string }>({
            query: ({ sessionId }) => ({ url: API_ROUTES.GCR.SESSION(sessionId), method: "GET" }),
            providesTags: (_result, _err, { sessionId }) => [{ type: "GcrSession", id: sessionId }],
        }),
        evaluateGcrSession: builder.mutation<IGcrEvaluation, { sessionId: string }>({
            query: ({ sessionId }) => ({ url: API_ROUTES.GCR.EVALUATE(sessionId), method: "POST" }),
            invalidatesTags: (_result, _err, { sessionId }) => [
                { type: "GcrSession", id: sessionId },
            ],
        }),
        createGcrReport: builder.mutation<IGcrReportRef, { sessionId: string }>({
            query: ({ sessionId }) => ({ url: API_ROUTES.GCR.REPORT(sessionId), method: "POST" }),
            invalidatesTags: (_result, _err, { sessionId }) => [
                { type: "GcrSession", id: sessionId },
            ],
        }),
        // Testing sessions only: the workbench sends the on-demand pull (S3) itself.
        sendGcrTestPull: builder.mutation<unknown, { sessionId: string }>({
            query: ({ sessionId }) => ({
                url: API_ROUTES.GCR.TEST_PULL(sessionId),
                method: "POST",
            }),
        }),
        // Public: needs no login.
        getGcrReport: builder.query<IGcrReport, { reportId: string }>({
            query: ({ reportId }) => ({
                url: API_ROUTES.GCR.REPORT_BY_ID(reportId),
                method: "GET",
            }),
        }),
    }),
});

export const {
    useGetGcrDomainsQuery,
    useCreateGcrSessionMutation,
    useGetGcrSessionQuery,
    useEvaluateGcrSessionMutation,
    useCreateGcrReportMutation,
    useSendGcrTestPullMutation,
    useGetGcrReportQuery,
} = gcrApi;
