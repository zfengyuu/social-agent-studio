import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import AgentPreviewPage from "./AgentPage";
import OfficePreviewPage from "./OfficePage";
import BrainPreviewPage from "./BrainPage";
import ProductsPreviewPage from "./ProductsPage";
import SkillsPreviewPage from "./SkillsPage";
import { renderWithLocale } from "@/test/i18n-test-utils";
import i18n from "@/i18n";

describe("Intelligence preview pages", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en");
  });

  it("shows the agent workspace as a preview and keeps sending disabled", () => {
    render(<AgentPreviewPage />);

    expect(screen.getByRole("heading", { name: "Agent workspace" })).toBeInTheDocument();
    expect(screen.getByText(/Preview only/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
  });

  it("labels office role cards as illustrative and does not imply live task state", () => {
    render(<OfficePreviewPage />);

    expect(screen.getByRole("heading", { name: "Agent office" })).toBeInTheDocument();
    expect(screen.getByText(/Illustrative role layout/i)).toBeInTheDocument();
    expect(screen.queryByText(/running now|completed today/i)).not.toBeInTheDocument();
  });

  it("keeps company profile and memory actions unavailable until storage exists", () => {
    render(<BrainPreviewPage />);

    expect(screen.getByRole("heading", { name: "Company brain" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save profile draft/i })).toBeDisabled();
    fireEvent.click(screen.getByRole("tab", { name: /memory & history/i }));
    expect(screen.getByRole("button", { name: /approve memory/i })).toBeDisabled();
  });

  it("labels example products and disables persistence actions", () => {
    render(<ProductsPreviewPage />);

    expect(screen.getByRole("heading", { name: "Product knowledge" })).toBeInTheDocument();
    const exampleCard = screen.getByRole("button", { name: /example product/i });
    expect(within(exampleCard).getByText(/example only/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save product/i })).toBeDisabled();
  });

  it("shows example skills as uninstalled and keeps enable controls disabled", () => {
    render(<SkillsPreviewPage />);

    expect(screen.getByRole("heading", { name: "Skills library" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /enable selected skill/i })).toBeDisabled();
    expect(screen.getAllByText(/example · not installed/i).length).toBeGreaterThan(0);
  });

  it("localizes the agent workspace while keeping transient input and disabled send state", async () => {
    await renderWithLocale(<AgentPreviewPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Không gian làm việc của Agent" })).toBeInTheDocument();
    expect(screen.getByText("Chưa có hội thoại nào được lưu")).toBeInTheDocument();
    const prompt = screen.getByRole("textbox", { name: "Viết tin nhắn" });
    fireEvent.change(prompt, { target: { value: "Nội dung tạm thời" } });
    expect(screen.getByRole("button", { name: "Gửi tin nhắn" })).toBeDisabled();

    await i18n.changeLanguage("en");
    expect(await screen.findByRole("heading", { name: "Agent workspace" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Write a message" })).toHaveValue("Nội dung tạm thời");
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  });

  it("localizes company profile and memory states without enabling approval", async () => {
    await renderWithLocale(<BrainPreviewPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Bộ não doanh nghiệp" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lưu bản nháp hồ sơ" })).toBeDisabled();
    fireEvent.click(screen.getByRole("tab", { name: "Bộ nhớ và lịch sử" }));
    expect(screen.getByText("Chưa hiển thị bản ghi bộ nhớ nào")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Phê duyệt bộ nhớ" })).toBeDisabled();

    await i18n.changeLanguage("en");
    expect(await screen.findByRole("heading", { name: "Company brain" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Memory & history" })).toBeInTheDocument();
    expect(screen.getByText("No memory records displayed")).toBeInTheDocument();
  });

  it("localizes the office preview and keeps role management unavailable", async () => {
    await renderWithLocale(<OfficePreviewPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Văn phòng Agent" })).toBeInTheDocument();
    expect(screen.getByText("Chưa có dữ liệu tác vụ Agent")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Quản lý vai trò" })).toBeDisabled();

    await i18n.changeLanguage("en");
    expect(await screen.findByRole("heading", { name: "Agent office" })).toBeInTheDocument();
    expect(screen.getByText("No agent task data")).toBeInTheDocument();
  });

  it("localizes product knowledge while keeping its local fixture and save action inert", async () => {
    await renderWithLocale(<ProductsPreviewPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Kiến thức sản phẩm" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sản phẩm ví dụ" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lưu sản phẩm" })).toBeDisabled();
    fireEvent.click(screen.getByRole("tab", { name: "FAQ" }));
    expect(screen.getByText("Chưa kết nối dữ liệu FAQ")).toBeInTheDocument();

    await i18n.changeLanguage("en");
    expect(await screen.findByRole("heading", { name: "Product knowledge" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "FAQs" })).toBeInTheDocument();
    expect(screen.getByText("FAQ records are not connected")).toBeInTheDocument();
  });

  it("localizes the skills library and leaves enable actions disabled", async () => {
    await renderWithLocale(<SkillsPreviewPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Thư viện kỹ năng" })).toBeInTheDocument();
    expect(screen.getAllByText("Ví dụ · chưa cài đặt").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Bật kỹ năng đã chọn" })).toBeDisabled();

    await i18n.changeLanguage("en");
    expect(await screen.findByRole("heading", { name: "Skills library" })).toBeInTheDocument();
    expect(screen.getAllByText("Example · not installed").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Enable selected skill" })).toBeDisabled();
  });
});
