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
    retry: "Retry",
    search: "Search",
    language: "Language",
    english: "English",
    vietnamese: "Vietnamese",
    switchToLanguage: "Switch language to {{language}}",
    appName: "Social Agent Studio",
    localFirstStudio: "Local-first studio",
  },
  navigation: {
    groups: {
      manage: "Manage",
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
      jobs: "Jobs",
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
    searchPlaceholder: "Search by route name, path, or feature ID…",
    noRoutesFound: "No routes found.",
    preview: "Preview",
    shortcutHint: "Press Ctrl/⌘ K to search routes",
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
  },
} as const;
