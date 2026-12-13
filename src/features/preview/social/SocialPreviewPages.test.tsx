import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { renderWithLocale } from "@/test/i18n-test-utils";
import i18n from "@/i18n";
import { formatDate } from "@/lib/locale-format";
import AnalysisPage from "./AnalysisPage";
import ContentPage from "./ContentPage";
import InboxPage from "./InboxPage";
import PostsPage from "./PostsPage";

describe("social route previews", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en");
  });

  it("shows the empty inbox and keeps reply actions unavailable", () => {
    render(<InboxPage />);

    expect(screen.getByRole("heading", { name: "Inbox & customer care" })).toBeInTheDocument();
    expect(screen.getByText("No conversations loaded")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send reply unavailable" })).toBeDisabled();
    expect(screen.getAllByText("F04-10 · F04-11")).toHaveLength(1);
  });

  it("updates only the local content preview and leaves persistence disabled", () => {
    render(<ContentPage />);

    fireEvent.change(screen.getByLabelText("Draft title"), { target: { value: "Campaign concept" } });
    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: "A draft for review" } });

    expect(screen.getAllByText("Campaign concept").length).toBeGreaterThan(0);
    expect(screen.getAllByText("A draft for review").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Save draft/ })).toBeDisabled();
  });

  it("offers calendar and list views without inventing publication records", () => {
    render(<PostsPage />);

    fireEvent.click(screen.getByRole("button", { name: /List/ }));

    expect(screen.getByText("No publication records loaded")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Schedule post/ })).toBeDisabled();
  });

  it("changes the analysis range locally without displaying fabricated metrics", () => {
    render(<AnalysisPage />);

    fireEvent.click(screen.getByRole("button", { name: "90 days" }));

    expect(screen.getByText("90 days · no connected data")).toBeInTheDocument();
    expect(screen.getAllByText("No data")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Start analysis" })).toBeDisabled();
  });

  it("localizes analysis controls and preserves the empty-data safeguard", async () => {
    await renderWithLocale(<AnalysisPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Phân tích & thông tin chuyên sâu" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Tình trạng bản xem trước" })).toHaveTextContent("Thao tác chỉ diễn ra cục bộ");
    fireEvent.click(screen.getByRole("button", { name: "90 ngày" }));
    expect(screen.getByText("90 ngày · chưa có dữ liệu kết nối")).toBeInTheDocument();
    expect(screen.getAllByText("Chưa có dữ liệu")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Bắt đầu phân tích" })).toBeDisabled();
  });

  it("localizes content controls while preserving the transient user draft", async () => {
    await renderWithLocale(<ContentPage />, "vi");
    const title = screen.getByRole("textbox", { name: "Tiêu đề bản nháp" });
    const caption = screen.getByRole("textbox", { name: "Chú thích" });
    fireEvent.change(title, { target: { value: "Campaign concept" } });
    fireEvent.change(caption, { target: { value: "A draft for review" } });

    expect(screen.getByRole("button", { name: "Lưu bản nháp" })).toBeDisabled();
    expect(screen.getByText("Campaign concept")).toBeInTheDocument();
    expect(screen.getAllByText("A draft for review")).toHaveLength(2);
    await i18n.changeLanguage("en");
    expect(screen.getByRole("textbox", { name: "Draft title" })).toHaveValue("Campaign concept");
    expect(screen.getByRole("textbox", { name: "Caption" })).toHaveValue("A draft for review");
    expect(screen.getByText("Campaign concept")).toBeInTheDocument();
    expect(screen.getAllByText("A draft for review")).toHaveLength(2);
  });

  it("localizes inbox empty states and disabled reply actions while keeping search text intact", async () => {
    await renderWithLocale(<InboxPage />, "vi");
    expect(await screen.findByRole("heading", { name: "Hộp thư & chăm sóc khách hàng" })).toBeInTheDocument();
    const search = screen.getByRole("textbox", { name: "Tìm cuộc hội thoại" });
    fireEvent.change(search, { target: { value: "Khách hàng A" } });

    expect(screen.getByText("Không có cuộc hội thoại phù hợp")).toBeInTheDocument();
    expect(screen.getByText("Không có tin nhắn đã kết nối nào khớp với “Khách hàng A”.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gửi câu trả lời chưa khả dụng" })).toBeDisabled();
    await i18n.changeLanguage("en");
    expect(screen.getByRole("textbox", { name: "Search conversations" })).toHaveValue("Khách hàng A");
    expect(screen.getByText("No connected messages match “Khách hàng A”.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send reply unavailable" })).toBeDisabled();
  });

  it("localizes calendar labels and accessible dates without changing calendar day values", async () => {
    await renderWithLocale(<PostsPage />, "vi");
    expect(await screen.findByRole("heading", { name: "Lịch xuất bản" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lịch" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Danh sách" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lên lịch bài đăng" })).toBeDisabled();

    const firstDate = document.querySelector("time[datetime]");
    expect(firstDate).not.toBeNull();
    const dayValue = firstDate?.getAttribute("datetime");
    expect(dayValue).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    const date = new Date(`${dayValue}T12:00:00`);
    expect(firstDate).toHaveAttribute("aria-label", formatDate(date, "vi"));

    await i18n.changeLanguage("en");
    expect(screen.getByRole("heading", { name: "Publishing calendar" })).toBeInTheDocument();
    expect(firstDate).toHaveAttribute("datetime", dayValue);
    expect(firstDate).toHaveAttribute("aria-label", formatDate(date, "en"));
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(screen.getByText("No publication records loaded")).toBeInTheDocument();
  });
});
