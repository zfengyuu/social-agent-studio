import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { appErrorMessage } from "@/lib/app-errors";
import { Button } from "@/components/ui/button";

type ReaderItem = {
  externalId: string;
  canonicalUrl?: string | null;
  parentExternalId?: string;
  parentCanonicalUrl?: string;
  message: string | null;
  createdAt: string | null;
  rawSource: Record<string, unknown>;
};

type ReaderBatch<T> = {
  items: T[];
  hasMore: boolean;
  duplicateCount: number;
  incompleteCount: number;
  truncatedCount: number;
  readId: string | null;
};

const READ_LIMIT = 25;

export default function FacebookReaderPanel({
  mappingId,
  pageId,
  canonicalUrl,
}: {
  mappingId: string;
  pageId: string;
  canonicalUrl: string;
}) {
  const [accessToken, setAccessToken] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [loadingCommentsFor, setLoadingCommentsFor] = useState<string | null>(null);
  const [posts, setPosts] = useState<ReaderBatch<ReaderItem> | null>(null);
  const [comments, setComments] = useState<Record<string, ReaderBatch<ReaderItem>>>({});
  const [error, setError] = useState<string | null>(null);

  const canRead = accessToken.length > 0 && confirmed && !loadingPosts && !loadingCommentsFor;

  async function readPosts() {
    if (!canRead) return;
    setError(null);
    setPosts(null);
    setComments({});
    setLoadingPosts(true);
    try {
      const batch = await invoke<ReaderBatch<ReaderItem>>("read_facebook_page_posts", {
        mappingId,
        accessToken,
        limit: READ_LIMIT,
      });
      setPosts(batch);
    } catch (readError: unknown) {
      setError(appErrorMessage(readError, "Facebook posts could not be read."));
    } finally {
      setLoadingPosts(false);
    }
  }

  async function readComments(post: ReaderItem) {
    if (!canRead || !posts?.readId) return;
    setError(null);
    setLoadingCommentsFor(post.externalId);
    try {
      const batch = await invoke<ReaderBatch<ReaderItem>>("read_facebook_post_comments", {
        mappingId,
        readId: posts.readId,
        postExternalId: post.externalId,
        accessToken,
        limit: READ_LIMIT,
      });
      setComments((current) => ({ ...current, [post.externalId]: batch }));
    } catch (readError: unknown) {
      setError(appErrorMessage(readError, "Comments for this Page post could not be read."));
    } finally {
      setLoadingCommentsFor(null);
    }
  }

  return (
    <section className="space-y-4 rounded-lg border border-border bg-muted/20 p-4" aria-labelledby={`reader-title-${mappingId}`}>
      <div className="space-y-1">
        <h4 id={`reader-title-${mappingId}`} className="font-medium">Read Page posts and comments</h4>
        <p className="break-all text-xs text-muted-foreground">{canonicalUrl} · Page ID {pageId}</p>
        <p className="text-xs leading-5 text-muted-foreground">
          Uses Meta Graph API v27.0 for this Page only. Groups are not supported; comments are top-level only. Meta receives the token to perform the read; this app keeps it in this view, does not save or log it, and sends it only after you choose a read action. Results remain in memory and are not stored.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <label className="grid gap-1 text-sm">
          Facebook Page access token
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            className="h-9 rounded-lg border border-input bg-background px-2.5 font-mono text-xs"
            value={accessToken}
            onChange={(event) => setAccessToken(event.target.value)}
            aria-label="Facebook Page access token"
          />
        </label>
        <Button type="button" variant="outline" disabled={!accessToken} onClick={() => setAccessToken("")}>
          Clear token
        </Button>
      </div>

      <label className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
        <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        <span>I confirm I can read this Page and authorize a read of this Page for this session.</span>
      </label>
      <Button type="button" disabled={!canRead} aria-busy={loadingPosts} onClick={() => void readPosts()}>
        {loadingPosts ? "Reading posts…" : "Read Page posts"}
      </Button>

      {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}

      {posts && (
        <div className="space-y-3" aria-live="polite">
          <ReadSummary label="posts" batch={posts} />
          {posts.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">Meta returned no posts for this request.</p>
          ) : (
            <div className="space-y-3">
              {posts.items.map((post) => (
                <article key={post.externalId} className="space-y-3 rounded-lg border border-border bg-background p-3">
                  <div className="space-y-1">
                    <p className="whitespace-pre-wrap break-words text-sm">{post.message || "This post has no message field."}</p>
                    <p className="break-all text-xs text-muted-foreground">ID {post.externalId}{post.createdAt ? ` · ${post.createdAt}` : ""}</p>
                    {post.canonicalUrl && <a className="text-xs underline" href={post.canonicalUrl} target="_blank" rel="noreferrer">Open post URL</a>}
                  </div>
                  <details>
                    <summary className="cursor-pointer text-xs font-medium">Inspect raw API fields</summary>
                    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-2 text-xs">{JSON.stringify(post.rawSource, null, 2)}</pre>
                  </details>
                  <Button type="button" variant="outline" size="sm" disabled={!canRead || !posts.readId}
                    aria-busy={loadingCommentsFor === post.externalId}
                    aria-label={`Read comments for ${post.message?.slice(0, 60) || "post"} · post ${post.externalId}`}
                    onClick={() => void readComments(post)}>
                    {loadingCommentsFor === post.externalId ? "Reading comments…" : "Read comments"}
                  </Button>
                  {comments[post.externalId] && (
                    <div className="space-y-2 border-t border-border pt-3">
                      <ReadSummary label="comments" batch={comments[post.externalId]} />
                      {comments[post.externalId].items.length === 0 ? (
                        <p className="text-sm text-muted-foreground">Meta returned no comments for this request.</p>
                      ) : comments[post.externalId].items.map((comment) => (
                        <div key={comment.externalId} className="space-y-1 rounded-md bg-muted/50 p-3">
                          <p className="whitespace-pre-wrap break-words text-sm">{comment.message || "This comment has no message field."}</p>
                          <p className="text-xs text-muted-foreground">ID {comment.externalId}{comment.createdAt ? ` · ${comment.createdAt}` : ""}</p>
                          <details>
                            <summary className="cursor-pointer text-xs font-medium">Inspect raw API fields</summary>
                            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-background p-2 text-xs">{JSON.stringify(comment.rawSource, null, 2)}</pre>
                          </details>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function ReadSummary({ label, batch }: { label: string; batch: ReaderBatch<ReaderItem> }) {
  return (
    <div className="space-y-1 text-xs" role="status">
      <p>{batch.items.length} {label} returned in this response{batch.duplicateCount > 0 ? ` · ${batch.duplicateCount} duplicate IDs merged` : ""}.</p>
      {batch.hasMore
        ? <p className="font-medium text-amber-700 dark:text-amber-400">Partial read: more results are available from Meta. This request fetched at most {READ_LIMIT} items.</p>
        : !batch.incompleteCount && <p className="text-muted-foreground">Meta returned no next page for this request. This is not a total-count claim.</p>}
      {batch.incompleteCount > 0 && (
        <p className="font-medium text-amber-700 dark:text-amber-400">
          Partial read: {batch.incompleteCount} entries lacked a stable ID or validated Facebook URL.
        </p>
      )}
      {batch.truncatedCount > 0 && (
        <p className="font-medium text-amber-700 dark:text-amber-400">
          Partial read: {batch.truncatedCount} additional unique entries were omitted because the response exceeded the request limit of {READ_LIMIT}.
        </p>
      )}
    </div>
  );
}
