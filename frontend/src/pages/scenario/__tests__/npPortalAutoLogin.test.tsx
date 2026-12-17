import type { ReactNode } from "react";
import { configureStore } from "@reduxjs/toolkit";
import { renderHook } from "@testing-library/react";
import { Provider } from "react-redux";
import authSlice, { clearAuth, type IAuthState } from "@store/slices/authSlice";
import {
    AUTO_LOGIN_RETRY_AFTER_MS,
    useNpPortalAutoLogin,
    wasAutoLoginTried,
} from "@pages/scenario/hooks/useNpPortalAutoLogin";

const LINK =
    "?subscriber_url=cGF5dG0uY29tL3Rlc3Q%3D&domain_code=T05EQzpSRVQxMA%3D%3D&participant_role=QlBQ";
const OTHER_LINK =
    "?subscriber_url=b3RoZXIuY29t&domain_code=T05EQzpSRVQxMA%3D%3D&participant_role=QkFQ";

type Options = Parameters<typeof useNpPortalAutoLogin>[0];

const options = (overrides: Partial<Options> = {}): Options => ({
    linkSearch: LINK,
    isLoggedIn: false,
    isAuthLoading: false,
    provider: "ondc",
    isProviderLoading: false,
    isGuest: false,
    isLoginRedirecting: false,
    startLogin: jest.fn(),
    ...overrides,
});

const authState = (over: Partial<IAuthState> = {}): IAuthState => ({
    token: null,
    isLoginPending: false,
    postLoginRedirect: null,
    activeOrgId: null,
    npPortalAutoLogin: null,
    ...over,
});

const makeStore = (auth: Partial<IAuthState> = {}) =>
    configureStore({
        reducer: { auth: authSlice.reducer },
        preloadedState: { auth: authState(auth) },
    });

type TestStore = ReturnType<typeof makeStore>;

/** Renders the hook; pass the same store again to act like a page load after a login trip. */
const run = (overrides: Partial<Options> = {}, store: TestStore = makeStore()) => {
    const opts = options(overrides);
    const wrapper = ({ children }: { children: ReactNode }) => (
        <Provider store={store}>{children}</Provider>
    );
    const hook = renderHook((props: Options) => useNpPortalAutoLogin(props), {
        initialProps: opts,
        wrapper,
    });
    return { ...hook, opts, store };
};

afterEach(() => {
    jest.restoreAllMocks();
});

