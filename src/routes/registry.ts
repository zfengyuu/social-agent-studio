export type RouteGroup =
  | "Workspace"
  | "Profiles"
  | "Operations"
  | "Social"
  | "Intelligence"
  | "Growth"
  | "System";

export type RouteDefinition = {
  path: string;
  label: string;
  group: RouteGroup;
  featureIds: readonly string[];
  /** True when a screen is navigable; functional feature status lives in docs/ROADMAP.md. */
  implemented: boolean;
  /** The screen is a UI-only preview and does not imply backend feature completion. */
  previewOnly?: boolean;
  navigation: boolean;
};

export const routeRegistry: readonly RouteDefinition[] = [
  {
    path: "/",
    label: "Dashboard",
    group: "Workspace",
    featureIds: ["F04-14"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/profiles",
    label: "Accounts",
    group: "Profiles",
    featureIds: ["F01-01"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/profiles/:id",
    label: "Profile details",
    group: "Profiles",
    featureIds: ["F01-07"],
    implemented: true,
    navigation: false,
  },
  {
    path: "/automation",
    label: "Automation",
    group: "Operations",
    featureIds: ["F02-03", "F02-06", "F02-08"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/automation/recorder/:id",
    label: "Local workflow recorder",
    group: "Operations",
    featureIds: ["F02-08"],
    implemented: true,
    navigation: false,
  },
  {
    path: "/jobs",
    label: "Job queue",
    group: "Operations",
    featureIds: ["F02-04"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/activity",
    label: "Activity",
    group: "Operations",
    featureIds: ["F02-07"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/inbox",
    label: "Inbox",
    group: "Social",
    featureIds: ["F04-10", "F04-11"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/approvals",
    label: "Approvals",
    group: "Social",
    featureIds: ["F02-05", "F04-06"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/content",
    label: "Content",
    group: "Social",
    featureIds: ["F04-04", "F05-01"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/posts",
    label: "Posts",
    group: "Social",
    featureIds: ["F04-09"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/targets",
    label: "Targets",
    group: "Social",
    featureIds: ["F04-01", "F04-02"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/analysis",
    label: "Analysis",
    group: "Social",
    featureIds: ["F04-03"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/agent",
    label: "Agent",
    group: "Intelligence",
    featureIds: ["F03-06"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/office",
    label: "Office",
    group: "Intelligence",
    featureIds: ["F06-02"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/brain",
    label: "Brain",
    group: "Intelligence",
    featureIds: ["F03-02", "F06-01"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/products",
    label: "Products",
    group: "Intelligence",
    featureIds: ["F03-03"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/skills",
    label: "Skills",
    group: "Intelligence",
    featureIds: ["F03-08"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/ads",
    label: "Ads",
    group: "Growth",
    featureIds: ["F05-09"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/network",
    label: "Network",
    group: "System",
    featureIds: ["F01-08"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/extensions",
    label: "Extensions",
    group: "System",
    featureIds: ["F01-09"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/integrations",
    label: "Integrations",
    group: "System",
    featureIds: ["F03-01", "F05-06"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/settings",
    label: "Settings",
    group: "System",
    featureIds: ["F00-05", "F06-03"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/diagnostics",
    label: "Diagnostics",
    group: "System",
    featureIds: ["F00-07"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/design-system",
    label: "Design system",
    group: "System",
    featureIds: ["F00-02"],
    implemented: true,
    navigation: true,
  },
] as const;

export function normalizeRoutePath(path: string): string {
  const withoutSuffix = path.split(/[?#]/, 1)[0] || "/";
  const withLeadingSlash = withoutSuffix.startsWith("/")
    ? withoutSuffix
    : `/${withoutSuffix}`;
  const normalized = withLeadingSlash.replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  return normalized || "/";
}

export function routePathFromLocation(location: {
  pathname: string;
  hash: string;
}): string {
  const hashRoute = location.hash.startsWith("#/")
    ? location.hash.slice(1)
    : location.pathname;
  return normalizeRoutePath(hashRoute);
}

export function routeHref(path: string): string {
  return `#${normalizeRoutePath(path)}`;
}

function matchesPath(template: string, pathname: string): boolean {
  const templateSegments = normalizeRoutePath(template).split("/").filter(Boolean);
  const pathSegments = pathname.split("/").filter(Boolean);
  if (templateSegments.length !== pathSegments.length) return false;

  return templateSegments.every((segment, index) => {
    const value = pathSegments[index];
    return segment.startsWith(":") ? value.length > 0 : segment === value;
  });
}

export function resolveRoute(path: string): RouteDefinition | undefined {
  const pathname = normalizeRoutePath(path);
  return routeRegistry.find((route) => matchesPath(route.path, pathname));
}
