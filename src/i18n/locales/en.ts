import { SAFE_ERROR_MESSAGES } from "@/lib/app-errors";

export type LocaleShape<T> = {
  readonly [Key in keyof T]: T[Key] extends string
    ? string
    : T[Key] extends Record<string, unknown>
      ? LocaleShape<T[Key]>
      : never;
};

export const enResources = {
  common: {
    cancel: "Cancel",
    save: "Save",
    close: "Close",
    loading: "Loading…",
    page: "page",
    retry: "Retry",
    search: "Search",
    language: "Language",
    english: "English",
    vietnamese: "Vietnamese",
    switchToLanguage: "Switch language to {{language}}",
    appName: "Social Agent Studio",
    localFirstStudio: "Local-first studio",
    loadingPage: "Loading {{page}}…",
    switchToTheme: "Switch to {{theme}} theme",
    lightTheme: "light",
    darkTheme: "dark",
  },
  navigation: {
    groups: {
      manage: "Manage",
      workspace: "Workspace",
      social: "Social",
      intelligence: "AI Studio",
      growth: "Growth",
      system: "System",
    },
    routes: {
      dashboard: "Dashboard",
      profiles: "Accounts",
      profileDetails: "Account details",
      automation: "Automation",
      recorder: "Workflow recorder",
      jobs: "Job queue",
      activity: "Activity",
      inbox: "Inbox",
      approvals: "Approvals",
      content: "Content",
      posts: "Posts",
      targets: "Targets",
      analysis: "Analysis",
      agent: "Agent",
      office: "Office",
      brain: "Brain",
      products: "Products",
      skills: "Skills",
      ads: "Ads",
      network: "Network",
      extensions: "Extensions",
      integrations: "Integrations",
      settings: "Settings",
      diagnostics: "Diagnostics",
      designSystem: "Design system",
    },
    workspace: "Workspace",
    pageNotFound: "Page not found",
    mainNavigation: "Main navigation",
    breadcrumb: "Breadcrumb",
    toggleNavigation: "Toggle navigation",
    databaseStoredLocally: "Workspace database stored on this device",
    routeSearch: "Search routes",
    openRouteSearch: "Open route search",
    searchPlaceholder: "Search by name, group, route or feature ID",
    searchDescription: "Search every screen, including UI-only previews. A preview does not mean its connected features are ready.",
    noRoutesFound: "No routes found.",
    preview: "Preview",
    routeResults: "Route results",
    open: "Open",
    notImplemented: "Not implemented",
    notFoundBadge: "Not found",
    routeNotFoundMessage: "This route is not registered in the application.",
    routeUnavailableBadge: "Route unavailable",
    routeUnavailableMessage: "This registered route has no screen component.",
    shortcutHint: "Press Ctrl/⌘ K to search routes",
    shortcut: "Ctrl/Cmd K",
  },
  workspace: {
    contentLanguageLabel: "Default content language",
  },
  profiles: {
    title: "Accounts",
  },
  operations: {
    title: "Operations",
  },
  social: {
    previewNotice: "Preview only. Social actions are unavailable.",
  },
  intelligence: {
    previewNotice: "Preview only. Agent actions are unavailable.",
  },
  growth: {
    previewNotice: "Preview only. Advertising actions are unavailable.",
  },
  system: {
    title: "System",
  },
  errors: {
    operationFailed: "The requested operation could not be completed.",
    databaseUnavailable: "The local database is unavailable.",
    invalidTimezone: "The selected time zone is invalid.",
    boundary: {
      title: "This page ran into a problem.",
      description: "Open local diagnostics or reload the app. Error details stay on this device.",
      openDiagnostics: "Open Diagnostics",
      reloadApp: "Reload app",
    },
    backend: SAFE_ERROR_MESSAGES,
  },
} as const;
