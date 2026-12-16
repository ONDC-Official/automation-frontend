import { ROUTES } from "@constants/routes";
import { INavLink } from "@components/Header/types";
import { cn } from "@/lib/utils";
import { isDevGuideEnabled } from "@/types/environment";

const allNavLinks: INavLink[] = [
    {
        label: "Home",
        href: ROUTES.HOME,
        analytics: {
            category: "NAV",
            action: "Clicked on home",
            label: "HOME",
        },
    },
    {
        label: "Developer Guide",
        href: ROUTES.DEVELOPER_GUIDE,
        // This entry only ever renders when isDevGuideEnabled is true (filtered
        // below), and that flag now means "release the beta version" — so the
        // badge is unconditional here, not a second independently-gated flag.
        beta: true,
        analytics: {
            category: "NAV",
            action: "Clicked in developer guide",
            label: "DEVELOPER_GUIDE",
        },
    },
    {
        label: "Schema Validation",
        href: ROUTES.SCHEMA,
        analytics: {
            category: "NAV",
            action: "Clicked in schema validation",
            label: "SCHEMA_VALIDATION",
        },
    },
    {
        label: "Scenario Testing",
        href: ROUTES.SCENARIO,
        analytics: {
            category: "NAV",
            action: "Clicked in scenario testing",
            label: "SCENARIO_TESTING",
        },
    },
    {
        label: "GCR Compliance",
        href: ROUTES.GCR_COMPLIANCE,
        analytics: {
            category: "NAV",
            action: "Clicked in gcr compliance",
            label: "GCR_COMPLIANCE",
        },
    },
    {
        label: "Tools & SDK",
        subMenu: [
            { label: "Seller Onboarding", href: ROUTES.SELLER_ONBOARDING },
            { label: "Protocol Playground", href: ROUTES.PLAYGROUND },
            { label: "Auth Playground", href: ROUTES.DEVELOPER_GUIDE_AUTH_TOOLS },
        ],
        analytics: {
            category: "NAV",
            action: "Clicked in tools",
            label: "TOOLS",
        },
    },
    {
        label: "Support",
        href: ROUTES.SUPPORT,
        analytics: {
            category: "NAV",
            action: "Clicked in support",
            label: "SUPPORT",
        },
    },
];

export const navLinks: INavLink[] = isDevGuideEnabled
    ? allNavLinks
    : allNavLinks.filter((link) => link.href !== ROUTES.DEVELOPER_GUIDE);
export const mobileDrawerNavClassName = cn(
    "flex flex-col p-4 pt-6",
    "[&_[data-slot=navigation-menu]]:w-full [&_[data-slot=navigation-menu]]:max-w-none [&_[data-slot=navigation-menu]]:flex-col [&_[data-slot=navigation-menu]]:items-stretch [&_[data-slot=navigation-menu]]:justify-start",
    "[&_[data-slot=navigation-menu-list]]:w-full [&_[data-slot=navigation-menu-list]]:flex-col [&_[data-slot=navigation-menu-list]]:items-stretch [&_[data-slot=navigation-menu-list]]:justify-start [&_[data-slot=navigation-menu-list]]:gap-0",
    "[&_[data-slot=navigation-menu-item]]:w-full",
    "[&_[data-slot=navigation-menu-trigger]]:w-full [&_[data-slot=navigation-menu-trigger]]:justify-start [&_[data-slot=navigation-menu-trigger]]:px-4 [&_[data-slot=navigation-menu-trigger]]:py-3",
    "[&_[data-slot=navigation-menu-content]]:static [&_[data-slot=navigation-menu-content]]:w-full [&_[data-slot=navigation-menu-content]]:border-0 [&_[data-slot=navigation-menu-content]]:bg-transparent [&_[data-slot=navigation-menu-content]]:p-0 [&_[data-slot=navigation-menu-content]]:pl-4 [&_[data-slot=navigation-menu-content]]:shadow-none",
    "[&_[data-slot=navigation-menu-content][data-state=open]]:visible [&_[data-slot=navigation-menu-content][data-state=open]]:h-auto [&_[data-slot=navigation-menu-content][data-state=open]]:opacity-100",
    "[&_[data-slot=navigation-menu-link]]:w-full [&_[data-slot=navigation-menu-link]]:justify-start [&_[data-slot=navigation-menu-link]]:px-4 [&_[data-slot=navigation-menu-link]]:py-3"
);