describe("useNpPortalAutoLogin", () => {
    it("starts Login via ONDC once for a logged-out visitor from NP Portal", () => {
        const { opts, rerender, store } = run();

        expect(opts.startLogin).toHaveBeenCalledTimes(1);
        rerender({ ...opts });
        expect(opts.startLogin).toHaveBeenCalledTimes(1);
        expect(store.getState().auth.npPortalAutoLogin?.search).toBe(LINK);
    });

    it("keeps the spinner while the login is under way", () => {
        const { opts, result, rerender } = run();
        rerender({ ...opts, isLoginRedirecting: true });
        expect(result.current).toBe(true);
    });

    it("does not try again when the login comes back without a user (no loop)", () => {
        const { store, unmount } = run();
        unmount(); // leaving for the login page
        // A failed login clears the rest of the login state...
        store.dispatch(clearAuth());
        // ...and the user lands back on the same link: a fresh page load.
        const { opts, result } = run({}, store);

        expect(opts.startLogin).not.toHaveBeenCalled();
        expect(result.current).toBe(false); // the normal login box shows
    });

    it("tries again for the same link after the wait has passed", () => {
        const now = Date.now();
        jest.spyOn(Date, "now").mockReturnValue(now);
        const { store, unmount } = run();
        unmount();
        jest.spyOn(Date, "now").mockReturnValue(now + AUTO_LOGIN_RETRY_AFTER_MS + 1);
        const { opts } = run({}, store);

        expect(opts.startLogin).toHaveBeenCalledTimes(1);
    });

    it("tries for a different NP Portal link even right after another one", () => {
        const { store, unmount } = run();
        unmount();
        const { opts } = run({ linkSearch: OTHER_LINK }, store);
        expect(opts.startLogin).toHaveBeenCalledTimes(1);
    });

    it("does nothing without an NP Portal link", () => {
        const { opts, result } = run({ linkSearch: "" });
        expect(opts.startLogin).not.toHaveBeenCalled();
        expect(result.current).toBe(false);
    });

    it("does nothing when already logged in, and keeps an earlier attempt", () => {
        const { store, unmount } = run();
        unmount();
        const { opts, result } = run({ isLoggedIn: true }, store);

        expect(opts.startLogin).not.toHaveBeenCalled();
        expect(result.current).toBe(false);
        expect(store.getState().auth.npPortalAutoLogin).not.toBeNull();
    });

    it("does not loop when ONDC logs in a different account, which is then logged out", () => {
        // 1. Auto-login starts.  2. ONDC returns a user the link doesn't belong to.
        // 3. The page logs them out again: no second automatic login.
        const first = run();
        expect(first.opts.startLogin).toHaveBeenCalledTimes(1);
        first.unmount();
        run({ isLoggedIn: true }, first.store).unmount();
        const { opts, result } = run({}, first.store);

        expect(opts.startLogin).not.toHaveBeenCalled();
        expect(result.current).toBe(false);
    });

    it.each([["github"], [undefined]])("does nothing when the login provider is %s", (provider) => {
        const { opts, result } = run({ provider });
        expect(opts.startLogin).not.toHaveBeenCalled();
        expect(result.current).toBe(false);
    });

    it("does nothing for a visitor who chose Continue without login", () => {
        const { opts, result } = run({ isGuest: true });
        expect(opts.startLogin).not.toHaveBeenCalled();
        expect(result.current).toBe(false);
    });

    it("does not start a second login while one is already under way", () => {
        const { opts } = run({ isLoginRedirecting: true });
        expect(opts.startLogin).not.toHaveBeenCalled();
    });

    it("waits for the user and the login provider to load, showing a spinner", () => {
        const { opts, result, rerender } = run({
            isAuthLoading: true,
            provider: undefined,
            isProviderLoading: true,
        });
        expect(opts.startLogin).not.toHaveBeenCalled();
        expect(result.current).toBe(true);

        rerender({ ...opts, isAuthLoading: false });
        expect(opts.startLogin).not.toHaveBeenCalled();
        expect(result.current).toBe(true);

        rerender({ ...opts, isAuthLoading: false, isProviderLoading: false, provider: "ondc" });
        expect(opts.startLogin).toHaveBeenCalledTimes(1);
    });

    it("an expired login (token kept, no user) still counts as logged out", () => {
        const { opts } = run({}, makeStore({ token: "expired" }));
        expect(opts.startLogin).toHaveBeenCalledTimes(1);
    });
});

describe("wasAutoLoginTried", () => {
    const at = 1_000_000;
    it("is true only for the same link within the wait", () => {
        const attempt = { search: LINK, at };
        expect(wasAutoLoginTried(null, LINK, at)).toBe(false);
        expect(wasAutoLoginTried(attempt, LINK, at + 1000)).toBe(true);
        expect(wasAutoLoginTried(attempt, OTHER_LINK, at + 1000)).toBe(false);
        expect(wasAutoLoginTried(attempt, LINK, at + AUTO_LOGIN_RETRY_AFTER_MS)).toBe(false);
        // A clock that went backwards doesn't block forever.
        expect(wasAutoLoginTried(attempt, LINK, at - 1)).toBe(false);
    });
});

describe("auto-login attempt in the login store", () => {
    it("is kept by clearAuth (a failed login), so it can't loop", () => {
        const attempt = { search: LINK, at: 1 };
        const next = authSlice.reducer(
            authState({ token: "t", npPortalAutoLogin: attempt }),
            clearAuth()
        );
        expect(next.token).toBeNull();
        expect(next.npPortalAutoLogin).toEqual(attempt);
    });
});
