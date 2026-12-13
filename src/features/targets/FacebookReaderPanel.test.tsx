import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FacebookReaderPanel from "./FacebookReaderPanel";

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
    expect(screen.getByText(/2 entries lacked a stable ID or validated Facebook URL/i)).toBeInTheDocument();
    expect(screen.getByText(/1 additional unique entries were omitted because the response exceeded the request limit of 25/i)).toBeInTheDocument();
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
});
