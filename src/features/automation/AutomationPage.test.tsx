import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import referenceCatalog from "../../../src-tauri/resources/workflow_catalog.json";
import AutomationPage from "./AutomationPage";
import { renderWithLocale } from "@/test/i18n-test-utils";
import i18n from "@/i18n";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const workspace = {
  id: "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f",
  name: "Workspace A",
  timezone: "Asia/Ho_Chi_Minh",
  contentLanguage: "vi" as const,
};

const templates = [
  {
    id: "W001",
    title: "Facebook: Publish approved product content to a group",
    platform: "facebook",
    category: "publish",
    status: "BLOCKED",
    capabilityStatus: "catalog_only",
    templateVersion: 1,
    dependsOn: ["F04-13", "F05-02"],
    objective: "Observed reference for locally approved content.",
    safeguards: "Implement only supported, authorized platform operations.",
    sourcePath: "docs/phases/P05/W001.md",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    id: "W013",
    title: "Facebook: Perform actions on specified posts",
    platform: "facebook",
    category: "engage",
    status: "DEFERRED",
    capabilityStatus: "catalog_only",
    templateVersion: 1,
    dependsOn: ["F04-13"],
    objective: "Observed reference for post interactions.",
    safeguards: "Reference only: do not implement artificial engagement or evasion.",
    sourcePath: "docs/phases/P05/W013.md",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    id: "W057",
    title: "Google Flow: Create images for draft content",
    platform: "google_flow",
    category: "media",
    status: "DEFERRED",
    capabilityStatus: "catalog_only",
    templateVersion: 1,
    dependsOn: ["F05-07"],
    objective: "Observed image generation reference.",
    safeguards: "Reference only: use an approved image provider instead of web automation.",
    sourcePath: "docs/phases/P05/W057.md",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

const drafts = [
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    templateKey: "W001",
    name: "First draft",
    state: "draft",
    version: 1,
    createdAt: "2026-12-11T00:00:00.000Z",
  },
];
const recorderDrafts = [
  {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    name: "Local fixture recording",
    state: "draft",
    version: 2,
    stepCount: 3,
    createdAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:01:00.000Z",
  },
];

const allTemplates = referenceCatalog.map((entry) => ({
  ...entry,
  category: entry.catalogCategory,
  capabilityStatus: "catalog_only",
  templateVersion: 1,
})) as typeof templates;

function mockApi(options: {
  selectedWorkspace?: typeof workspace | null;
  templates?: typeof templates;
  drafts?: typeof drafts;
  onCreate?: (args: unknown) => unknown;
  recorderDrafts?: typeof recorderDrafts;
  onRecordingCreated?: (args: unknown) => unknown;
} = {}) {
  invokeMock.mockImplementation(async (command, rawArgs) => {
    const args = rawArgs as Record<string, unknown> | undefined;
    if (command === "get_selected_workspace") {
      return (options.selectedWorkspace === undefined
        ? workspace
        : options.selectedWorkspace) as never;
    }
    if (command === "list_workflow_templates") {
      const search = String(args?.search ?? "").trim().toLowerCase();
      const platform = args?.platform;
      const category = args?.category;
      return (options.templates ?? templates).filter((entry) => {
        const matchesSearch = !search || `${entry.id} ${entry.title} ${entry.platform} ${entry.category}`.toLowerCase().includes(search);
        return matchesSearch && (!platform || entry.platform === platform) && (!category || entry.category === category);
      }) as never;
    }
    if (command === "list_workflow_drafts") return (options.drafts ?? drafts) as never;
    if (command === "list_workflow_recordings") return (options.recorderDrafts ?? []) as never;
    if (command === "list_profiles") return [] as never;
    if (command === "list_schedules") return [] as never;
    if (command === "create_workflow_draft") {
      return (options.onCreate?.(rawArgs) ?? drafts[0]) as never;
    }
    if (command === "create_workflow_recording") {
      return (options.onRecordingCreated?.(rawArgs) ?? recorderDrafts[0]) as never;
    }
    throw new Error(`Unexpected command: ${command}`);
  });
}

describe("AutomationPage", () => {
  beforeEach(async () => {
    invokeMock.mockReset();
    await i18n.changeLanguage("en");
  });

  it("shows blocked and deferred references as catalog-only and exposes their exact safeguards", async () => {
    mockApi();
    render(<AutomationPage />);

    expect(await screen.findByRole("heading", { name: "Automation catalog" })).toBeInTheDocument();
    const blocked = await screen.findByRole("article", { name: /W001/ });
    expect(within(blocked).getByText("Blocked")).toBeInTheDocument();
    expect(within(blocked).getByText(/F04-13, F05-02/)).toBeInTheDocument();
    expect(within(blocked).getByText(/Catalog only · not executable/i)).toBeInTheDocument();

    const deferred = screen.getByRole("article", { name: /W013/ });
    expect(within(deferred).getByText("Deferred")).toBeInTheDocument();
    expect(within(deferred).getByText(/do not implement artificial engagement or evasion/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /run|execute/i })).not.toBeInTheDocument();
  });

  it("mounts the one-time scheduler beside the automation catalog", async () => {
    mockApi();
    render(<AutomationPage />);

    expect(await screen.findByRole("heading", { name: "One-time schedules" })).toBeInTheDocument();
    expect(screen.getByText(/marked Missed and will not retry automatically/)).toBeInTheDocument();
  });

  it("renders all 57 entries from the generated source catalog", async () => {
    mockApi({ templates: allTemplates });
    render(<AutomationPage />);

    expect(await screen.findByRole("article", { name: /W057/ })).toBeInTheDocument();
    expect(screen.getByText("57 references")).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(57);
  });

  it("uses singular catalog and fixture-recording counts in both locales", async () => {
    mockApi({
      templates: allTemplates.slice(0, 1),
      recorderDrafts: [{ ...recorderDrafts[0], stepCount: 1 }],
    });
    await renderWithLocale(<AutomationPage />, "vi");

    expect(await screen.findByText("1 tài liệu tham khảo")).toBeInTheDocument();
    expect(screen.getByText("Phiên bản 2 · 1 bước đã ghi")).toBeInTheDocument();

    await i18n.changeLanguage("en");
    expect(screen.getByText("1 reference")).toBeInTheDocument();
    expect(screen.getByText("Version 2 · 1 recorded step")).toBeInTheDocument();
  });

  it("combines search, platform and derived category filters in the catalog query", async () => {
    mockApi();
    render(<AutomationPage />);
    await screen.findByRole("article", { name: /W001/ });

    fireEvent.change(screen.getByRole("searchbox", { name: "Search workflows" }), {
      target: { value: "Flow" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Platform" }), {
      target: { value: "google_flow" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), {
      target: { value: "media" },
    });

    expect(await screen.findByRole("article", { name: /W057/ })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: /W001/ })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("list_workflow_templates", {
        search: "Flow",
        platform: "google_flow",
        category: "media",
      });
    });
  });

  it("creates a named local draft with empty validated inputs and never offers execution", async () => {
    const created = { ...drafts[0], name: "Review later" };
    mockApi({ onCreate: (args) => {
      expect(args).toEqual({
        workspaceId: workspace.id,
        templateKey: "W001",
        name: "Review later",
        inputs: {},
      });
      return created;
    } });
    render(<AutomationPage />);
    const card = await screen.findByRole("article", { name: /W001/ });
    fireEvent.click(within(card).getByRole("button", { name: "Create local draft" }));

    const form = await screen.findByRole("form", { name: "Create local workflow draft" });
    expect(within(form).getByText(/No per-workflow inputs are approved yet/i)).toBeInTheDocument();
    fireEvent.change(within(form).getByRole("textbox", { name: "Draft name" }), {
      target: { value: "Review later" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Save local draft" }));

    expect(await screen.findByText("Review later")).toBeInTheDocument();
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("create_workflow_draft", {
      workspaceId: workspace.id,
      templateKey: "W001",
      name: "Review later",
      inputs: {},
    }));
    expect(screen.queryByRole("button", { name: /run|execute/i })).not.toBeInTheDocument();
  });

  it("does not load catalog or draft data without a selected workspace", async () => {
    mockApi({ selectedWorkspace: null });
    render(<AutomationPage />);

    expect(await screen.findByText("Select a workspace to view automation drafts."))
      .toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("list_workflow_templates", expect.anything());
    expect(invokeMock).not.toHaveBeenCalledWith("list_workflow_drafts", expect.anything());
    expect(invokeMock).not.toHaveBeenCalledWith("list_workflow_recordings", expect.anything());
  });

  it("creates separate local fixture drafts and links only to the recorder screen", async () => {
    const created = { ...recorderDrafts[0], id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", name: "Fixture review" };
    mockApi({
      onRecordingCreated: (args) => {
        expect(args).toEqual({ workspaceId: workspace.id, name: "Fixture review" });
        return created;
      },
    });
    render(<AutomationPage />);
    const section = await screen.findByRole("region", { name: "Local fixture recordings" });
    fireEvent.change(within(section).getByRole("textbox", { name: "Recording name" }), {
      target: { value: "Fixture review" },
    });
    fireEvent.click(within(section).getByRole("button", { name: "Create fixture recording" }));

    const link = await within(section).findByRole("link", { name: "Open recorder" });
    expect(link).toHaveAttribute("href", `#/automation/recorder/${created.id}`);
    expect(within(section).getByText(/Version 2 · 3 recorded steps/)).toBeInTheDocument();
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("create_workflow_recording", {
      workspaceId: workspace.id,
      name: "Fixture review",
    }));
    expect(invokeMock).not.toHaveBeenCalledWith("create_workflow_draft", expect.anything());
  });

  it("refreshes the selected workspace before retrying a stale workspace draft query", async () => {
    const refreshedWorkspace = { ...workspace, id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Workspace B" };
    let selectedWorkspace = workspace;
    let draftRequests = 0;
    invokeMock.mockImplementation(async (command, rawArgs) => {
      const args = rawArgs as Record<string, unknown> | undefined;
      if (command === "get_selected_workspace") return selectedWorkspace as never;
      if (command === "list_workflow_templates") return templates as never;
      if (command === "list_workflow_drafts") {
        draftRequests += 1;
        if (draftRequests === 1) throw new Error("workspace_changed");
        return [] as never;
      }
      if (command === "list_workflow_recordings") return [] as never;
      throw new Error(`Unexpected command: ${command} ${JSON.stringify(args)}`);
    });
    render(<AutomationPage />);

    expect(await screen.findByText("Automation catalog is unavailable.")).toBeInTheDocument();
    selectedWorkspace = refreshedWorkspace;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(invokeMock.mock.calls.filter(([command]) => command === "get_selected_workspace")).toHaveLength(2);
      expect(invokeMock).toHaveBeenCalledWith("list_workflow_drafts", { workspaceId: refreshedWorkspace.id });
    });
    expect(await screen.findByText("No local workflow drafts saved in this workspace.")).toBeInTheDocument();
  });

  it("does not show prior workspace drafts after a refreshed draft query fails", async () => {
    const refreshedWorkspace = { ...workspace, id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Workspace B" };
    let selectedWorkspace = workspace;
    invokeMock.mockImplementation(async (command, rawArgs) => {
      const args = rawArgs as Record<string, unknown> | undefined;
      if (command === "get_selected_workspace") return selectedWorkspace as never;
      if (command === "list_workflow_templates") {
        if (args?.search === "fail") throw new Error("catalog_unavailable");
        return templates as never;
      }
      if (command === "list_workflow_drafts") {
        if (args?.workspaceId === refreshedWorkspace.id) throw new Error("workspace_changed");
        return drafts as never;
      }
      if (command === "list_workflow_recordings") return [] as never;
      throw new Error(`Unexpected command: ${command}`);
    });
    render(<AutomationPage />);

    expect(await screen.findByText("First draft")).toBeInTheDocument();
    selectedWorkspace = refreshedWorkspace;
    fireEvent.change(screen.getByRole("searchbox", { name: "Search workflows" }), {
      target: { value: "fail" },
    });
    expect(await screen.findByText("Automation catalog is unavailable.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("list_workflow_drafts", {
      workspaceId: refreshedWorkspace.id,
    }));
    expect(await screen.findByText("Automation catalog is unavailable.")).toBeInTheDocument();
    expect(screen.queryByText("First draft")).not.toBeInTheDocument();
  });

  it("reports an unavailable local registry without exposing the underlying error", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") return workspace as never;
      if (command === "list_workflow_recordings") return [] as never;
      throw new Error("/Users/private/workspace.sqlite3");
    });
    render(<AutomationPage />);

    expect(await screen.findByText("Automation catalog is unavailable.")).toBeInTheDocument();
    expect(screen.queryByText(/workspace\.sqlite3/)).not.toBeInTheDocument();
  });

  it("localizes catalog controls while preserving template data and filter values", async () => {
    mockApi({ templates: allTemplates, drafts: [], recorderDrafts: [] });
    await renderWithLocale(<AutomationPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Danh mục tự động hóa" })).toBeInTheDocument();
    const search = screen.getByRole("searchbox", { name: "Tìm quy trình" });
    const platform = screen.getByRole("combobox", { name: "Nền tảng" });
    const category = screen.getByRole("combobox", { name: "Danh mục" });
    expect(within(platform).getByRole("option", { name: "Google Flow" })).toBeInTheDocument();
    expect(within(category).getByRole("option", { name: "Phương tiện" })).toHaveAttribute("value", "media");
    const blocked = await screen.findByRole("article", { name: /W001/ });
    expect(within(blocked).getByRole("heading", { name: allTemplates[0].title })).toBeInTheDocument();
    expect(within(blocked).getByText("Bị chặn")).toBeInTheDocument();
    expect(within(blocked).getByText("F04-13, F05-02")).toBeInTheDocument();
    expect(within(blocked).getByText("Chỉ danh mục · không thể thực thi")).toBeInTheDocument();
    const deferred = await screen.findByRole("article", { name: /W013/ });
    expect(within(deferred).getByText("Đã hoãn")).toBeInTheDocument();
    expect(templates[0].status).toBe("BLOCKED");
    expect(templates[1].status).toBe("DEFERRED");
    expect(screen.queryByRole("button", { name: /chạy|thực thi/i })).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "Flow" } });
    fireEvent.change(platform, { target: { value: "google_flow" } });
    fireEvent.change(category, { target: { value: "media" } });
    const flow = await screen.findByRole("article", { name: /W057/ });
    expect(within(flow).getByRole("heading", { name: allTemplates.find((template) => template.id === "W057")?.title })).toBeInTheDocument();
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("list_workflow_templates", {
      search: "Flow",
      platform: "google_flow",
      category: "media",
    }));

    fireEvent.change(search, { target: { value: "" } });
    fireEvent.change(platform, { target: { value: "" } });
    fireEvent.change(category, { target: { value: "" } });
    await screen.findByRole("article", { name: /W001/ });
    await i18n.changeLanguage("en");
    expect(await screen.findByRole("heading", { name: "Automation catalog" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search workflows" })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Platform" })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveValue("");
    expect(screen.getByRole("article", { name: /W057/ })).toBeInTheDocument();
    expect(within(screen.getByRole("article", { name: /W001/ })).getByText("Blocked")).toBeInTheDocument();
  });

  it("localizes draft creation and safe errors without changing workspace or user data", async () => {
    const created = { ...drafts[0], name: "Review later" };
    mockApi({
      templates: [templates[0]],
      drafts: [],
      recorderDrafts: [],
      onCreate: (args) => {
        expect(args).toEqual({
          workspaceId: workspace.id,
          templateKey: "W001",
          name: "Review later",
          inputs: {},
        });
        return created;
      },
    });
    const view = await renderWithLocale(<AutomationPage />, "vi");
    const card = await screen.findByRole("article", { name: /W001/ });
    fireEvent.click(within(card).getByRole("button", { name: "Tạo bản nháp cục bộ" }));
    const form = await screen.findByRole("form", { name: "Tạo bản nháp quy trình cục bộ" });
    expect(within(form).getByText(/Chưa có tham số theo quy trình nào được phê duyệt/i)).toBeInTheDocument();
    fireEvent.change(within(form).getByRole("textbox", { name: "Tên bản nháp" }), {
      target: { value: "Review later" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Lưu bản nháp cục bộ" }));

    expect(await screen.findByText("Review later")).toBeInTheDocument();
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("create_workflow_draft", {
      workspaceId: workspace.id,
      templateKey: "W001",
      name: "Review later",
      inputs: {},
    }));
    expect(screen.queryByRole("button", { name: /chạy|thực thi/i })).not.toBeInTheDocument();

    view.unmount();
    mockApi({
      templates: [templates[0]],
      drafts: [],
      recorderDrafts: [],
      onCreate: () => { throw { code: "database_unavailable" }; },
    });
    await renderWithLocale(<AutomationPage />, "vi");
    const retryCard = await screen.findByRole("article", { name: /W001/ });
    fireEvent.click(within(retryCard).getByRole("button", { name: "Tạo bản nháp cục bộ" }));
    const retryForm = await screen.findByRole("form", { name: "Tạo bản nháp quy trình cục bộ" });
    fireEvent.change(within(retryForm).getByRole("textbox", { name: "Tên bản nháp" }), {
      target: { value: "Sensitive failure" },
    });
    fireEvent.click(within(retryForm).getByRole("button", { name: "Lưu bản nháp cục bộ" }));
    expect(await screen.findByText("Cơ sở dữ liệu cục bộ không khả dụng. Hãy kiểm tra quyền truy cập dữ liệu ứng dụng rồi thử lại.")).toBeInTheDocument();
    expect(screen.queryByText(/Sensitive failure/)).not.toBeInTheDocument();
  });
});
