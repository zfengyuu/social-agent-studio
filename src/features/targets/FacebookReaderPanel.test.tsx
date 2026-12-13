import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FacebookReaderPanel from "./FacebookReaderPanel";
import { renderWithLocale } from "@/test/i18n-test-utils";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const mappingId = "12345678-dddd-4ddd-8ddd-1234567890ab";
const pageId = "123456789";
const canonicalUrl = "https://www.facebook.com/studio-page";

describe("FacebookReaderPanel", () => {
  beforeEach(() => invokeMock.mockReset());

  it("waits for explicit authorization, reads only on click, and labels partial fixture data", async () => {
    invokeMock.mockResolvedValue({
      items: [{
        externalId: `${pageId}_post1`,
        canonicalUrl: "https://www.facebook.com/studio-page/posts/post1",
        message: "Fixture post",
        createdAt: "2026-12-12T10:00:00Z",
        rawSource: { id: `${pageId}_post1`, message: "Fixture post" },
      }],
      hasMore: true,
      duplicateCount: 1,
      incompleteCount: 2,
      truncatedCount: 1,
      readId: "read-session-001",
    } as never);

    render(<FacebookReaderPanel mappingId={mappingId} pageId={pageId} canonicalUrl={canonicalUrl} />);

    expect(screen.getByText(/this app keeps it in this view/i)).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalled();
    const token = screen.getByLabelText("Facebook Page access token");
    fireEvent.change(token, { target: { value: "test-token" } });
    const authorize = screen.getByRole("checkbox", { name: /authorize a read of this page/i });
    fireEvent.click(authorize);
    fireEvent.click(screen.getByRole("button", { name: "Read Page posts" }));

    await screen.findByText(/more results are available from Meta\. This request fetched at most 25 items/i);
    expect(screen.getByText("1 post returned in this response · 1 duplicate ID merged.")).toBeInTheDocument();
    expect(screen.getByText(/2 entries lacked a stable ID or validated Facebook URL/i)).toBeInTheDocument();
    expect(screen.getByText(/1 additional unique entry was omitted because the response exceeded the request limit of 25/i)).toBeInTheDocument();
    const postTime = screen.getByText((_content, element) => element?.tagName.toLowerCase() === "time");
    expect(postTime).toHaveAttribute("dateTime", "2026-12-12T10:00:00Z");
    expect(postTime).not.toHaveTextContent("2026-12-12T10:00:00Z");
    expect(invokeMock).toHaveBeenCalledWith("read_facebook_page_posts", {
      mappingId,
      accessToken: "test-token",
      limit: 25,
    });
    expect(token).toHaveValue("test-token");
    fireEvent.click(screen.getByText("Inspect raw API fields"));
    expect(screen.getByText(/"Fixture post"/)).toBeInTheDocument();
  });

  it("reads comments only for a post returned for the selected Page", async () => {
    invokeMock
      .mockResolvedValueOnce({
        items: [
          {
            externalId: `${pageId}_post1`, canonicalUrl, message: "Post for comments",
            createdAt: null, rawSource: { id: `${pageId}_post1` },
          },
          {
            externalId: `${pageId}_post2`, canonicalUrl, message: "Post for comments",
            createdAt: null, rawSource: { id: `${pageId}_post2` },
          },
        ],
        hasMore: false,
        duplicateCount: 0,
        incompleteCount: 0,
        truncatedCount: 0,
        readId: "read-session-001",
      } as never)
      .mockResolvedValueOnce({
        items: [{
          externalId: `${pageId}_comment1`, parentExternalId: `${pageId}_post1`,
          parentCanonicalUrl: canonicalUrl, message: "Fixture comment", createdAt: null,
          rawSource: { id: `${pageId}_comment1`, message: "Fixture comment" },
        }],
        hasMore: false,
        duplicateCount: 0,
        incompleteCount: 0,
        truncatedCount: 0,
        readId: null,
      } as never);

    render(<FacebookReaderPanel mappingId={mappingId} pageId={pageId} canonicalUrl={canonicalUrl} />);
    fireEvent.change(screen.getByLabelText("Facebook Page access token"), { target: { value: "test-token" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /authorize a read of this page/i }));
    fireEvent.click(screen.getByRole("button", { name: "Read Page posts" }));

    const firstPostButton = await screen.findByRole("button", { name: `Read comments for Post for comments · post ${pageId}_post1` });
    expect(screen.getByRole("button", { name: `Read comments for Post for comments · post ${pageId}_post2` })).toBeInTheDocument();
    const commentsButton = firstPostButton;
    fireEvent.click(commentsButton);
    expect(await screen.findByText("Fixture comment")).toBeInTheDocument();
    expect(screen.getByText("1 comment returned in this response.")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenLastCalledWith("read_facebook_post_comments", {
      mappingId,
      readId: "read-session-001",
      postExternalId: `${pageId}_post1`,
      accessToken: "test-token",
      limit: 25,
    });
  });

  it("does not invoke Meta before consent and a nonempty token are supplied", async () => {
    render(<FacebookReaderPanel mappingId={mappingId} pageId={pageId} canonicalUrl={canonicalUrl} />);
    const button = screen.getByRole("button", { name: "Read Page posts" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Facebook Page access token"), { target: { value: "test-token" } });
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /authorize a read of this page/i }));
    await waitFor(() => expect(button).toBeEnabled());
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("localizes the explicit read consent while keeping page identity data intact", async () => {
    await renderWithLocale(<FacebookReaderPanel mappingId={mappingId} pageId={pageId} canonicalUrl={canonicalUrl} />, "vi");

    expect(screen.getByRole("heading", { name: "Đọc bài viết và bình luận trên Trang" })).toBeInTheDocument();
    expect(screen.getByLabelText("Mã truy cập Trang Facebook")).toHaveAttribute("type", "password");
    expect(screen.getByText((content) => content.includes(canonicalUrl))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`ID Trang ${pageId}`))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Đọc bài viết trên Trang" })).toBeDisabled();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("localizes a missing-message fallback, reader count and timestamp without changing provider values", async () => {
    const createdAt = "2026-12-12T10:00:00Z";
    invokeMock.mockResolvedValue({
      items: [{
        externalId: `${pageId}_post1`, canonicalUrl, message: null, createdAt,
        rawSource: { id: `${pageId}_post1`, created_time: createdAt },
      }],
      hasMore: false, duplicateCount: 0, incompleteCount: 0, truncatedCount: 0, readId: "read-session-001",
    } as never);
    await renderWithLocale(<FacebookReaderPanel mappingId={mappingId} pageId={pageId} canonicalUrl={canonicalUrl} />, "vi");
    fireEvent.change(screen.getByLabelText("Mã truy cập Trang Facebook"), { target: { value: "test-token" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /cho phép đọc Trang trong phiên này/i }));
    fireEvent.click(screen.getByRole("button", { name: "Đọc bài viết trên Trang" }));

    expect(await screen.findByText("1 bài viết được trả về trong phản hồi này.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Đọc bình luận cho bài viết · bài viết ${pageId}_post1` })).toBeInTheDocument();
    const postTime = screen.getByText((_content, element) => element?.tagName.toLowerCase() === "time");
    expect(postTime).toHaveAttribute("dateTime", createdAt);
    expect(postTime).not.toHaveTextContent(createdAt);
    expect(screen.getByText(/ID 123456789_post1/)).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("read_facebook_page_posts", { mappingId, accessToken: "test-token", limit: 25 });
  });
});
