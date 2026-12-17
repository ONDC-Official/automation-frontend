import { useEffect, useRef } from "react";
import { useAppDispatch, useAppSelector, useAppStore } from "@store/hooks";
import {
    selectNpPortalAutoLogin,
    setNpPortalAutoLogin,
    type INpPortalAutoLoginAttempt,
} from "@store/slices/authSlice";

/**
 * NP Portal's "Continue to Workbench" sends users who are already signed in to
 * NP Portal. ONDC's login page signs them straight back in without a password,
 * so a logged-out visitor arriving with that link is sent to it without having
 * to click Login. The existing link handling then opens the matching config.
 *
 * Each attempt is remembered (persisted with the rest of the login state) for a
 * few minutes, so a login that fails, is cancelled, or comes back without a user
 * shows the normal login box instead of redirecting again and again.
 */
export const AUTO_LOGIN_RETRY_AFTER_MS = 5 * 60 * 1000;

/** True if a login was already started for this link a short while ago. */
export const wasAutoLoginTried = (
    attempt: INpPortalAutoLoginAttempt | null,
    linkSearch: string,
    now = Date.now()
): boolean =>
    attempt !== null &&
    attempt.search === linkSearch &&
    now - attempt.at >= 0 &&
    now - attempt.at < AUTO_LOGIN_RETRY_AFTER_MS;

interface IUseNpPortalAutoLoginOptions {
    /** The NP Portal link's own query string (npPortalLinkSearch), "" when there is none. */
    linkSearch: string;
    isLoggedIn: boolean;
    isAuthLoading: boolean;
    /** The login service's LOGIN_PROVIDER; only "ondc" logins can be automatic. */
    provider: string | undefined;
    isProviderLoading: boolean;
    /** The visitor chose "Continue without login". */
    isGuest: boolean;
    isLoginRedirecting: boolean;
    /** Starts the login and brings the user back to the link afterwards. */
    startLogin: () => void;
}

/**
 * Starts "Login via ONDC" by itself for a logged-out visitor who came from NP
 * Portal. Returns true while that is about to happen or is under way, so the
 * page can show a spinner instead of flashing the login box.
 */
export const useNpPortalAutoLogin = ({
    linkSearch,
    isLoggedIn,
    isAuthLoading,
    provider,
    isProviderLoading,
    isGuest,
    isLoginRedirecting,
    startLogin,
}: IUseNpPortalAutoLoginOptions): boolean => {
    const dispatch = useAppDispatch();
    const store = useAppStore();
    const attempt = useAppSelector(selectNpPortalAutoLogin);

    const shouldStart =
        Boolean(linkSearch) &&
        provider === "ondc" &&
        !isLoggedIn &&
        !isAuthLoading &&
        !isGuest &&
        !isLoginRedirecting &&
        !wasAutoLoginTried(attempt, linkSearch);

    // The page passes a new function each render; the effect only needs the latest.
    const startLoginRef = useRef(startLogin);
    startLoginRef.current = startLogin;

    useEffect(() => {
        if (!shouldStart) return;
        // Read the store again: an effect that runs twice (React Strict Mode) must
        // not start a second login with this render's stale values.
        if (wasAutoLoginTried(selectNpPortalAutoLogin(store.getState()), linkSearch)) return;
        // Saved before leaving (startLogin flushes the persisted state), so a login
        // that comes back here without a user does not start another one.
        dispatch(setNpPortalAutoLogin({ search: linkSearch, at: Date.now() }));
        startLoginRef.current();
    }, [shouldStart, linkSearch, dispatch, store]);

    // The attempt is kept after a login too (it expires by itself): if ONDC signs
    // the user in as an account the link doesn't belong to, the page logs them out
    // again, and this must not start another login and loop.

    return (
        Boolean(linkSearch) &&
        !isLoggedIn &&
        !isGuest &&
        (shouldStart || isLoginRedirecting || isAuthLoading || isProviderLoading)
    );
};
