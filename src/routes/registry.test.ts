import { describe, expect, it } from "vitest";

const registryModules = import.meta.glob("./registry.ts");

type RegistryModule = {
  routeRegistry: Array<{ path: string; labelKey: string; groupKey: string; featureIds: string[]; implemented: boolean; previewOnly?: boolean }>;
  resolveRoute: (path: string) => { path: string } | undefined;
  routePathFromLocation: (location: { pathname: string; hash: string }) => string;
  routeHref: (path: string) => string;
};

const expectedFeatureRoutes = [
  "/",
  "/profiles",
  "/profiles/:id",
  "/automation",
  "/automation/recorder/:id",
  "/jobs",
  "/activity",
  "/inbox",
  "/approvals",
  "/content",
  "/posts",
  "/targets",
  "/analysis",
  "/agent",
  "/office",
  "/brain",
  "/products",
  "/skills",
  "/ads",
  "/network",
  "/extensions",
  "/integrations",
  "/settings",
  "/diagnostics",
];

async function loadRegistry() {
  const loader = registryModules["./registry.ts"] as
    | (() => Promise<RegistryModule>)
    | undefined;

  expect(loader).toBeTypeOf("function");
  if (!loader) throw new Error("Route registry module is missing.");
  return loader();
}

describe("typed route registry", () => {
  it("contains every planned route and resolves concrete profile detail paths", async () => {
    const { routeRegistry, resolveRoute } = await loadRegistry();
    const featureRoutes = routeRegistry.filter(
      (route) => !route.featureIds.includes("F00-02"),
    );

    expect(featureRoutes.map((route) => route.path)).toEqual(expectedFeatureRoutes);

    for (const path of expectedFeatureRoutes) {
      const concretePath = path === "/profiles/:id" ? "/profiles/42" : path;
      expect(resolveRoute(concretePath)?.path).toBe(path);
    }
  });

  it("uses stable translation keys for every route without changing route identity", async () => {
    const { routeRegistry } = await loadRegistry();
    expect(routeRegistry.every((route) => route.labelKey.startsWith("routes."))).toBe(true);
    expect(routeRegistry.every((route) => route.groupKey.length > 0)).toBe(true);
    expect(routeRegistry.map((route) => route.path)).toEqual(expectedFeatureRoutes.concat("/design-system"));
  });

  it("uses a hash route for Tauri-safe links and honors hash or pathname entry", async () => {
    const { routePathFromLocation, routeHref } = await loadRegistry();

    expect(routeHref("/profiles")).toBe("#/profiles");
    expect(
      routePathFromLocation({ pathname: "/", hash: "#/profiles/42" }),
    ).toBe("/profiles/42");
    expect(
      routePathFromLocation({ pathname: "/profiles/42/", hash: "" }),
    ).toBe("/profiles/42");
  });

  it("does not resolve paths outside the registry", async () => {
    const { resolveRoute } = await loadRegistry();

    expect(resolveRoute("/outside-the-app")).toBeUndefined();
  });

  it("marks the extension library as implemented", async () => {
    const { routeRegistry } = await loadRegistry();

    expect(routeRegistry.find((route) => route.path === "/extensions")).toMatchObject({
      featureIds: ["F01-09"],
      implemented: true,
    });
  });

  it("marks the local workspace overview as implemented separately from analytics", async () => {
    const { routeRegistry } = await loadRegistry();

    expect(routeRegistry.find((route) => route.path === "/")).toMatchObject({
      featureIds: ["F04-14"],
      implemented: true,
    });
  });

  it("marks provider configuration as implemented on the integrations route", async () => {
    const { routeRegistry } = await loadRegistry();

    expect(routeRegistry.find((route) => route.path === "/integrations")).toMatchObject({
      featureIds: ["F03-01", "F05-06"],
      implemented: true,
    });
  });

  it("marks the read-only job queue as implemented", async () => {
    const { routeRegistry } = await loadRegistry();

    expect(routeRegistry.find((route) => route.path === "/jobs")).toMatchObject({
      featureIds: ["F02-04"],
      implemented: true,
    });
  });

  it("marks the one-time scheduler and automation catalog route as implemented", async () => {
    const { routeRegistry } = await loadRegistry();

    expect(routeRegistry.find((route) => route.path === "/automation")).toMatchObject({
      featureIds: ["F02-03", "F02-06", "F02-08"],
      implemented: true,
    });
  });

  it("resolves the hidden workspace-local workflow recorder route", async () => {
    const { routeRegistry, resolveRoute } = await loadRegistry();

    expect(routeRegistry.find((route) => route.path === "/automation/recorder/:id")).toMatchObject({
      featureIds: ["F02-08"],
      implemented: true,
      navigation: false,
    });
    expect(resolveRoute("/automation/recorder/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")?.path)
      .toBe("/automation/recorder/:id");
  });

  it("marks the local action approval ledger as implemented", async () => {
    const { routeRegistry } = await loadRegistry();

    expect(routeRegistry.find((route) => route.path === "/approvals")).toMatchObject({
      featureIds: ["F02-05", "F04-06"],
      implemented: true,
    });
  });

  it("marks the local activity timeline and run details as implemented", async () => {
    const { routeRegistry } = await loadRegistry();

    expect(routeRegistry.find((route) => route.path === "/activity")).toMatchObject({
      featureIds: ["F02-07"],
      implemented: true,
    });
  });

  it("marks the local Facebook target registry as implemented", async () => {
    const { routeRegistry } = await loadRegistry();

    expect(routeRegistry.find((route) => route.path === "/targets")).toMatchObject({
      featureIds: ["F04-01", "F04-02"],
      implemented: true,
    });
  });

  it("makes every preview screen reachable without claiming its features are complete", async () => {
    const { routeRegistry } = await loadRegistry();
    const previewRoutes = routeRegistry.filter((route) => route.previewOnly);

    expect(previewRoutes.map((route) => route.path)).toEqual([
      "/inbox",
      "/content",
      "/posts",
      "/analysis",
      "/agent",
      "/office",
      "/brain",
      "/products",
      "/skills",
      "/ads",
    ]);
    expect(previewRoutes.every((route) => route.implemented)).toBe(true);
  });
});
